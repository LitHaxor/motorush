// Cities and villages: everything in them, for one race.
//
// The scenery builder asks for this once and hands back what it is given to be
// disposed of. What it gets is two materials' worth of buildings, a field of
// furniture, some people and some cars, and an `update` to call every frame.

import * as THREE from 'three';
import type { BiomeSegment } from '../../sim/biomes';
import { makeRng } from '../../sim/mathx';
import type { Track } from '../../sim/track';
import { cullByDistance, type DistanceCull } from '../cull';
import type { Ground } from '../ground';
import type { SkyPreset } from '../palette';
import type { PlantSpot } from '../plants';
import { hideFromMirror } from '../water';
import type { Soaking } from '../weather';
import type { Bucket, Yard } from './builder';
import { Bustle } from './bustle';
import { CarPark } from './cars';
import { buildCity } from './city';
import { Crowd } from './crowd';
import { cityQuarters, villageQuarters } from './districts';
import { facadeMaterial } from './facade';
import { Field } from './field';
import { GlowField } from './glow';
import { Kerbs } from './kerbs';
import { thingFrom, type TownKit } from './kit';
import { Cover, Plots } from './plots';
import { signMaterial } from './signs';
import { buildSmoke } from './smoke';
import { solidMaterial } from './solid';
import { buildVillage } from './village';

const TOWN_SALT = 0x3a91;

export interface TownFrame {
  camera: THREE.Camera;
  dt: number;
  time: number;
  /** Where the player's bike is. */
  rider: THREE.Vector3;
  /** The scene's own lamp lights, and how bright one is when fully on. */
  lit: readonly { position: THREE.Vector3; intensity: number }[];
  full: number;
}

export interface Towns {
  group: THREE.Group;
  /** Where each street lamp hangs, for lighting the road under it. */
  lamps: THREE.Vector3[];
  /** Where people are talking: cafés, bus stops, markets. */
  murmur: THREE.Vector3[];
  /** Trees and shrubs that belong to the town. */
  plants: PlantSpot[];
  glow: GlowField;
  /** How far above the road the ground is here, for whoever is walking on it. */
  liftAt(s: number, lateral: number): number;
  /** Whether something has been built or laid here, for grass to keep off it. */
  covers(x: number, z: number): boolean;
  cull: DistanceCull;
  update(frame: TownFrame): void;
  /**
   * Have `draw` draw one of everything there is, wherever it is, so that no shape
   * has to be sent to the card and no shader made once the race is on.
   */
  prepare(draw: () => void): void;
  dispose(): void;
}

export interface TownOptions {
  track: Track;
  seed: number;
  biomes: readonly BiomeSegment[];
  ground: Ground;
  preset: SkyPreset;
  kit: TownKit;
  crossings: readonly { s: number }[];
  /** Where the race starts and ends, and has a tower either side of the road. */
  gates: readonly number[];
  soaking: Soaking;
  hollows: THREE.Texture;
}

