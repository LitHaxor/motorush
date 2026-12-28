// Track geometry: asphalt, gravel shoulders and rolling terrain, all generated
// as ribbons that follow the centreline so they hug every crest and corner.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROUNDABOUT } from '../sim/roundabout';
import type { Track } from '../sim/track';
import type { SkyPreset } from './palette';
import {
  makeMarkingsTexture, makeCheckerTexture, makeGuardrailTexture, makePavementTexture,
} from './textures';
import { applyPbr, type GroundTextures } from './assets';
import { soak, type Soaking } from './weather';
import { paveCities } from './city/land';
import { cullByDistance, inLengths, type DistanceCull } from './cull';
import { PAINT_BACK, throwBack } from './headlamps';
import {
  PADDY, paddyLevel, ROW, START_RUNUP, type ElevateFn, type Ground, type Paddy,
} from './ground';
import { expressways, reach } from './expressway';
import { mouthHalf, onRing } from './groundworks';
import { makePatchTexture, patchGround, PATCH_TINTS } from './groundpatches';
import type { BiomeSegment } from '../sim/biomes';

export interface Band {
  /** Constant offset, or one that varies along the track (the median does). */
  lateral: number | ((s: number) => number);
  u: number | ((s: number) => number);
  /**
   * Height for this band alone, added on top of the ribbon's `elevate`. Lets a
   * strip carry its own kerb: two bands at the same lateral, different heights.
   */
  lift?: number | ((s: number) => number);
}

const bandAt = (band: Band, s: number): number =>
  typeof band.lateral === 'function' ? band.lateral(s) : band.lateral;

const liftAt = (band: Band, s: number): number =>
  band.lift === undefined ? 0 : typeof band.lift === 'function' ? band.lift(s) : band.lift;

/**
 * Close the open edge of a raised ribbon with a kerb face: a copy of the
 * outermost band dropped below the surface it sits on.
 *
 * A raised slab with no riser is a slab floating in mid-air. At the grazing
 * angles you ride at, a view ray crossing the edge just below the top slips
 * underneath it, misses every surface in the scene and renders the sky dome -
 * so the kerb reads as a bright hairline of sky running its whole length.
 *
 * The full-height duplicate beside each face is what keeps the top flat: the
 * zero-area quad between the twins contributes nothing to `computeVertexNormals`,
 * so the riser stays vertical instead of averaging into the surface.
 */
export function withKerbFaces(bands: Band[], drop: number | ((s: number) => number)): Band[] {
  const first = bands[0];
  const last = bands[bands.length - 1];
  return [
    { ...first, lift: drop },
    { ...first },
    ...bands.slice(1, -1),
    { ...last },
    { ...last, lift: drop },
  ];
}

/**
 * Metres of road in one piece of it. Shorter leaves less out of sight to draw and
 * takes more telling: at this, three or four pieces of each strip are in view.
 */
const LENGTH = 500;

/** How far the island between two carriageways stands over the tarmac. */
const MEDIAN_KERB = 0.06;

/**
 * The island between the carriageways: its bands, kerbs included, and how high
 * it stands.
 *
 * It is up from the first centimetre there is of it. The tarmac either side is
 * already parting by then, and while the strip lay flat until it was a hand's
 * breadth wide, a line of sky showed down the middle of the road between the
 * two, at both ends of every split.
 */
export function island(track: Track): { bands: Band[]; height: (s: number) => number } {
  const open = (s: number): boolean => track.medianAt(s) > 0;
  // Several columns across, so a wide one is not two long thin triangles.
  const columns = 6;
  const top: Band[] = Array.from({ length: columns + 1 }, (_, i) => {
    const f = (i / columns) * 2 - 1; // -1 .. 1
    return { lateral: (s: number) => f * track.medianAt(s), u: (f + 1) / 2 };
  });
  return {
    // The faces go on below the tarmac, so their bottom edge is buried rather than
    // z-fighting the asphalt they meet.
    bands: withKerbFaces(top, (s) => (open(s) ? -(MEDIAN_KERB + 0.02) : 0)),
    height: (s) => (open(s) ? MEDIAN_KERB : -0.02),
  };
}

/**
 * Build a strip that follows the track. `bands` are lateral offsets across the
 * strip; `vScale` is how many metres of track one texture tile covers.
 */
