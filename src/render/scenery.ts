// Everything beside the road: trees, rocks, guardrails, lamp posts, billboards
// and a distant mountain ring. All the dense stuff is instanced, so the whole
// roadside costs a handful of draw calls regardless of track length.

import * as THREE from 'three';
import type { Track } from '../sim/track';
import { CITY, TRACK } from '../sim/config';
import type { Rng, PickupKind } from '../sim/types';
import type { SkyPreset } from './palette';
import { stoneBoulder } from './boulders';
import { isRocky } from './groundpatches';
import { cullByDistance, type DistanceCull } from './cull';
import { START_RUNUP, type Ground } from './ground';
import { throwBack } from './headlamps';
import { forest, plantTrees, type PlantLibrary } from './plants';
import { ribbonGeometry, vergeless, type Band } from './roadmesh';
import { bridgeLamps } from './bridges';
import { lampGlow } from './roadfeatures';
import { expresswayLamps } from './expressway';
import { islandPlants } from './roundabouts';
import { hideFromMirror } from './water';
import type { Solidity } from './physics/surroundings';
import { makeSignTexture, makeCheckerTexture, makeZebraTexture, makeBarkTexture } from './textures';
import { instanceModel, type ModelLibrary } from './models';
import type { PbrSet } from './assets';
import { buildTowns, type TownOptions, type Towns } from './city/town';
import type { Obstacle } from '../sim/obstacles';
import { makeRng } from '../sim/mathx';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { inCity, biomeAt, coastAt, onStreet, type BiomeSegment } from '../sim/biomes';
import {
  leafMaterial, scatterTurf, type TreeSpecies, type TreeVariant, type TurfKit,
} from './foliage';

export interface SceneryHandle {
  group: THREE.Group;
  /** Mountains are re-centred on the camera each frame to fake infinite distance. */
  mountains: THREE.Group;
  /** Where each street lamp hangs, for lighting the road under it. */
  lamps: THREE.Vector3[];
  /** Cities and villages, which have a life of their own to be kept going. */
  towns: Towns | null;
  /** Where people are talking, for whoever does the sound. */
  murmur: THREE.Vector3[];
  /** Everything solid that was put up in here, for things to crash into. */
  solids: Solidity[];
  /**
   * Hide the scenery chunks the fog has already swallowed. Frustum culling
   * alone will not do it: the view is a long thin cone, so a tree four
   * kilometres up the road sits squarely inside it and draws in full.
   */
  cull: DistanceCull;
  /** All of it at another hour, or in other weather. */
  setSky(preset: SkyPreset): void;
  dispose(): void;
}

/**
 * How far you can see before the fog has finished the job, for a given
 * FogExp2 density. Three weights fog by exp(-(density * depth)^2), so at
 * 2.6 / density the far side is 99.9% fog and nothing behind it can matter.
 * Capped so the clearest preset does not simply switch culling off.
 */
export const cullRadius = (fogDensity: number): number =>
  Math.min(2000, 2.6 / fogDensity);

const dummy = new THREE.Object3D();

/** Ground height at a point, including the rolling terrain offset. */
function groundAt(
  track: Track,
  s: number,
  lateral: number,
  elevate: (s: number, lateral: number) => number,
): THREE.Vector3 {
  const p = track.toWorld(s, lateral);
  return new THREE.Vector3(p.x, p.y + elevate(s, lateral), p.z);
}

/**
 * How wide a scenery chunk is, in metres. Small enough that most of the course
 * falls outside the frustum, big enough not to bury the driver in draw calls.
 */
const CHUNK = 200;
const TURF_CHUNK = 60;
/** Where turf has shrunk away to nothing, in metres. */
const TURF_REACH = 120;
/** Metres between one reflecting stud on the barrier and the next. */
const STUDS = 12;

/**
 * Split an instanced mesh into a grid of smaller ones so the frustum can throw
 * most of them away.
 *
 * An InstancedMesh gets a single bounding sphere covering every instance it
 * holds, so one mesh carrying the whole course's trees has a sphere kilometres
 * across. It intersects the frustum wherever you happen to be standing, and
 * three.js then draws it in full - every tree on the track, every frame,
 * including the ones behind you and the ones four kilometres up the road.
 * Bucketing the instances by world position gives each chunk a tight sphere,
 * and the ones you cannot see cost nothing in either the main pass or the
 * shadow pass.
 */
