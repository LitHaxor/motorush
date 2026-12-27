// Turns the kit's low-poly boulders into weathered stone: rounded off, knocked
// about, and dressed in the same photograph as the cliffs.

import * as THREE from 'three';
import { clamp } from '../sim/mathx';
import { makeNoise } from '../sim/noise';
import { applyPbr, type PbrSet } from './assets';
import type { LoadedModel } from './models';

/** Copies of the photograph over a boulder's own height. */
const TILES_PER_HEIGHT = 0.4;
/** Split until there are at least this many facets. Round at a glance, cheap by the hundred. */
const FACETS = 300;
/** Shorter than this against its length and it is a paving slab. Stand it up. */
const SQUAT = 0.55;
/** Depth of the dents, as a share of the boulder's height. */
const DENT = 0.13;
/**
 * Paler than the cliff it came off. The road runs toward the sun, so a rider
 * mostly sees a boulder's shaded side, and at the photograph's own brightness
 * that is a lump of coal on the grass.
 */
const STONE = new THREE.Color(1.8, 1.8, 1.8);
/**
 * What grows on top of it. Past 1 in green because it multiplies the
 * photograph, and grey stone times anything less comes out as shadow.
 */
const MOSS = new THREE.Color(0.85, 1.25, 0.4);

const dents = makeNoise(0xb01d);

type Facet = [number, number, number];

/** Every part as one surface, with points that touch made into one point. */
function weld(model: LoadedModel): { points: THREE.Vector3[]; facets: Facet[] } {
  const points: THREE.Vector3[] = [];
  const facets = new Map<string, Facet>();
  const known = new Map<string, number>();
  const grain = model.size.y * 1e-4;
  for (const { geometry, matrix } of model.parts) {
    const at = geometry.getAttribute('position');
    const index = geometry.index;
    const corner = (i: number): number => {
      const p = new THREE.Vector3().fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(matrix);
      const key = p.toArray().map((v) => Math.round(v / grain)).join();
      let id = known.get(key);
      if (id === undefined) known.set(key, id = points.push(p) - 1);
      return id;
    };
    const count = index ? index.count : at.count;
    for (let i = 0; i < count; i += 3) {
      const f: Facet = [corner(i), corner(i + 1), corner(i + 2)];
      if (new Set(f).size === 3) facets.set([...f].sort((a, b) => a - b).join(), f);
    }
  }
  return { points, facets: [...facets.values()] };
}

/** Cut each facet into four, then ease every point toward its neighbours. */
function soften(points: THREE.Vector3[], facets: Facet[]): Facet[] {
  const halves = new Map<string, number>();
  const half = (a: number, b: number): number => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let id = halves.get(key);
    if (id === undefined) {
      halves.set(key, id = points.push(points[a].clone().lerp(points[b], 0.5)) - 1);
    }
    return id;
  };
  const cut = facets.flatMap(([a, b, c]): Facet[] => {
    const ab = half(a, b);
    const bc = half(b, c);
    const ca = half(c, a);
    return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
  });

  const around = points.map(() => new Set<number>());
  for (const [a, b, c] of cut) {
    around[a].add(b).add(c);
    around[b].add(a).add(c);
    around[c].add(a).add(b);
  }
  const eased = points.map((p, i) => {
    const mean = new THREE.Vector3();
    for (const n of around[i]) mean.add(points[n]);
    return mean.divideScalar(around[i].size).lerp(p, 0.45);
  });
  eased.forEach((p, i) => points[i].copy(p));
  return cut;
}

/** Noise over a surface: read from three sides and blended, so it has no seam. */
function dentAt(p: THREE.Vector3, facing: THREE.Vector3, scale: number): number {
  const x = facing.x * facing.x;
  const y = facing.y * facing.y;
  const z = facing.z * facing.z;
  return x * dents.at(p.y * scale, p.z * scale + 20)
    + y * dents.at(p.x * scale + 40, p.z * scale)
    + z * dents.at(p.x * scale, p.y * scale + 60);
}

function surface(points: THREE.Vector3[], facets: Facet[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => p.toArray()), 3));
  geo.setIndex(facets.flat());
  geo.computeVertexNormals();
  return geo;
}

/**
 * Lay a texture on each facet from whichever of three directions it faces most
 * squarely. The kit's own coordinates point at flat colours, so they are no use
 * for a picture.
 */
function projectFacets(geo: THREE.BufferGeometry, scale: number): void {
  const at = geo.getAttribute('position');
  const uv = new Float32Array(at.count * 2);
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  const facing = new THREE.Vector3();
  const facet = new THREE.Triangle(corners[0], corners[1], corners[2]);
  for (let i = 0; i < at.count; i += 3) {
    corners.forEach((v, k) => v.fromBufferAttribute(at, i + k));
    facet.getNormal(facing);
    const x = Math.abs(facing.x);
    const y = Math.abs(facing.y);
    const z = Math.abs(facing.z);
    corners.forEach((v, k) => {
      const [across, up] = y >= x && y >= z ? [v.x, v.z] : x >= z ? [v.z, v.y] : [v.x, v.y];
      uv[(i + k) * 2] = across * scale;
      uv[(i + k) * 2 + 1] = up * scale;
    });
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/**
 * A copy of the model in stone. The geometry and material are new, and the
 * caller's to dispose of; the textures belong to whoever loaded them.
 */
export function stoneBoulder(model: LoadedModel, rock: PbrSet): LoadedModel {
  const height = Math.max(model.size.y, Math.max(model.size.x, model.size.z) * SQUAT);
  const size = new THREE.Vector3(model.size.x, height, model.size.z);
  const welded = weld(model);
  const { points } = welded;
  let { facets } = welded;
  for (const p of points) p.y *= height / model.size.y;
  const wanted = new THREE.Box3().setFromPoints(points);
  while (facets.length < FACETS) facets = soften(points, facets);

  const round = surface(points, facets);
  const facing = round.getAttribute('normal');
  const out = new THREE.Vector3();
  points.forEach((p, i) => {
    out.fromBufferAttribute(facing, i);
    const depth = dentAt(p, out, 2.1 / height) + dentAt(p, out, 5 / height) * 0.4;
    p.addScaledVector(out, depth * DENT * height);
  });
  round.dispose();

  // All that easing and denting has changed its size. Put it back, because its
  // size is what it is planted by.
  const now = new THREE.Box3().setFromPoints(points);
  const was = wanted.getSize(new THREE.Vector3());
  const is = now.getSize(new THREE.Vector3());
  for (const p of points) p.sub(now.min).multiply(was).divide(is).add(wanted.min);

  const shaped = surface(points, facets);
  const geometry = shaped.toNonIndexed();
  shaped.dispose();
  projectFacets(geometry, TILES_PER_HEIGHT / height);

  const at = geometry.getAttribute('position');
  const up = geometry.getAttribute('normal');
  const colours = new Float32Array(at.count * 3);
  const tint = new THREE.Color();
  for (let i = 0; i < at.count; i++) {
    const ragged = dents.at((at.getX(i) / height) * 4, (at.getZ(i) / height) * 4) * 0.2;
    const moss = clamp((up.getY(i) + ragged - 0.55) / 0.3, 0, 1);
    tint.copy(STONE).lerp(MOSS, up.getY(i) < 0.3 ? 0 : moss).toArray(colours, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));

  const material = applyPbr(new THREE.MeshStandardMaterial({ vertexColors: true }), rock);
  return { ...model, size, parts: [{ geometry, material, matrix: new THREE.Matrix4() }] };
}