export function ribbonGeometry(
  track: Track,
  bands: Band[],
  vScale: number,
  elevate?: ElevateFn,
  step = track.step,
  fromS = -START_RUNUP,
  toS = track.length,
): THREE.BufferGeometry {
  const rows = Math.max(2, Math.ceil((toS - fromS) / step) + 1);
  const cols = bands.length;
  const positions = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

  for (let r = 0; r < rows; r++) {
    const s = Math.min(toS, fromS + r * step);
    for (let c = 0; c < cols; c++) {
      const band = bands[c];
      const lateral = bandAt(band, s);
      track.toWorld(s, lateral, p);
      const i = (r * cols + c) * 3;
      positions[i] = p.x;
      positions[i + 1] = p.y + (elevate ? elevate(s, lateral) : 0) + liftAt(band, s);
      positions[i + 2] = p.z;
      const j = (r * cols + c) * 2;
      uvs[j] = typeof band.u === 'function' ? band.u(s) : band.u;
      uvs[j + 1] = s / vScale;
    }
  }

  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = (r + 1) * cols + c;
      const e = d + 1;
      // Counter-clockwise when viewed from above, so the face normals point up.
      // Get this backwards and the whole road is back-face culled.
      indices.push(a, b, d, b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** The stretches of `from`..`to` that are not in any of `gaps`. */
export function between(
  from: number, to: number, gaps: readonly { from: number; to: number }[],
): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let at = from;
  for (const g of [...gaps].sort((a, b) => a.from - b.from)) {
    if (g.from > at) out.push({ from: at, to: Math.min(g.from, to) });
    at = Math.max(at, g.to);
  }
  if (at < to) out.push({ from: at, to });
  return out.filter((r) => r.to - r.from > 0.5);
}

/**
 * Where a roundabout takes one side of the road off somewhere else, and what is
 * built there is built by roundabouts.ts. The left goes first and comes back
 * last: on the right only the verge changes hands, and only round the ring.
 */
export const elsewhere = (track: Track, sign: number): { from: number; to: number }[] =>
  track.rings.map(({ enter, leave }) => (sign < 0
    ? { from: enter - ROUNDABOUT.going, to: leave + ROUNDABOUT.going } : { from: enter, to: leave }));

/** The same for the verge alone, which also stops wherever a street comes in and on a bridge. */
export const vergeless = (track: Track, sign: number): { from: number; to: number }[] => [
  ...elsewhere(track, sign),
  ...track.bridges.map(({ from, to }) => ({ from, to })),
  ...track.junctions.filter(({ feature }) => feature.cross!.includes(sign > 0 ? 1 : -1)).map((j) => {
    const half = mouthHalf(j);
    return { from: j.feature.at - half, to: j.feature.at + half };
  }),
];

/** Cities and villages, where there are kerbs and walls and no crash barrier. */
export const streets = (biomes: readonly BiomeSegment[]): { from: number; to: number }[] =>
  biomes.filter((b) => b.kind === 'city' || b.kind === 'village');

/** What the road and its verges are made of, for whatever else is built of the same. */
export interface RoadMaterials {
  asphalt: THREE.MeshStandardMaterial;
  gravel: THREE.MeshStandardMaterial;
  lawn: THREE.MeshStandardMaterial;
  /** What the open country is made of: turf, and rock where it is steep. */
  land: THREE.MeshStandardMaterial;
  rail: THREE.MeshStandardMaterial;
}

export interface RoadHandle {
  group: THREE.Group;
  materials: RoadMaterials;
  /** Where the ground is dry and where it is lush, for grass to follow. */
  patches: THREE.Texture;
  /** Hide the stretches of land the fog has already swallowed. */
  cull: DistanceCull;
  dispose(): void;
}

/**
 * A vertical strip following the track - used for the guardrail. Unlike
 * `ribbonGeometry`, its two edges differ in height rather than lateral offset.
 */
export function railGeometry(
  track: Track,
  lateral: number | ((s: number) => number),
  yBottom: number,
  yTop: number,
  step = track.step,
  fromS = -START_RUNUP,
  toS = track.length,
): THREE.BufferGeometry {
  const at = (s: number) => (typeof lateral === 'function' ? lateral(s) : lateral);
  const rows = Math.ceil((toS - fromS) / step) + 1;
  const positions = new Float32Array(rows * 2 * 3);
  const uvs = new Float32Array(rows * 2 * 2);
  const indices: number[] = [];
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

  for (let r = 0; r < rows; r++) {
    const s = Math.min(toS, fromS + r * step);
    track.toWorld(s, at(s), p);
    for (let c = 0; c < 2; c++) {
      const i = (r * 2 + c) * 3;
      positions[i] = p.x;
      positions[i + 1] = p.y + (c === 0 ? yBottom : yTop);
      positions[i + 2] = p.z;
      const j = (r * 2 + c) * 2;
      uvs[j] = c;
      uvs[j + 1] = (s + START_RUNUP) / 4; // one texture tile every 4 m of rail
    }
  }
  for (let r = 0; r < rows - 1; r++) {
    const a = r * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Work nothing out where there is no paint.
 *
 * The lines are a picture laid over the whole road, and all but a thirtieth of it
 * is clear. Clear or not it was lit like anything else, with the shadows, the sky
 * and every headlamp, so all the tarmac in sight was paid for twice.
 */
export function onlyWherePainted(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
if (diffuseColor.a < 0.004) {
  gl_FragColor = vec4(0.0);
  return;
}`);
  };
}

export function buildRoad(
  track: Track,
  _preset: SkyPreset,
  textures: GroundTextures,
  ground: Ground,
  soaking: Soaking,
  biomes: readonly BiomeSegment[] = [],
): RoadHandle {
  const group = new THREE.Group();
  group.name = 'road';
  const patches = makePatchTexture(track.seed);
  const disposables: { dispose(): void }[] = [patches];

  const half = track.halfWidth;
  // Anything whose width changes along the road - the carriageways, the
  // median, the shoulders, the rails - needs finer sampling than the 4 m
  // centreline spacing, or the ramp into a split shows up as a jagged wedge.
  const SPLIT_STEP = 1.5;

  // --- asphalt ---------------------------------------------------------
  const roadMat = new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.02 });
  applyPbr(roadMat, textures.asphalt, { normalScale: 0.7, roughness: 0.95 });
  soak(roadMat, soaking, patches);
  // Two carriageways with the median between them. Where the road is
  // undivided the median has zero width, so the two ribbons meet in the
  // middle and it reads as one surface.
  // Each carriageway takes HALF the marking texture, not all of it. Giving
  // both halves u 0..1 puts the double-yellow (at u=0.5) down the middle of
  // each carriageway instead of down the middle of the road.
  //
  // An expressway is paved from the barrier out to the back of the hard
  // shoulder, and its texture carries on across all of that at the same size.
  const inwards = (s: number): number => (track.expresswayAt(s) > 0 ? 0 : track.innerAt(s));
  const innerEdge = (sign: number) => (s: number) => sign * inwards(s);
  const outerEdge = (sign: number) => (s: number) => sign * track.pavedAt(s, sign);
  const across = (sign: number) => (s: number) =>
    0.5 + (sign * Math.max(half, track.pavedAt(s, sign) - inwards(s))) / (half * 2);
  /** The stretches of one side that are this ribbon's to lay. */
  const laid = (sign: number) => between(-START_RUNUP, track.length, elsewhere(track, sign));
  const carriageway = (sign: number): Band[] =>
    sign < 0
      ? [{ lateral: outerEdge(-1), u: across(-1) }, { lateral: innerEdge(-1), u: 0.5 }]
      : [{ lateral: innerEdge(1), u: 0.5 }, { lateral: outerEdge(1), u: across(1) }];

  const strips: THREE.Mesh[] = [];
  /** Put a strip down in lengths, so that only those in sight are drawn. */
  const lay = (whole: THREE.BufferGeometry, material: THREE.Material, long: number, name = ''): THREE.Mesh[] =>
    inLengths(whole, long / LENGTH).map((geometry) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.receiveShadow = true;
      strips.push(mesh);
      group.add(mesh);
      disposables.push(geometry);
      return mesh;
    });

  for (const sign of [-1, 1]) {
    // Ours goes all the way round a roundabout; the other half does not.
    for (const { from, to } of sign < 0 ? laid(-1) : between(-START_RUNUP, track.length, [])) {
      const geo = ribbonGeometry(track, carriageway(sign), half * 2, undefined, SPLIT_STEP, from, to);
      lay(geo, roadMat, to - from, 'asphalt');
    }
  }
  disposables.push(roadMat);

  // --- lane markings ------------------------------------------------------
  // Their own ribbon just above the asphalt: the paint stays sharp while the
  // road texture below tiles at its own real-world scale.
  const markTex = makeMarkingsTexture({ halfWidth: half });
  // To the edge line and no further, where the tarmac goes on past it.
  const lined = (sign: number): Band[] => {
    const inner = { lateral: innerEdge(sign), u: 0.5 };
    const outer = { lateral: (s: number) => sign * track.edgeAt(s, sign), u: sign < 0 ? 0 : 1 };
    return sign < 0 ? [outer, inner] : [inner, outer];
  };
  // Lit, not unlit: road paint is still paint at night. Unlit white lines
  // stay at full brightness after dark and bloom into glowing strips.
  const markMat = new THREE.MeshStandardMaterial({
    map: markTex,
    roughness: 0.75,
    metalness: 0,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  onlyWherePainted(markMat);
  throwBack(markMat, PAINT_BACK);
  // A ring has lines of its own, painted round it rather than along us, and an
  // expressway has more of them than this picture does.
  const fast = expressways(track).map((d) => reach(d, track));
  const rings = track.rings.map((ring) => onRing(track, ring));
  for (const sign of [-1, 1]) {
    for (const { from, to } of between(-START_RUNUP, track.length, [...fast, ...(sign < 0 ? elsewhere(track, -1) : rings)])) {
      const geo = ribbonGeometry(track, lined(sign), half * 2, () => 0.015, SPLIT_STEP, from, to);
      for (const markings of lay(geo, markMat, to - from, 'markings')) {
        markings.renderOrder = 1;
        markings.receiveShadow = false;
      }
    }
  }
  disposables.push(markMat, markTex);

  // --- gravel shoulders -------------------------------------------------
  const dirtMat = new THREE.MeshStandardMaterial({ roughness: 1 });
  applyPbr(dirtMat, textures.gravel, { normalScale: 1.2, roughness: 1 });
  patchGround(dirtMat, patches, PATCH_TINTS.gravel);
  for (const sign of [-1, 1]) {
    // Tucked under the edge of the tarmac. Level with it, the two fought over
    // the last few centimetres wherever the road bends.
    const inner = (s: number) => sign * (track.pavedAt(s, sign) - 0.3);
    const outer = (s: number) => sign * (track.limitAt(s, sign) + 0.6);
    const bands: Band[] = sign < 0
      ? [{ lateral: outer, u: 0 }, { lateral: inner, u: 1 }]
      : [{ lateral: inner, u: 0 }, { lateral: outer, u: 1 }];
    for (const { from, to } of between(-START_RUNUP, track.length, vergeless(track, sign))) {
      const geo = ribbonGeometry(track, bands, 8, () => -0.025, SPLIT_STEP, from, to);
      lay(geo, dirtMat, to - from);
    }
  }
  disposables.push(dirtMat);

  // --- median ---------------------------------------------------------------
  // Grass between the carriageways. It collapses to nothing where the road is
  // undivided, so it costs one ribbon for the whole track either way.
  const medianMat = new THREE.MeshStandardMaterial({ roughness: 1 });
  applyPbr(medianMat, textures.grass, { normalScale: 0.9, roughness: 1 });
  patchGround(medianMat, patches, PATCH_TINTS.grass, null, textures.dry);
  disposables.push(medianMat);
  if (track.divided.length) {
    const { bands, height } = island(track);
    // City stretches get a paved island instead (below). Build the grass one
    // only where it belongs rather than laying concrete over the top of it:
    // overlapping them left the grass kerb face showing as a thin green line
    // down the middle of every high street.
    const paved = biomes
      .filter((b) => b.kind === 'city')
      .map((b) => ({
        from: Math.max(-START_RUNUP, b.from - 20),
        to: Math.min(track.length, b.to + 20),
      }));
    const grassRanges = between(-START_RUNUP, track.length, [...paved, ...fast]);

    for (const range of grassRanges) {
      if (range.to - range.from < 1) continue;
      const geo = ribbonGeometry(track, bands, 6, height, SPLIT_STEP, range.from, range.to);
      lay(geo, medianMat, range.to - range.from, 'median');
    }

    // A grass central reservation is right on a country road and wrong down a
    // high street - it reads as a park someone paved two carriageways through.
    // These stretches are the exact complement of the grass ones above, so the
    // two meet end to end instead of overlapping.
    const cityMedian = biomes.filter((b) => b.kind === 'city');
    if (cityMedian.length) {
      const cityTex = makePavementTexture();
      cityTex.repeat.set(1, 1);
      const cityMat = new THREE.MeshStandardMaterial({
        map: cityTex, roughness: 0.92, metalness: 0.02,
      });
      for (const seg of cityMedian) {
        const from = Math.max(0, seg.from - 20);
        const to = Math.min(track.length, seg.to + 20);
        const cityGeo = ribbonGeometry(track, bands, 6, height, SPLIT_STEP, from, to);
        lay(cityGeo, cityMat, to - from, 'median-city');
      }
      disposables.push(cityMat, cityTex);
    }
  }

  // --- guardrails ----------------------------------------------------------
  // Placed exactly on the out-of-bounds line, so what you see is what you hit.
  const railTex = makeGuardrailTexture();
  const railMat = new THREE.MeshStandardMaterial({
    map: railTex,
    roughness: 0.42,
    metalness: 0.75,
    side: THREE.DoubleSide,
  });
  for (const sign of [-1, 1]) {
    const none = [...vergeless(track, sign), ...streets(biomes)];
    for (const { from, to } of between(-START_RUNUP, track.length, none)) {
      const geo = railGeometry(track, (s) => sign * track.limitAt(s, sign), 0.42, 0.95, SPLIT_STEP, from, to);
      // The posts cast; the rail does not. It has no thickness, so what it throws
      // is a line too fine for the shadow map, which breaks up into specks.
      lay(geo, railMat, to - from, `guardrail-${sign > 0 ? 'right' : 'left'}`);
    }
  }
  disposables.push(railMat, railTex);

  // --- terrain ------------------------------------------------------------
  const grassMat = new THREE.MeshStandardMaterial({ roughness: 1 });
  applyPbr(grassMat, textures.grass, { normalScale: 0.9, roughness: 1 });
  patchGround(grassMat, patches, PATCH_TINTS.grass, textures.rock, textures.dry);
  paveCities(ground.chunks, grassMat, textures.asphalt.map, biomes);
  const land = ground.chunks.map(({ geometry }) => {
    const mesh = new THREE.Mesh(geometry, grassMat);
    mesh.receiveShadow = true;
    mesh.name = 'land';
    group.add(mesh);
    disposables.push(geometry);
    return mesh;
  });
  disposables.push(grassMat);

  return {
    group,
    materials: { asphalt: roadMat, gravel: dirtMat, lawn: medianMat, land: grassMat, rail: railMat },
    patches,
    cull: cullByDistance([...land, ...strips]),
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * The bunds round the flooded fields. The land steps down away from the road in a
 * paddy and along it, and water.ts floods each step; the earth banked up between
 * one and the next is what makes them read as paddies rather than fields.
 */
export function buildPaddies(
  track: Track,
  ground: Ground,
  turf: THREE.Material,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'paddies';
  const geometries = ground.paddies.map((paddy) => bunds(track, paddy));
  for (const geometry of geometries) {
    const mesh = new THREE.Mesh(geometry, turf);
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      for (const g of geometries) g.dispose();
    },
  };
}

/** How far a bund stands over the water it holds back. */
const BUND = { over: 0.18, top: 0.4, foot: 1.7, deep: 0.5 };
/** Metres to one repeat of the turf on them, as on the island down the road. */
const TURF = 6;

/** Every bund of one paddy, as one piece. */
export function bunds(track: Track, paddy: Paddy): THREE.BufferGeometry {
  const { fields } = paddy;
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    // Out with the road's edge where it splits, as the land under them is.
    const out = (lateral: number) => (s: number) => side * (lateral + track.medianAt(s));
    for (let tier = 0; tier < PADDY.tiers; tier++) {
      const near = PADDY.near + tier * PADDY.wide;
      const far = near + PADDY.wide;
      const top = BUND.over - PADDY.water - tier * PADDY.drop;

      // Along the outer edge of the terrace, and down to the bed of the next.
      const bands: Band[] = [far - PADDY.bund, far + PADDY.bund].map((d) => ({ lateral: out(d), u: d / TURF }));
      parts.push(ribbonGeometry(
        track, withKerbFaces(side < 0 ? bands.reverse() : bands, -(BUND.over + PADDY.drop + BUND.deep)), TURF,
        (s) => paddyLevel(paddy, s) - track.sampleAt(s).y + top, ROW, paddy.from, paddy.to,
      ));

      // And across it, wherever one field gives way to the next.
      for (let i = 0; i <= fields.length; i++) {
        const [before, after] = [fields[i - 1] ?? fields[i], fields[i] ?? fields[i - 1]];
        const s = i === 0 ? paddy.from : fields[i - 1].to + (i < fields.length ? ROW / 2 : 0);
        const y = track.sampleAt(s).y;
        const high = Math.max(before.level, after.level) - y + top;
        const low = Math.min(before.level, after.level) - y + top - BUND.over - BUND.deep;
        parts.push(bank(track, s, side * (near + track.medianAt(s)), side * (far + track.medianAt(s)), low, high));
      }
    }
  }
  const merged = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return merged;
}

/** Earth banked up across from one side to the other, with both its slopes. */
function bank(track: Track, s: number, a: number, b: number, low: number, high: number): THREE.BufferGeometry {
  const { heading } = track.sampleAt(s);
  // Forward is (-sin, 0, -cos).
  const along = (ds: number, lateral: number, up: number): THREE.Vector3 => {
    const p = track.toWorld(s, lateral);
    return new THREE.Vector3(p.x - Math.sin(heading) * ds, p.y + up, p.z - Math.cos(heading) * ds);
  };
  const [left, right] = a < b ? [a, b] : [b, a];
  const profile = [[-BUND.foot, low], [-BUND.top, high], [BUND.top, high], [BUND.foot, low]] as const;
  const at: number[] = [];
  const uv: number[] = [];
  for (let k = 0; k < 3; k++) {
    const [[d0, h0], [d1, h1]] = [profile[k]!, profile[k + 1]!];
    for (const [d, h, lateral] of [
      [d0, h0, left], [d0, h0, right], [d1, h1, left], [d1, h1, right],
    ] as const) {
      along(d, lateral, h).toArray(at, at.length);
      uv.push(lateral / TURF, (s + d) / TURF);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex([0, 4, 8].flatMap((i) => [i, i + 1, i + 2, i + 1, i + 3, i + 2]));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Checkered band painted across the road. Split around the median, so on a
 * divided stretch it paints both carriageways and not the island between them.
 */
function checkerStrips(track: Track, s: number, length = 3, squaresAcross = 14): THREE.Mesh[] {
  const tex = makeCheckerTexture({ squares: 2 });
  const rows = Math.max(1, Math.round((length / (track.halfWidth * 2)) * squaresAcross));
  tex.repeat.set(squaresAcross / 2, rows / 2);
  // Lit like the tarmac it is painted on. Unlit renders the white squares at
  // full brightness whatever the time of day, which at dusk is far brighter
  // than anything around it and trips the bloom pass into a glowing slab.
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0 });

  const meshes: THREE.Mesh[] = [];
  for (const sign of [-1, 1]) {
    const inner: Band = { lateral: (x: number) => sign * track.medianAt(x), u: sign < 0 ? 1 : 0 };
    const outer: Band = { lateral: (x: number) => sign * track.edgeAt(x), u: sign < 0 ? 0 : 1 };
    const geo = ribbonGeometry(
      track,
      sign < 0 ? [outer, inner] : [inner, outer],
      length / 2,
      // Float just above the asphalt to beat z-fighting.
      () => 0.012,
      Math.min(1, length / 4),
      s,
      s + length,
    );
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `checker-${s}`;
    mesh.renderOrder = 2;
    meshes.push(mesh);
  }
  return meshes;
}

/**
 * Start line: a wide checkered band right across the road, flanked by
 * checkered markers on both kerbs and the centre line.
 */
export function buildStartLine(track: Track): THREE.Group {
  const group = new THREE.Group();
  group.name = 'startline';
  group.add(...checkerStrips(track, 0, 8));

  const coneTex = makeCheckerTexture({ squares: 4 });
  const coneMat = new THREE.MeshStandardMaterial({ map: coneTex, roughness: 0.7 });
  const coneGeo = new THREE.CylinderGeometry(0.16, 0.38, 1.25, 10);
  const baseGeo = new THREE.CylinderGeometry(0.46, 0.5, 0.14, 12);
  const baseMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e6, roughness: 0.8 });

  for (const lateral of [-track.halfWidth + 0.9, -0.2, track.halfWidth - 0.9]) {
    const at = track.toWorld(0, lateral);
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.position.set(at.x, at.y + 0.7, at.z);
    cone.castShadow = true;
    group.add(cone);

    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(at.x, at.y + 0.07, at.z);
    group.add(base);
  }
  return group;
}

/** The finish: a wide band of checks. What hangs over it is in racebanner.ts. */
export function buildFinishLine(track: Track, s: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'finish';
  group.add(...checkerStrips(track, s, 4));
  return group;
}