function chunkInstances(mesh: THREE.InstancedMesh, chunkSize = CHUNK): THREE.InstancedMesh[] {
  if (mesh.count <= 8) return [mesh];

  const m = new THREE.Matrix4();
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    // elements[12] and [14] are the translation's x and z.
    const key = `${Math.floor(m.elements[12] / chunkSize)},${Math.floor(m.elements[14] / chunkSize)}`;
    const found = buckets.get(key);
    if (found) found.push(i);
    else buckets.set(key, [i]);
  }
  if (buckets.size < 2) return [mesh];

  const colour = mesh.instanceColor;
  const c = new THREE.Color();
  const out: THREE.InstancedMesh[] = [];
  for (const indices of buckets.values()) {
    // Geometry and material are shared with the original, so a chunk costs
    // nothing but its own instance buffers.
    const chunk = new THREE.InstancedMesh(mesh.geometry, mesh.material, indices.length);
    chunk.name = mesh.name;
    chunk.castShadow = mesh.castShadow;
    chunk.receiveShadow = mesh.receiveShadow;
    chunk.customDepthMaterial = mesh.customDepthMaterial;
    if (colour) {
      chunk.instanceColor = new THREE.InstancedBufferAttribute(
        new Float32Array(indices.length * 3), 3,
      );
    }
    indices.forEach((src, k) => {
      mesh.getMatrixAt(src, m);
      chunk.setMatrixAt(k, m);
      if (colour) {
        c.fromBufferAttribute(colour, src);
        chunk.setColorAt(k, c);
      }
    });
    chunk.instanceMatrix.needsUpdate = true;
    if (chunk.instanceColor) chunk.instanceColor.needsUpdate = true;
    chunk.computeBoundingSphere();
    out.push(chunk);
  }
  return out;
}


/**
 * Keeps scenery's randomness clear of the simulation's.
 *
 * Scenery used to draw from the world's own generator, which meant the
 * renderer could shift the simulation's random sequence simply by drawing a
 * different number of numbers - and it did, because half of it sits behind
 * `if (asset.loaded)`. A rider whose foliage failed to load got different
 * buildings from everybody else in the room.
 */
const SCENERY_SALT = 0x51ce;
const TURF_SALT = 0x70f5;
const WOODS_SALT = 0x3d0d;
/** Tree *appearance* draws from here, so a missing atlas cannot move a wall. */
const FOLIAGE_SALT = 0xf01a;

/**
 * How far out a billboard stands. Measured from the barrier: a split moves that
 * out to where, on an ordinary road, there is room for one, and a rider would go
 * straight through its legs.
 */
export const boardOut = (track: Track, s: number, side: number, rng: Rng): number =>
  side * (track.limitAt(s, side) + rng.range(6.5, 16.5));

