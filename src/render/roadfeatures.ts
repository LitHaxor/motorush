// Everything built because of what the road is doing: roundabouts, cross streets,
// expressways, bridges, the boards round a corner, and the warning before them.
//
// One group for each feature, hidden as a whole once the fog has it.

import * as THREE from 'three';
import type { RoadFeature } from '../sim/features';
import type { Track } from '../sim/track';
import { bridgeMaterials, buildBridge } from './bridges';
import { hideFromMirror, UNREFLECTED } from './water';
import { soak, type Soaking } from './weather';
import type { DistanceCull } from './cull';
import { buildExpressway, expressways, reach, SECTION } from './expressway';
import type { Ground } from './ground';
import { inTown } from './groundworks';
import { buildJunction, junctionMaterials } from './junctions';
import { makeMasonry, type MasonryTextures } from './masonry';
import type { Surface } from './physics/engine';
import type { Drawn } from './physics/surroundings';
import { Works } from './paving';
import type { RoadMaterials } from './roadmesh';
import { Prints, SignYard } from './roadsigns';
import { buildRoundabout, roundaboutMaterials } from './roundabouts';
import { chevronFace, roundaboutBoard, speedPlate, warningFace } from './signfaces';

export interface FeatureHandle {
  group: THREE.Group;
  /** As much of it as there is to run into. The rest is paint, water and light. */
  solids: Drawn[];
  cull: DistanceCull;
  /** How far its lamps are lit, 0 by day to 1. */
  setLamps(night: number): void;
  /** Put everything on the graphics card now, so none of it goes up mid-race. */
  prepare(renderer: THREE.WebGLRenderer): void;
  dispose(): void;
}

/** Metres ahead of the first of a bend that its warning stands. */
export const WARNED = 115;
/** And that the plan of a roundabout does. */
export const PLANNED = 86;
/** Chevrons are this far apart round the outside of the bend, over the ground. */
const BOARDS = 6.5;

/** The pace of the slowest part, rounded down to a figure they would print. */
function advised(track: Track, from: number, to: number): number {
  let slowest = Infinity;
  for (let s = from; s <= to; s += 2) slowest = Math.min(slowest, track.pace.cornerAt(s));
  return Math.floor((slowest * 3.6) / 10) * 10;
}

/** A diamond, with a speed under it if there is one, on both sides so traffic cannot hide it. */
function warn(yard: SignYard, track: Track, s: number, name: string, face: () => THREE.Texture, kmh?: number): void {
  for (const side of [-1, 1]) {
    const lateral = side * (track.limitAt(s, side) + 0.7);
    yard.pole(s, lateral, 3.9);
    yard.add(`warn-${name}`, face, { s, lateral, height: 3.2, width: 1.75, tall: 1.75 }, 'diamond');
    if (!kmh) continue;
    yard.add(`${kmh}`, () => speedPlate(kmh), { s, lateral, height: 1.9, width: 0.85, tall: 0.85 });
  }
}

function buildTurn(track: Track, f: RoadFeature, yard: SignYard): void {
  const arc = f.arcs[0]!;
  const left = f.turn > 0;
  warn(
    yard, track, arc.from - WARNED, left ? 'bend-left' : 'bend-right',
    () => warningFace(left ? 'left' : 'right'), advised(track, arc.from, arc.to),
  );
  const outside = left ? 1 : -1;
  // From where a rider coming in first sees across the bend, round to where
  // the next one would point at nothing.
  let s = arc.from + arc.ease * 0.4;
  while (s < arc.to - arc.ease * 0.3) {
    const lateral = outside * (track.limitAt(s, outside) + 0.55);
    // Facing back to somebody still on the way in, not to the one going by.
    const seen = track.headingAt(Math.max(arc.from - 20, s - f.radius * 0.75));
    yard.pole(s, lateral, 2.3);
    yard.add(left ? 'chevron-left' : 'chevron-right', () => chevronFace(left), {
      s, lateral, height: 1.72, width: 1.15, tall: 1.4, turn: seen - track.headingAt(s),
    });
    s += BOARDS / track.stretch(s, lateral);
  }
}

function signRoundabout(track: Track, f: RoadFeature, yard: SignYard): void {
  const [entry] = f.arcs;
  warn(yard, track, entry!.from - WARNED, 'round', () => warningFace('round'), advised(track, entry!.from, f.arcs[2]!.to));
  // The plan of it, big enough to read at speed, on legs behind the barrier. In
  // town that is the pavement: smaller, and over people's heads, or it would be
  // through the front of a shop.
  const s = entry!.from - PLANNED;
  const town = f.biome === 'city';
  const width = town ? 4.4 : 6;
  const lateral = track.limitAt(s, 1) + (town ? 2.75 : 3.9);
  const { arms, way } = f.ring!;
  const pick = Math.round(f.at);
  yard.add(`plan-${pick}`, () => roundaboutBoard(arms, way ? 3 : 2, pick), {
    s, lateral, height: town ? 4.3 : 4.2, width, tall: width * 0.625, turn: 0.06,
  });
  for (const off of [-0.35, 0.35]) yard.pole(s, lateral + off * width, 4.2 + width * 0.3);
}

/** How brightly the head of a lamp shows, for how far it is lit. */
export const lampGlow = (night: number): number => 0.25 + night * 9;