export function buildTowns({ track, seed, biomes, ground, preset, kit, crossings, gates, soaking, hollows }: TownOptions): Towns {
  const rng = makeRng((seed ^ TOWN_SALT) >>> 0);
  const group = new THREE.Group();
  group.name = 'towns';
  const night = { value: preset.night };
  const clock = { value: 0 };
  const glow = new GlowField();

  // What comes in at a window by day: sky from above, and the street's own glare.
  const street = new THREE.Color(preset.ambient).multiplyScalar(preset.ambientIntensity)
    .add(new THREE.Color(preset.sun).multiplyScalar(preset.sunIntensity * 0.22));
  const shared = { skins: kit.skins, glow, night, street: { value: street }, soaking, hollows };
  const solid = solidMaterial(shared);
  const facade = facadeMaterial({
    ...shared, rooms: kit.rooms, sun: { value: new THREE.Vector3(...preset.sunDir).setY(Math.max(0.34, preset.sunDir[1])).normalize() }, clock,
  });
  const sign = signMaterial(kit.signs, shared, clock);
  const glass = new THREE.MeshStandardMaterial({ color: 0x5d7074, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0.1, depthWrite: false });
  const disposables: { dispose(): void }[] = [solid, facade, sign, glass];

  const field = new Field(thingFrom(kit, solid, glass));
  const plots = new Plots(track);
  const kerbs = new Kerbs(track, biomes, gates);
  const yard: Yard = { field, people: [], cars: [], glows: [], lamps: [], murmur: [], smoke: [], plants: [], toSun: new THREE.Vector3(...preset.sunDir), tall: 0,
    free: (x, z) => plots.free(x, z),
  };
  const cover = new Cover();
  const bustle = new Bustle(track);
  const buckets: Bucket[] = [];
  yard.tall = 15;
  for (const quarter of cityQuarters(biomes, seed)) {
    buildCity({
      track, ground, plots, kerbs, yard, bustle, buckets, crossings, night: preset.night, cars: { has: (n) => kit.cars.kinds.has(n) },
      rng: makeRng(rng.int(0, 0x7fffffff)),
    }, quarter);
  }
  yard.tall = 0;
  for (const quarter of villageQuarters(biomes, seed)) {
    buildVillage({ track, ground, plots, kerbs, cover, yard, bustle, buckets, night: preset.night, rng: makeRng(rng.int(0, 0x7fffffff)) }, quarter);
  }

  const chunks: THREE.Mesh[] = [];
  const show = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string, casts: boolean): void => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    disposables.push(geometry);
    chunks.push(mesh);
    group.add(mesh);
  };
  for (const b of buckets) {
    if (b.walls.count) show(b.walls.geometry(), facade, 'town-walls', true);
    if (b.solid.count) show(b.solid.geometry(), solid, 'town-solid', true);
    if (b.signs.count) show(b.signs.geometry(), sign, 'town-signs', false);
  }

  field.finish();
  hideFromMirror(field.group);
  const tram = kit.shape('tram:2f5b4a');
  bustle.finish(tram && { geometry: tram.geometry, material: solid });
  hideFromMirror(bustle.group);
  const park = new CarPark(kit.cars, glow, clock, night);
  park.parked.push(...yard.cars);
  hideFromMirror(park.group);
  park.finish(bustle.everyCar());
  group.add(field.group, bustle.group, park.group);
  const crowd = kit.people ? new Crowd(kit.people, glow) : null;
  if (crowd) {
    crowd.standing.push(...yard.people);
    crowd.finish(bustle.everybody());
    hideFromMirror(crowd.group);
    group.add(crowd.group);
  }
  const smoke = buildSmoke(yard.smoke, preset, clock);
  if (smoke.mesh) {
    hideFromMirror(smoke.mesh);
    group.add(smoke.mesh);
  }
  glow.setGlows(yard.glows);
  disposables.push(field, bustle, park, smoke, ...(crowd ? [crowd] : []));

  return {
    group,
    lamps: yard.lamps,
    murmur: yard.murmur,
    plants: yard.plants,
    glow,
    liftAt: (s, lateral) => kerbs.liftAt(s, lateral),
    covers: (x, z) => cover.has(x, z),
    cull: cullByDistance(chunks),
    update({ camera, dt, time, rider, lit, full }) {
      clock.value = time;
      bustle.update(dt, time, camera.position, rider);
      field.update(camera);
      park.update(camera, bustle.cars);
      crowd?.update(camera, time, bustle.people);
      glow.update(camera, night.value, lit, full);
    },
    prepare(draw) {
      const undo: (() => void)[] = [];
      group.traverse((o) => {
        const mesh = o as THREE.InstancedMesh;
        if (!mesh.isMesh) return;
        const { visible, frustumCulled, count, onBeforeShadow } = mesh;
        mesh.visible = true;
        mesh.frustumCulled = false;
        if (mesh.isInstancedMesh) mesh.count = Math.max(1, count);
        mesh.onBeforeShadow = () => {};
        undo.push(() => Object.assign(mesh, { visible, frustumCulled, onBeforeShadow }, mesh.isInstancedMesh ? { count } : {}));
      });
      draw();
      for (const u of undo) u();
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