export function buildScenery(
  track: Track,
  seed: number,
  preset: SkyPreset,
  models: ModelLibrary,
  biomes: readonly BiomeSegment[],
  ground: Ground,
  treeVariants: readonly TreeVariant[] = [],
  turf: TurfKit | null = null,
  /** Where the simulation says the trees are. Drawn, not decided, here. */
  obstacles: readonly Obstacle[] = [],
  /** The cliff photograph, for the boulders. Null leaves them as modelled. */
  rock: PbrSet | null = null,
  /** Photographed trees. Null falls back to the ones built from leaves. */
  plants: PlantLibrary | null = null,
  /** What towns are built from, and where people cross the road in them. */
  town: Pick<TownOptions, 'kit' | 'crossings' | 'gates' | 'soaking' | 'hollows'> | null = null,
): SceneryHandle {
  const rng: Rng = makeRng((seed ^ SCENERY_SALT) >>> 0);
  // Appearance only - species, tint, which way a trunk faces. Positions and
  // heights belong to the simulation, because they are what you hit.
  const foliageRng: Rng = makeRng((seed ^ FOLIAGE_SALT) >>> 0);
  const group = new THREE.Group();
  group.name = 'scenery';
  const disposables: { dispose(): void }[] = [];
  const solids: Solidity[] = [];
  // Widest the road ever gets, so nothing is planted where a fork will open.
  const maxMedian = track.divided.reduce(
    (m, d) => Math.max(m, d.halfWidth + (d.expressway ? TRACK.express.widen : 0)), 0,
  );
  const edge = track.halfWidth + track.shoulder + maxMedian;
  const edgeAt = (s: number) => track.edgeAt(s) + track.shoulder;
  /** Is this spot beside this bit of road, with `room` to spare, and no other? */
  const ours = (s: number, lateral: number, room: number): boolean =>
    Math.abs(lateral) + room < track.ownGround(s, lateral)
    && track.clearance(s, lateral) > room + 5.4;
  const elevate = ground.heightAt;
  const towns = town && buildTowns({ track, seed, biomes, ground, preset, ...town });
  if (towns) {
    group.add(towns.group);
    disposables.push(towns);
  }
  /** Whether a village has put a house or a path here, or nearly. */
  const builtOn = (s: number, lateral: number, near = 0): boolean => {
    if (!towns) return false;
    const p = track.toWorld(s, lateral);
    if (!near) return towns.covers(p.x, p.z);
    return [[0, 0], [near, 0], [-near, 0], [0, near], [0, -near]].some(([x, z]) => towns.covers(p.x + x!, p.z + z!));
  };
  const submerged = (s: number, lateral: number): boolean =>
    track.sampleAt(s).y + elevate(s, lateral) < ground.waterAt(s, lateral) + 0.2;

  // ---------------------------------------------------------------- trees
  // What grows where. Each biome draws from its own list of species, which is
  // most of what makes one stretch of road feel different from the next.
  const SPECIES_BY_BIOME: Record<string, TreeSpecies[]> = {
    country: ['conifer', 'conifer', 'broadleaf', 'oak', 'maple', 'bush'],
    hills: ['conifer', 'conifer', 'conifer', 'bush'],
    jungle: ['jungle', 'jungle', 'jungle', 'broadleaf', 'bush', 'bush'],
    coast: ['broadleaf', 'oak', 'bush', 'bush'],
    paddy: ['bush', 'broadleaf'],
    city: ['oak', 'maple', 'bush'],
    // High ground: conifers thinning out as the walls climb.
    mountain: ['conifer', 'conifer', 'conifer', 'bush'],
    // Hedgerows and orchard trees around the houses.
    village: ['oak', 'maple', 'broadleaf', 'bush', 'bush'],
  };

  /** How thickly trees are planted, and how far back from the road. */
  const DENSITY_BY_BIOME: Record<string, { skip: number; reach: number; height: [number, number] }> = {
    country: { skip: 0.18, reach: 100, height: [8, 21] },
    hills: { skip: 0.1, reach: 130, height: [9, 24] },
    jungle: { skip: 0.02, reach: 70, height: [10, 26] },
    coast: { skip: 0.55, reach: 45, height: [9, 17] },
    paddy: { skip: 0.82, reach: 60, height: [5, 11] },
    city: { skip: 0.85, reach: 0, height: [5, 8] },
    mountain: { skip: 0.3, reach: 150, height: [7, 18] },
    village: { skip: 0.55, reach: 75, height: [6, 14] },
  };

  const bySpecies = new Map<TreeSpecies, number[]>();
  treeVariants.forEach((v, i) => {
    const list = bySpecies.get(v.species) ?? [];
    list.push(i);
    bySpecies.set(v.species, list);
  });

  interface TreeSpot { s: number; lateral: number; height: number; rot: number; kind: number; tint: number; species: TreeSpecies }
  const treePlacements: TreeSpot[] = [];

  /*
   * The wood, as the simulation planted it.
   *
   * Positions and heights are not decided here any more. They are what a rider
   * collides with, so they belong to the simulation - which grows them from
   * the room's seed on a stream of its own, so every browser in a race has the
   * identical trees in the identical places. All that is left here is what a
   * tree looks like: which species, which way round, and how it is tinted.
   */
  if (treeVariants.length || plants) {
    for (const o of obstacles) {
      const biome = biomeAt(biomes, o.s);
      const species = o.onIsland
        ? (foliageRng.chance(0.45) ? ['bush'] : biome === 'jungle' ? ['jungle'] : ['conifer'])
        : (SPECIES_BY_BIOME[biome] ?? SPECIES_BY_BIOME.country);
      const pick = species[Math.floor(foliageRng() * species.length)] as TreeSpecies;
      const pool = bySpecies.get(pick) ?? bySpecies.get('broadleaf') ?? [0];
      const kind = pool[Math.floor(foliageRng() * pool.length)];
      treePlacements.push({
        s: o.s,
        lateral: o.lateral,
        height: o.height,
        rot: foliageRng() * Math.PI * 2,
        // Subtle per-tree tint so no two neighbours match exactly.
        tint: foliageRng.range(0.78, 1.12),
        kind,
        species: pick,
      });
      // None standing in a lake. They are far behind the barrier, so there is
      // nobody to ride into the one that is not drawn.
      // A street plants its own, where the kerb and the shops leave room for one.
      if (submerged(o.s, o.lateral) || (towns && (inCity(biomes, o.s) || builtOn(o.s, o.lateral, 1.6)))) treePlacements.pop();
    }
  }

  const instancedMeshes: THREE.InstancedMesh[] = [];

  if (plants) {
    // Roadside trees where the simulation put them, and the woods behind.
    const woods = forest(makeRng((seed ^ WOODS_SALT) >>> 0), {
      from: 0,
      to: track.length,
      kindAt: (s) => biomeAt(biomes, s),
      keep: (s, lateral) => {
        const sea = coastAt(biomes, s);
        if (sea.blend > 0.2 && Math.sign(lateral) === sea.side) return false;
        if (!ours(s, lateral, 1) || builtOn(s, lateral, 2.4)) return false;
        return !submerged(s, lateral) && ground.normalAt(s, lateral).y > 0.72;
      },
    });
    const planted = plantTrees(plants, [
      ...treePlacements.map((t) => ({
        ...t, pick: (t.rot * 1.7) % 1, at: groundAt(track, t.s, t.lateral, elevate),
      })),
      ...woods.map((t) => ({ ...t, at: groundAt(track, t.s, t.lateral, elevate) })),
      ...islandPlants(track, ground),
      ...(towns?.plants ?? []),
    ]);
    instancedMeshes.push(...planted.meshes);
    disposables.push(planted);
  } else if (treeVariants.length && treePlacements.length) {
    const buckets: TreeSpot[][] = treeVariants.map(() => []);
    for (const spot of treePlacements) buckets[Math.min(spot.kind, treeVariants.length - 1)].push(spot);

    const tintColour = new THREE.Color();
    const barkTex = makeBarkTexture();
    const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, roughness: 0.95 });
    const trunkGeo = new THREE.CylinderGeometry(0.018, 0.038, 1, 6, 1, true);
    trunkGeo.translate(0, 0.5, 0);
    disposables.push(barkTex, barkMat, trunkGeo);

    // Trunks for everything except the shrubs, in one instanced draw.
    const trunked = treePlacements.filter((sp) => treeVariants[sp.kind].species !== 'bush');
    if (trunked.length) {
      const trunks = new THREE.InstancedMesh(trunkGeo, barkMat, trunked.length);
      trunks.castShadow = true;
      trunks.frustumCulled = false;
      trunked.forEach((spot, i) => {
        const pos = groundAt(track, spot.s, spot.lateral, elevate);
        dummy.position.copy(pos);
        dummy.rotation.set(0, spot.rot, 0);
        // Stops inside the leaves: the canopy no longer hides a full pole.
        const conifer = treeVariants[spot.kind].species === 'conifer';
        const girth = spot.height * (conifer ? 0.55 : 0.85);
        dummy.scale.set(girth, spot.height * (conifer ? 0.86 : 0.66), girth);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
      });
      trunks.instanceMatrix.needsUpdate = true;
      instancedMeshes.push(trunks);
    }

    treeVariants.forEach((variant, vi) => {
      const spots = buckets[vi];
      if (!spots.length) return;

      const mat = leafMaterial(variant.texture);
      const mesh = new THREE.InstancedMesh(variant.geometry, mat, spots.length);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      spots.forEach((spot, i) => {
        const pos = groundAt(track, spot.s, spot.lateral, elevate);
        dummy.position.copy(pos);
        dummy.rotation.set(0, spot.rot, 0);
        dummy.scale.setScalar(spot.height);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        tintColour.setRGB(spot.tint * 0.96, spot.tint, spot.tint * 0.9);
        mesh.setColorAt(i, tintColour);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      instancedMeshes.push(mesh);
      // The leaves themselves are kept: the next race plants the same trees.
      disposables.push(mat);
    });
  }

  // ----------------------------------------------------------------- turf
  // Ground texture alone reads as painted on at speed; actual blades catching
  // the light beside the road are what sell it. Four clumps, thousands of times.
  const turfMeshes: THREE.InstancedMesh[] = [];
  if (turf) {
    // A generator of its own, so turf failing to load cannot move the houses.
    const clumps = scatterTurf(makeRng((seed ^ TURF_SALT) >>> 0), {
      from: -START_RUNUP,
      to: track.length,
      edgeAt,
      keep: (s, lateral) => {
        if (inCity(biomes, s)) return false;
        const sea = coastAt(biomes, s);
        if (sea.blend > 0.4 && Math.sign(lateral) === sea.side) return false;
        if (!ours(s, lateral, 0) || submerged(s, lateral) || builtOn(s, lateral)) return false;
        // Thinned on the inside of a corner, where there is less ground to fill.
        if (((s * 7.13) % 1 + 1) % 1 > track.stretch(s, lateral)) return false;
        return Math.abs(lateral) < 22 || !isRocky(ground.normalAt(s, lateral).y);
      },
    });
    const mat = leafMaterial(turf.texture, { fadeAt: TURF_REACH });
    const tint = new THREE.Color();
    turf.clumps.forEach((geometry, kind) => {
      const spots = clumps.filter((c) => c.kind === kind);
      if (!spots.length) return;
      const mesh = new THREE.InstancedMesh(geometry, mat, spots.length);
      mesh.receiveShadow = true;
      spots.forEach((c, i) => {
        dummy.position.copy(groundAt(track, c.s, c.lateral, elevate));
        dummy.rotation.set(0, c.rot, 0);
        dummy.scale.setScalar(c.size);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, tint.setRGB(c.tint * 0.62, c.tint * 0.62, c.tint * 0.5));
      });
      turfMeshes.push(mesh);
    });
    disposables.push(mat);
  }

  // ---------------------------------------------------------------- rocks
  const rockCount = Math.floor(track.length / 26);
  const rockPlacements: { s: number; lateral: number; scale: number; rot: number }[] = [];
  for (let i = 0; i < rockCount; i++) {
    const s = rng.range(10, track.length);
    if (onStreet(biomes, s)) continue;
    const rock = {
      s,
      lateral: (rng.chance(0.5) ? -1 : 1) * rng.range(edge + 1.2, 60),
      scale: rng.range(0.7, 2.6),
      rot: rng() * Math.PI * 2,
    };
    if (ours(rock.s, rock.lateral, 2) && !submerged(rock.s, rock.lateral)) rockPlacements.push(rock);
  }

  if (models.ok && models.rocks.length) {
    const boulders = rock ? models.rocks.map((m) => stoneBoulder(m, rock)) : models.rocks;
    const buckets: THREE.Matrix4[][] = boulders.map(() => []);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const tilt = new THREE.Quaternion();
    rockPlacements.forEach((r, i) => {
      const idx = i % models.rocks.length;
      const pos = groundAt(track, r.s, r.lateral, elevate);
      const { size } = boulders[idx];
      const unit = size.y > 0.001 ? (r.scale * 1.4) / size.y : 1;
      v.set(pos.x, pos.y, pos.z);
      // Laid on the slope, or the downhill side hangs in the air.
      tilt.setFromUnitVectors(up, ground.normalAt(r.s, r.lateral));
      q.setFromAxisAngle(up, r.rot).premultiply(tilt);
      sc.setScalar(unit);
      buckets[idx].push(m4.compose(v, q, sc).clone());
      const half = [size.x * 0.4, size.y * 0.45, size.z * 0.4].map((d) => d * unit);
      solids.push({
        shape: 'box', half, turn: q.clone(),
        at: new THREE.Vector3(0, half[1], 0).applyQuaternion(q).add(v),
      });
    });
    boulders.forEach((boulder, i) => {
      if (rock) for (const p of boulder.parts) disposables.push(p.geometry, p.material);
      if (!buckets[i].length) return;
      instancedMeshes.push(...instanceModel(boulder, buckets[i], { receiveShadow: true }));
    });
  } else {
    const rockGeo = new THREE.IcosahedronGeometry(1, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x6d6a64, roughness: 1, flatShading: true });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockPlacements.length);
    rocks.castShadow = true;
    rocks.receiveShadow = true;
    rockPlacements.forEach((r, i) => {
      const pos = groundAt(track, r.s, r.lateral, elevate);
      dummy.position.set(pos.x, pos.y + 0.2, pos.z);
      dummy.rotation.set(r.rot, r.rot * 1.7, r.rot * 0.4);
      dummy.scale.set(r.scale, r.scale * 0.7, r.scale);
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
    });
    rocks.instanceMatrix.needsUpdate = true;
    instancedMeshes.push(rocks);
    disposables.push(rockGeo, rockMat);
  }

  // ------------------------------------------------------------ guardrails
  // Posts march down both shoulders; they read as a speed reference.
  const postSpacing = 4;
  const postCount = Math.floor((track.length + START_RUNUP) / postSpacing) * 2 + 4;
  const postGeo = new THREE.BoxGeometry(0.14, 1.0, 0.14);
  const postMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.5, metalness: 0.65 });
  const posts = new THREE.InstancedMesh(postGeo, postMat, postCount);
  let pi = 0;
  const away = [vergeless(track, -1), vergeless(track, 1)];
  for (let s = -START_RUNUP; s < track.length && pi < postCount; s += postSpacing) {
    if (onStreet(biomes, s)) continue;
    for (const sign of [-1, 1]) {
      if (pi >= postCount) break;
      if (away[sign < 0 ? 0 : 1].some((g) => s > g.from && s < g.to)) continue;
      // Same line as the guardrail beam in roadmesh.ts.
      const p = track.toWorld(s, sign * track.limitAt(s, sign));
      dummy.position.set(p.x, p.y + 0.42, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      posts.setMatrixAt(pi++, dummy.matrix);
    }
  }
  posts.count = pi;
  posts.instanceMatrix.needsUpdate = true;
  instancedMeshes.push(posts);
  disposables.push(postGeo, postMat);

  // A stud on the rail every so often, which is how you see where a road goes in the
  // dark: by day they are next to nothing.
  const studs: THREE.Matrix4[] = [];
  for (let s = -START_RUNUP; s < track.length; s += STUDS) {
    if (onStreet(biomes, s)) continue;
    for (const sign of [-1, 1]) {
      if (away[sign < 0 ? 0 : 1].some((g) => s > g.from && s < g.to)) continue;
      const p = track.toWorld(s, sign * (track.limitAt(s, sign) - 0.05));
      dummy.position.set(p.x, p.y + 1.03, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      studs.push(dummy.matrix.clone());
    }
  }
  const studGeo = new THREE.BoxGeometry(0.13, 0.2, 0.03);
  const studMat = throwBack(new THREE.MeshStandardMaterial({ color: 0xffb347, roughness: 0.4 }), 3);
  const row = new THREE.InstancedMesh(studGeo, studMat, Math.max(1, studs.length));
  row.count = studs.length;
  studs.forEach((m, i) => row.setMatrixAt(i, m));
  instancedMeshes.push(row);
  disposables.push(studGeo, studMat);

  // ------------------------------------------------------------ lamp posts
  const lampSpacing = 78;
  const lamps: THREE.Vector3[] = [...expresswayLamps(track), ...bridgeLamps(track), ...(towns?.lamps ?? [])];
  const lampCount = Math.floor(track.length / lampSpacing);
  const poleGeo = new THREE.CylinderGeometry(0.12, 0.16, 8.5, 6);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.6, metalness: 0.5 });
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, lampCount);
  poles.castShadow = true;
  const headGeo = new THREE.BoxGeometry(0.5, 0.22, 1.5);
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xffe9b8,
    emissive: 0xffd98a,
    emissiveIntensity: lampGlow(preset.night),
    toneMapped: false,
  });
  const heads = new THREE.InstancedMesh(headGeo, headMat, lampCount);
  let standing = 0;
  for (let i = 0; i < lampCount; i++) {
    const s = 40 + i * lampSpacing;
    // A street has its own, an expressway has a row down the middle, and a bridge
    // has them on its parapets.
    if (onStreet(biomes, s) || track.expresswayAt(s) > 0 || track.bridgeAt(s) > 0) continue;
    // Per-post, not the global `edge`. That constant folds in the widest
    // median anywhere on the track, so on the undivided majority of the road
    // every lamp stood nine metres out in a field.
    const roadEdge = edgeAt(s);
    const p = track.toWorld(s, roadEdge + 1.8);
    dummy.position.set(p.x, p.y + 4.25, p.z);
    dummy.rotation.set(0, p.heading, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poles.setMatrixAt(standing, dummy.matrix);
    solids.push({
      shape: 'post', half: [0.15, 4.25], at: dummy.position.clone(), turn: dummy.quaternion.clone(),
    });

    const head = track.toWorld(s, roadEdge + 0.6);
    dummy.position.set(head.x, p.y + 8.4, head.z);
    lamps.push(new THREE.Vector3(head.x, p.y + 8.25, head.z));
    dummy.updateMatrix();
    heads.setMatrixAt(standing++, dummy.matrix);
  }
  poles.count = standing;
  heads.count = standing;
  poles.instanceMatrix.needsUpdate = true;
  heads.instanceMatrix.needsUpdate = true;
  instancedMeshes.push(poles, heads);
  disposables.push(poleGeo, poleMat, headGeo, headMat);

  // ------------------------------------------------------------ billboards
  const slogans = ['MOTORUSH', 'NO RULES', 'RIDE OR DIE', 'FULL THROTTLE', 'STAY NASTY'];
  const boardGeo = new THREE.PlaneGeometry(8, 4);
  const legGeo = new THREE.BoxGeometry(0.3, 5, 0.3);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.8 });
  disposables.push(boardGeo, legGeo, legMat);
  for (let s = 420; s < track.length; s += rng.range(500, 900)) {
    if (onStreet(biomes, s)) continue;
    const sign = rng.chance(0.5) ? -1 : 1;
    const lateral = boardOut(track, s, sign, rng);
    // Nor down in a valley, where the only people to read it are in boats.
    if (!ours(s, lateral, 6) || elevate(s, lateral) < -3 || submerged(s, lateral)) continue;
    const pos = groundAt(track, s, lateral, elevate);
    const tex = makeSignTexture(slogans[Math.floor(rng() * slogans.length)]);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, side: THREE.DoubleSide });
    const board = new THREE.Mesh(boardGeo, mat);
    const heading = track.headingAt(s);
    board.position.set(pos.x, pos.y + 6, pos.z);
    // A PlaneGeometry faces +Z; turn its FRONT toward the road or the text
    // reads mirrored from the only angle anyone sees it from.
    board.rotation.y = heading + (sign > 0 ? -Math.PI / 2 : Math.PI / 2);
    board.castShadow = true;
    group.add(board);

    for (const off of [-2.6, 2.6]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(
        pos.x + Math.cos(board.rotation.y) * off,
        pos.y + 2.5,
        pos.z - Math.sin(board.rotation.y) * off,
      );
      group.add(leg);
      solids.push({
        shape: 'box', half: [0.15, 2.5, 0.15], at: leg.position.clone(), turn: leg.quaternion.clone(),
      });
    }
    disposables.push(mat, tex);
  }

  // ------------------------------------------------------------- mountains
  const mountains = new THREE.Group();
  mountains.name = 'mountains';
  // Enough sides to read as a ridge rather than a pyramid, pushed far enough
  // out that they barely move and sit low on the horizon.
  const mtnGeo = new THREE.ConeGeometry(1, 1, 9);
  const mtnMat = new THREE.MeshBasicMaterial({
    fog: false,
  });
  // Almost the haze colour: distant hills should be atmosphere, not objects.
  const inHaze = (sky: SkyPreset): void => { mtnMat.color.set(sky.haze).lerp(new THREE.Color(sky.fog), 0.6); };
  inHaze(preset);
  const ridge = 26;
  for (let i = 0; i < ridge; i++) {
    const a = (i / ridge) * Math.PI * 2 + rng.range(-0.1, 0.1);
    const dist = rng.range(3200, 4300);
    const h = rng.range(150, 380);
    const m = new THREE.Mesh(mtnGeo, mtnMat);
    // Sink the base well below the horizon so only the peaks show.
    m.position.set(Math.cos(a) * dist, h / 2 - 150, Math.sin(a) * dist);
    m.scale.set(rng.range(600, 1100), h, rng.range(600, 1100));
    m.rotation.y = rng() * Math.PI;
    mountains.add(m);
  }
  group.add(mountains);
  disposables.push(mtnGeo, mtnMat);

  // Chunk last, once every instance is placed: the whole point is a tight
  // bounding sphere per chunk, which needs the final positions.
  const chunked = instancedMeshes.flatMap((m) => chunkInstances(m));
  // Turf is tiny and there is a great deal of it, so it goes in small pieces
  // and is dropped long before the fog would have taken it.
  const turfed = turfMeshes.flatMap((m) => chunkInstances(m, TURF_CHUNK));
  for (const m of turfed) hideFromMirror(m);
  for (const mesh of [...chunked, ...turfed]) group.add(mesh);
  const cullScenery = cullByDistance(chunked);
  const cullTurf = cullByDistance(turfed, TURF_REACH);

  return {
    group,
    mountains,
    lamps,
    towns,
    murmur: towns?.murmur ?? [],
    solids: [...solids, ...(towns?.solids ?? [])],
    cull(x, z, radius) {
      towns?.cull(x, z, radius);
      cullScenery(x, z, radius);
      cullTurf(x, z, radius);
    },
    setSky(sky) {
      towns?.setSky(sky);
      headMat.emissiveIntensity = lampGlow(sky.night);
      inHaze(sky);
    },
    dispose() {
      for (const d of disposables) d.dispose();
      for (const m of instancedMeshes) m.dispose();
      for (const m of [...chunked, ...turfMeshes, ...turfed]) m.dispose();
    },
  };
}