export function buildRoadFeatures(
  track: Track, ground: Ground, road: RoadMaterials, textures: MasonryTextures,
  /** How far the lamps are lit, 0 by day to 1. */
  night: number,
  rain: { soaking: Soaking; patches: THREE.Texture },
): FeatureHandle {
  const group = new THREE.Group();
  group.name = 'road-features';
  const disposables: { dispose(): void }[] = [];
  const parts: { group: THREE.Group; x: number; z: number; reach: number }[] = [];
  const masonry = makeMasonry(textures);
  disposables.push(masonry);
  // As wet as the road it goes round.
  for (const m of [masonry.concrete, masonry.paving, masonry.setts]) soak(m, rain.soaking, rain.patches);
  const extra = {
    ...roundaboutMaterials(disposables), ...junctionMaterials(disposables), ...bridgeMaterials(disposables),
    lamp: new THREE.MeshStandardMaterial({
      color: 0xffe9b8, emissive: 0xffd98a, emissiveIntensity: lampGlow(night), toneMapped: false,
    }),
  };
  disposables.push(extra.lamp);
  const prints = new Prints();
  disposables.push(prints);

  const surfaces = new Map<THREE.Material, Surface>([
    [road.asphalt, 'tarmac'], [road.gravel, 'earth'], [road.lawn, 'earth'], [road.rail, 'metal'],
    [masonry.concrete, 'stone'], [masonry.pier, 'stone'], [masonry.setts, 'stone'], [masonry.paving, 'stone'],
    [masonry.steel, 'metal'], [prints.steel, 'metal'], [extra.housing, 'metal'],
    [road.land, 'earth'], [extra.cable, 'metal'], ...extra.girders.map((m) => [m, 'metal'] as const),
    [extra.bronze, 'metal'], [extra.rust, 'metal'], [extra.plastic, 'soft'],
  ]);
  const solids: Drawn[] = [];
  const put = (part: THREE.Group, ...meshes: THREE.Mesh[]): void => {
    part.add(...meshes);
    for (const { geometry, material } of meshes) {
      const surface = surfaces.get(material as THREE.Material);
      if (surface) solids.push({ geometry, surface, sheet: material === road.rail });
    }
  };

  for (const f of track.features) {
    const part = new THREE.Group();
    const yard = new SignYard(track, prints);
    if (f.kind === 'turn') buildTurn(track, f, yard);
    const ring = track.rings.find((r) => r.feature === f);
    if (ring) {
      const works = new Works();
      signRoundabout(track, f, yard);
      buildRoundabout({ track, ground, road, masonry, works, yard, extra }, ring);
      put(part, ...works.build(disposables));
    }
    const junction = track.junctions.find((j) => j.feature === f);
    if (junction) {
      const works = new Works();
      const what = inTown(junction) ? 'signals' : f.cross!.length > 1 ? 'cross' : f.cross![0]! > 0 ? 'from-right' : 'from-left';
      warn(yard, track, f.at - WARNED, what, () => warningFace(what));
      buildJunction({ track, ground, road, masonry, works, yard, extra }, junction);
      put(part, ...works.build(disposables));
    }
    const bridge = track.bridges.find((b) => b.feature === f);
    if (bridge) {
      const works = new Works();
      const under = buildBridge({ track, ground, road, masonry, works, yard, extra }, bridge);
      disposables.push(...under.map((m) => m.geometry));
      put(part, ...under, ...works.build(disposables));
    }
    put(part, ...yard.build(disposables));
    group.add(part);
    const mid = track.sampleAt(f.at);
    parts.push({ group: part, x: mid.x, z: mid.z, reach: f.to - f.from });
  }

  for (const d of expressways(track)) {
    const whole = reach(d, track);
    const count = Math.ceil((whole.to - whole.from) / SECTION);
    const long = (whole.to - whole.from) / count;
    for (let i = 0; i < count; i++) {
      const from = whole.from + i * long;
      const part = new THREE.Group();
      const yard = new SignYard(track, prints);
      const works = new Works();
      buildExpressway({ track, masonry, works, yard, extra }, d, from, from + long);
      put(part, ...works.build(disposables), ...yard.build(disposables));
      group.add(part);
      const mid = track.sampleAt(from + long / 2);
      parts.push({ group: part, x: mid.x, z: mid.z, reach: long });
    }
  }

  // Small, low, and a long way from any water worth the name.
  hideFromMirror(group);

  return {
    group,
    solids,
    cull(x, z, radius) {
      for (const p of parts) {
        const dx = p.x - x;
        const dz = p.z - z;
        const limit = radius + p.reach;
        p.group.visible = dx * dx + dz * dz < limit * limit;
      }
    },
    setLamps(lit) {
      extra.lamp.emissiveIntensity = lampGlow(lit);
    },
    prepare(renderer) {
      for (const map of prints.textures) renderer.initTexture(map);
      upload(renderer, group);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * Draw a thing once where nobody will see it, all of it, whichever way the
 * camera is looking. A shape goes to the graphics card the first time it is
 * drawn, and the first time ought not to be when it comes over the horizon.
 */
function upload(renderer: THREE.WebGLRenderer, group: THREE.Group): void {
  const scene = new THREE.Scene();
  scene.overrideMaterial = new THREE.MeshBasicMaterial();
  const parent = group.parent;
  const target = new THREE.WebGLRenderTarget(1, 1);
  const camera = new THREE.OrthographicCamera();
  camera.layers.enable(UNREFLECTED);
  const seen: THREE.Object3D[] = [];
  group.traverse((o) => {
    if (o.frustumCulled) seen.push(o);
    o.frustumCulled = false;
  });
  const hidden = group.children.filter((c) => !c.visible);
  for (const c of hidden) c.visible = true;
  scene.add(group);
  const before = renderer.getRenderTarget();
  const shadows = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(before);
  renderer.shadowMap.autoUpdate = shadows;
  for (const o of seen) o.frustumCulled = true;
  for (const c of hidden) c.visible = false;
  if (parent) parent.add(group);
  scene.overrideMaterial.dispose();
  target.dispose();
}
