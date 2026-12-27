// Shapes for things built on the ground: flat pieces between two lines, and
// sections drawn out along one - a kerb, a barrier, a parapet.
//
// Lines are points on the map, in order. "Right" of a line is the right hand of
// somebody walking along it.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface Spot {
  x: number;
  y: number;
  z: number;
}

/** Which way a line is going at each of its points, as unit vectors. */
function directions(line: readonly Spot[], closed: boolean): { x: number; z: number }[] {
  const n = line.length;
  return line.map((_, i) => {
    const a = line[closed ? (i - 1 + n) % n : Math.max(0, i - 1)]!;
    const b = line[closed ? (i + 1) % n : Math.min(n - 1, i + 1)]!;
    const long = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { x: (b.x - a.x) / long, z: (b.z - a.z) / long };
  });
}

/** The same line moved over to the right, by one distance or one for each point. */
export function moved(
  line: readonly Spot[], right: number | readonly number[], closed = false, up = 0,
): Spot[] {
  const ways = directions(line, closed);
  return line.map((p, i) => {
    const by = typeof right === 'number' ? right : right[i]!;
    return { x: p.x - ways[i]!.z * by, y: p.y + up, z: p.z + ways[i]!.x * by };
  });
}

function geometry(position: number[], uv: number[], index: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** How a flat piece is papered: metres to one unit of texture, each way on the map. */
export type Tile = number | readonly [number, number];

/** The flat piece between two lines with the same number of points. Faces up. */
export function between(a: readonly Spot[], b: readonly Spot[], tile: Tile): THREE.BufferGeometry {
  const [tx, tz] = typeof tile === 'number' ? [tile, tile] : tile;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < a.length; i++) {
    for (const p of [a[i]!, b[i]!]) {
      position.push(p.x, p.y, p.z);
      uv.push(p.x / tx, p.z / tz);
    }
    if (i === 0) continue;
    const k = (i - 1) * 2;
    for (const [p, q, r] of [[k, k + 1, k + 2], [k + 1, k + 3, k + 2]] as const) {
      const [px, pz, qx, qz, rx, rz] = [p, q, r].flatMap((v) => [position[v * 3]!, position[v * 3 + 2]!]) as [number, number, number, number, number, number];
      const up = (qz - pz) * (rx - px) - (qx - px) * (rz - pz);
      if (up > 0) index.push(p, q, r);
      else if (up < 0) index.push(p, r, q);
    }
  }
  return geometry(position, uv, index);
}

/** A flat piece with this outline, filled in from a point inside it. */
export function filled(outline: readonly Spot[], tile: Tile, middle?: Spot): THREE.BufferGeometry {
  const n = outline.length;
  const mid = middle ?? {
    x: outline.reduce((s, p) => s + p.x, 0) / n,
    y: outline.reduce((s, p) => s + p.y, 0) / n,
    z: outline.reduce((s, p) => s + p.z, 0) / n,
  };
  return between([...outline, outline[0]!], Array.from({ length: n + 1 }, () => mid), tile);
}

/**
 * Draw a section out along a line. Each point of the section is how far to the
 * right of the line and how far up; walked in order, the outside is on the left.
 */
export function drawn(
  line: readonly Spot[], section: readonly (readonly [number, number])[], tile: number, closed = false,
): THREE.BufferGeometry {
  const ways = directions(line, closed);
  const rows = closed ? line.length + 1 : line.length;
  const position: number[] = [];
  const normal: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let round = 0;
  for (let c = 0; c + 1 < section.length; c++) {
    const [r0, u0] = section[c]!;
    const [r1, u1] = section[c + 1]!;
    const wide = Math.hypot(r1 - r0, u1 - u0);
    if (wide === 0) continue;
    // Left of the way the section is walked, in its own plane.
    const nr = -(u1 - u0) / wide;
    const nu = (r1 - r0) / wide;
    const first = position.length / 3;
    let along = 0;
    for (let r = 0; r < rows; r++) {
      const p = line[r % line.length]!;
      const w = ways[r % line.length]!;
      if (r > 0) {
        const q = line[(r - 1) % line.length]!;
        along += Math.hypot(p.x - q.x, p.z - q.z);
      }
      for (const [right, up, across] of [[r0, u0, round], [r1, u1, round + wide]] as const) {
        position.push(p.x - w.z * right, p.y + up, p.z + w.x * right);
        normal.push(-w.z * nr, nu, w.x * nr);
        uv.push(along / tile, across / tile);
      }
      if (r === 0) continue;
      const k = first + (r - 1) * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    round += wide;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

/** A kerb standing on the right of a line, its face toward the road. */
export const KERB = 0.14;
export const kerbSection = (height = KERB, width = 0.24, sunk = 0.35): [number, number][] =>
  [[0, -sunk], [0, height - 0.025], [0.025, height], [width, height], [width, -sunk]];

/** Cut a line into dashes: `on` metres painted, `off` not. */
export function dashes(line: readonly Spot[], on: number, off: number): Spot[][] {
  const out: Spot[][] = [];
  let run: Spot[] = [];
  let left = on;
  let painting = true;
  for (let i = 0; i + 1 < line.length; i++) {
    let a = line[i]!;
    const b = line[i + 1]!;
    for (;;) {
      const gap = Math.hypot(b.x - a.x, b.z - a.z);
      if (painting && !run.length) run.push(a);
      if (gap <= left) {
        left -= gap;
        if (painting) run.push(b);
        break;
      }
      const t = left / gap;
      a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
      if (painting) {
        run.push(a);
        out.push(run);
        run = [];
      }
      painting = !painting;
      left = painting ? on : off;
    }
  }
  if (run.length > 1) out.push(run);
  return out;
}

/** A painted line of this width along the middle of `line`. */
export const painted = (line: readonly Spot[], width: number, closed = false): THREE.BufferGeometry => {
  const a = moved(line, -width / 2, closed);
  const b = moved(line, width / 2, closed);
  if (closed) {
    a.push(a[0]!);
    b.push(b[0]!);
  }
  return between(a, b, 1);
};

/** What a piece may carry. Those of one material have to carry the same. */
const KEPT = ['position', 'normal', 'uv', 'color'];

/** Collects pieces by what they are made of, and makes one mesh of each. */
export class Works {
  private readonly parts = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();

  add(material: THREE.Material, geo: THREE.BufferGeometry, cast = false): void {
    let entry = this.parts.get(material);
    if (!entry) this.parts.set(material, entry = { geos: [], cast: false });
    entry.geos.push(geo);
    entry.cast ||= cast;
  }

  /** The caller disposes of the geometry; the materials belong to whoever made them. */
  build(disposables: { dispose(): void }[]): THREE.Mesh[] {
    return [...this.parts].map(([material, { geos, cast }]) => {
      // Only what they all have can be merged.
      const plain = geos.map((g) => {
        const flat = g.index ? g : g.clone();
        for (const name of Object.keys(flat.attributes)) {
          if (!KEPT.includes(name)) flat.deleteAttribute(name);
        }
        if (!flat.index) flat.setIndex([...Array(flat.getAttribute('position').count).keys()]);
        return flat;
      });
      const geo = mergeGeometries(plain)!;
      for (const g of [...geos, ...plain]) g.dispose();
      geo.computeBoundingSphere();
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, material);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      return mesh;
    });
  }
}