// ------------------------------------------------------------------ pickups
const PICKUP_STYLE: Record<PickupKind, { color: number; emissive: number }> = {
  health: { color: 0x25d366, emissive: 0x0f7a38 },
  club: { color: 0xd98b3a, emissive: 0x7a4715 },
};

export interface PickupRig {
  root: THREE.Group;
  spin: THREE.Group;
  dispose(): void;
}

/** Floating, spinning crate marking a roadside pickup. */
export function createPickupMesh(kind: PickupKind): PickupRig {
  const style = PICKUP_STYLE[kind];
  const root = new THREE.Group();
  const spin = new THREE.Group();
  root.add(spin);

  const mat = new THREE.MeshStandardMaterial({
    color: style.color,
    emissive: style.emissive,
    emissiveIntensity: 0.8,
    roughness: 0.3,
    metalness: 0.3,
  });
  const geo = new THREE.OctahedronGeometry(0.62, 0);
  const core = new THREE.Mesh(geo, mat);
  core.castShadow = true;
  spin.add(core);

  const ringGeo = new THREE.TorusGeometry(0.95, 0.06, 6, 18);
  const ringMat = new THREE.MeshStandardMaterial({
    color: style.color,
    emissive: style.color,
    emissiveIntensity: 1.2,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  spin.add(ring);

  return {
    root,
    spin,
    dispose() {
      geo.dispose();
      mat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
  };
}

// ---------------------------------------------------------------- people
export interface PedestrianRig {
  root: THREE.Group;
  body: THREE.Group;
  /** Thighs and upper arms, pivoting at hip and shoulder. */
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  armL: THREE.Mesh;
  armR: THREE.Mesh;
  /** Lower halves, hung off the joint above them. */
  shinL: THREE.Mesh;
  shinR: THREE.Mesh;
  forearmL: THREE.Mesh;
  forearmR: THREE.Mesh;
  /** Where this person is in their own stride. Theirs alone, and integrated. */
  phase: number;
  dispose(): void;
}

/** Where the joints sit, measured up from the pavement. */
const HIP_Y = 0.78;
const THIGH = 0.42;
const SHIN = 0.36;
const SHOULDER_Y = 1.3;
const UPPER_ARM = 0.28;
const FOREARM = 0.24;

const SKIN = [0xf0c9a0, 0xd9a878, 0xa9754f, 0x7a4f31, 0x5a3820] as const;

/** The start marshal's checkered flag, on a pole held near the bottom. */
export function makeFlag(): { pole: THREE.Object3D; dispose(): void } {
  const poleGeo = new THREE.CylinderGeometry(0.014, 0.018, 1.5, 8).translate(0, 0.6, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b5233, roughness: 0.7 });
  const pole = new THREE.Mesh(poleGeo, poleMat);
  pole.castShadow = true;

  const cloth = makeCheckerTexture({ squares: 6 });
  const clothGeo = new THREE.PlaneGeometry(0.75, 0.52, 10, 4).translate(0.39, 1.08, 0);
  // Hanging in a breeze rather than stretched on a board.
  const p = clothGeo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 9 + p.getY(i) * 2) * 0.06 * p.getX(i) / 0.75);
  clothGeo.computeVertexNormals();
  const clothMat = new THREE.MeshStandardMaterial({ map: cloth, side: THREE.DoubleSide, roughness: 0.9 });
  const flag = new THREE.Mesh(clothGeo, clothMat);
  flag.castShadow = true;
  pole.add(flag);
  return {
    pole,
    dispose() {
      for (const d of [poleGeo, poleMat, cloth, clothGeo, clothMat]) d.dispose();
    },
  };
}

/** A person: torso, head, two legs, two arms. Enough to read at speed. */
export function createPedestrianMesh(colour: number, kind: string, seed = 0): PedestrianRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const materials: THREE.Material[] = [];
  const mat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const shirt = mat(new THREE.MeshStandardMaterial({ color: colour, roughness: 0.85 }));
  const trousers = mat(new THREE.MeshStandardMaterial({ color: 0x2d3340, roughness: 0.9 }));
  const skin = mat(new THREE.MeshStandardMaterial({
    color: SKIN[Math.abs(seed) % SKIN.length],
    roughness: 0.75,
  }));

  const torsoGeo = new THREE.BoxGeometry(0.42, 0.56, 0.24);
  const torso = new THREE.Mesh(torsoGeo, shirt);
  torso.position.y = 1.06;
  torso.castShadow = true;
  body.add(torso);

  const headGeo = new THREE.SphereGeometry(0.135, 10, 8);
  const head = new THREE.Mesh(headGeo, skin);
  head.position.y = 1.46;
  head.castShadow = true;
  body.add(head);

  // Legs in two pieces, each hung from the joint above it.
  //
  // The pivot is the whole point. A leg used to be one box positioned at its
  // own centre, so swinging it rotated about knee height: the foot went
  // forward and the top of the thigh went backwards through the hip. That is
  // what made the crowd look like scissors rather than people. Translating
  // the geometry up puts the origin at the joint, exactly as the arms below
  // have always done.
  const thighGeo = new THREE.BoxGeometry(0.15, THIGH, 0.17);
  thighGeo.translate(0, -THIGH / 2, 0);
  const legL = new THREE.Mesh(thighGeo, trousers);
  legL.position.set(-0.11, HIP_Y, 0);
  legL.castShadow = true;

  const shinGeo = new THREE.BoxGeometry(0.14, SHIN, 0.16);
  shinGeo.translate(0, -SHIN / 2, 0);
  const shinL = new THREE.Mesh(shinGeo, trousers);
  shinL.position.y = -THIGH;
  shinL.castShadow = true;
  legL.add(shinL);

  const legR = legL.clone(true);
  legR.position.x = 0.11;
  const shinR = legR.children[0] as THREE.Mesh;
  body.add(legL, legR);

  const armGeo = new THREE.BoxGeometry(0.11, UPPER_ARM, 0.13);
  // Pivot at the shoulder so rotation swings the arm properly.
  armGeo.translate(0, -UPPER_ARM / 2, 0);
  const armL = new THREE.Mesh(armGeo, shirt);
  armL.position.set(-0.27, SHOULDER_Y, 0);

  const forearmGeo = new THREE.BoxGeometry(0.10, FOREARM, 0.12);
  forearmGeo.translate(0, -FOREARM / 2, 0);
  const forearmL = new THREE.Mesh(forearmGeo, skin);
  forearmL.position.y = -UPPER_ARM;
  armL.add(forearmL);

  const armR = armL.clone(true);
  armR.position.x = 0.27;
  const forearmR = armR.children[0] as THREE.Mesh;
  body.add(armL, armR);

  const geos: THREE.BufferGeometry[] = [
    torsoGeo, headGeo, thighGeo, shinGeo, armGeo, forearmGeo,
  ];

  // The start marshal waves a checkered flag.
  if (kind === 'marshal') {
    const flag = makeFlag();
    flag.pole.position.set(0, 0.5, 0);
    flag.pole.rotation.z = -0.5;
    armR.add(flag.pole);
    geos.push(flag as unknown as THREE.BufferGeometry);
  }

  return {
    root,
    body,
    legL,
    legR,
    armL,
    armR,
    shinL,
    shinR,
    forearmL,
    forearmR,
    phase: 0,
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

// ------------------------------------------------------------- crossings
/** Zebra stripes at each city crossing. The lights belong to the street. */
export function buildCrossings(
  track: Track,
  crossings: readonly { s: number }[],
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'crossings';
  if (!crossings.length) return { group, dispose() {} };

  const zebraTex = makeZebraTexture();
  // Lit, like the rest of the road paint - unlit white stripes glow at dusk.
  const zebraMat = new THREE.MeshStandardMaterial({
    map: zebraTex,
    roughness: 0.75,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
  });

  // Deliberately not `track.halfWidth`: that is the width of ONE carriageway,
  // and where the road splits it painted the crossing from -9 to +9 - which is
  // the island, not the road. A crossing is laid over whatever tarmac is
  // actually there, which on a divided street is two separate stretches of it.

  const geos: THREE.BufferGeometry[] = [];

  for (const crossing of crossings) {
    // One ribbon per side. With no median the two meet on the centreline and
    // read as a single crossing; with one they stop at the island's kerb and
    // start again on its far side, which is what a crossing over a divided
    // street looks like.
    const sides: Band[][] = [
      [
        { lateral: (x: number) => -track.edgeAt(x), u: 0 },
        { lateral: (x: number) => -track.medianAt(x), u: 1 },
      ],
      [
        { lateral: (x: number) => track.medianAt(x), u: 0 },
        { lateral: (x: number) => track.edgeAt(x), u: 1 },
      ],
    ];
    const geo = mergeGeometries(sides.map((bands) => ribbonGeometry(
      track,
      bands,
      3.2,
      () => 0.018,
      1.6,
      crossing.s,
      crossing.s + CITY.crossingLength,
    )));
    const stripes = new THREE.Mesh(geo, zebraMat);
    stripes.renderOrder = 2;
    group.add(stripes);
    geos.push(geo);
  }

  return {
    group,
    dispose() {
      for (const g of geos) g.dispose();
      zebraMat.dispose();
      zebraTex.dispose();
    },
  };
}
