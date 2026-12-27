// Real grass: separate blades, a couple of hundred thousand of them, planted
// only in the stretch of road you can see them on.
//
// One patch of a dozen blades is a single small mesh. Every other patch is that
// mesh again with a place and a turn of its own, so the graphics card is told
// about a few thousand points rather than a million triangles. The stretches
// are a fixed pool: as one falls behind the camera it is planted again up
// ahead, one a frame, into the memory it already has.

import * as THREE from 'three';
import { clamp, makeRng } from '../sim/mathx';
import { blendAt, coastAt, inCity, type BiomeSegment } from '../sim/biomes';
import type { Track } from '../sim/track';
import type { Ground } from './ground';
import { DRYNESS, PATCH_TINTS } from './groundpatches';
import { leafLight } from './foliage';

export const GRASS = {
  bladesPerPatch: 12,
  /** Patches in one cell, at the thickest. */
  perCell: 1500,
  /** How far ahead and behind it is planted, in metres. */
  ahead: 92,
  behind: 16,
  /** How far out from the shoulder. */
  out: 22,
};
/** Nothing grows this near the kerb of a side road or a roundabout. */
const VERGE = 5.4;
/** Length of road one cell covers. A multiple of the land's own rows. */
export const CELL = 12;

/** What the two ground photographs average out to, so the grass can match them. */
const TURF_COLOUR = new THREE.Color().setRGB(151 / 255, 132 / 255, 89 / 255, THREE.SRGBColorSpace);
const DRY_COLOUR = new THREE.Color().setRGB(172 / 255, 148 / 255, 122 / 255, THREE.SRGBColorSpace);

/** Thick by the road, thin further out: where in the strip a patch falls, 0..1. */
const spread = (t: number): number => t * t * (0.55 + 0.45 * t);

/**
 * A dozen blades on about half a square metre. Each is a strip that narrows to
 * a point and bends over, three triangles in all.
 */
export function bladePatch(seed: number): THREE.BufferGeometry {
  const rng = makeRng(seed);
  const position: number[] = [];
  const normal: number[] = [];
  /** Height up the blade 0..1, and a random number for the whole blade. */
  const blade: number[] = [];
  const index: number[] = [];
  const n = new THREE.Vector3();
  for (let b = 0; b < GRASS.bladesPerPatch; b++) {
    const r = Math.sqrt(rng()) * 0.42;
    const a = rng() * Math.PI * 2;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const turn = rng() * Math.PI * 2;
    const tall = rng.range(0.24, 0.62);
    const wide = rng.range(0.011, 0.02);
    const bend = rng.range(0.08, 0.5) * tall;
    const own = rng();
    const [cx, cz] = [Math.cos(turn), Math.sin(turn)];
    const base = position.length / 3;
    for (const [up, half] of [[0, 1], [0.55, 0.8], [1, 0]] as const) {
      const over = bend * up * up;
      for (const side of half ? [-1, 1] : [0]) {
        position.push(x + cx * side * half * wide - cz * over, tall * up, z + cz * side * half * wide + cx * over);
        // Leaning toward straight up, so a meadow is lit as ground is, and
        // rounded across the blade so each one still catches an edge.
        n.set(cx * side * 0.35 - cz * 0.25, 1, cz * side * 0.35 + cx * 0.25).normalize();
        normal.push(n.x, n.y, n.z);
        blade.push(up, own);
      }
    }
    index.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 2));
  geo.setIndex(index);
  return geo;
}

function grassMaterial(patches: THREE.Texture, uniforms: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide, roughness: 0.9, metalness: 0, vertexColors: true,
  });
  const tint = PATCH_TINTS.grass;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      patchMap: { value: patches },
      patchLow: { value: new THREE.Vector3(...tint.low) },
      patchHigh: { value: new THREE.Vector3(...tint.high) },
      lush: { value: TURF_COLOUR },
      withered: { value: DRY_COLOUR },
    });
    // Blades are placed here rather than by a matrix each: a root, a turn, a
    // size and a place in the queue to be dropped with distance.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 blade;
attribute vec3 rootAt;
attribute vec4 look;
uniform float grassTime;
uniform float grassReach;
uniform sampler2D patchMap;
uniform vec3 patchLow;
uniform vec3 patchHigh;
uniform vec3 lush;
uniform vec3 withered;`)
      .replace('#include <color_vertex>', `
float patchAt = texture2D(patchMap, rootAt.xz / 331.0).r * 0.6 + texture2D(patchMap, rootAt.zx / 59.0).r * 0.4;
float straw = smoothstep(0.88, 1.0, fract(blade.y * 7.0 + look.w * 3.0));
float dryness = ${DRYNESS};
straw = max(straw, step(blade.y, dryness * 0.55));
vColor = mix(lush, withered, dryness) * mix(patchLow, patchHigh, patchAt)
  * mix(vec3(0.86, 1.12, 0.8), vec3(1.7, 1.2, 1.2), straw) * mix(0.32, 1.2, blade.x) * (0.75 + 0.5 * blade.y);`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
objectNormal.xz = mat2(look.x, look.y, -look.y, look.x) * objectNormal.xz;`)
      .replace('#include <begin_vertex>', `
float away = distance(rootAt.xz, cameraPosition.xz) / grassReach;
// Thinned by dropping patches in turn, and the ones that stay are widened to
// make up for it, so a distant bank keeps its colour with a fraction of the blades.
float room = 1.0 - smoothstep(0.12, 1.0, away) * 0.9;
float grown = smoothstep(0.0, 0.08, room - look.w) * (1.0 - smoothstep(0.8, 1.0, away));
vec3 transformed = position;
transformed.xz *= 1.0 + away * 1.6;
transformed.xz = mat2(look.x, look.y, -look.y, look.x) * transformed.xz;
transformed *= look.z * grown;
// Gusts that travel across the field, and a shiver of each blade's own.
float gust = sin(rootAt.x * 0.11 + grassTime * 1.7) * sin(rootAt.z * 0.09 - grassTime * 1.2);
float shiver = sin(grassTime * 5.0 + blade.y * 40.0 + rootAt.x);
transformed.xz += vec2(0.8, 0.6) * (0.13 * gust + 0.03 * shiver + 0.06) * blade.x * blade.x * grown;
transformed += rootAt;`);
    leafLight(shader, '0.55');
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
material.specularColor *= 0.35;
material.specularF90 *= 0.35;`);
  };
  return material;
}

export interface GrassCell {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  /** -1 and 1 are the verges, 0 the island of a split road. */
  side: -1 | 0 | 1;
  /** Where along the road it starts. */
  s: number;
  /** Patches planted here, and how many of them are being drawn. */
  total: number;
  drawn: number;
}

const COLS = 11;
const ROWS = CELL / 3 + 1;

export class GrassField {
  readonly group = new THREE.Group();
  readonly cells: GrassCell[] = [];
  /** How many cells have been planted since the start. */
  planted = 0;

  private readonly uniforms = { grassTime: { value: 0 }, grassReach: { value: GRASS.ahead } };
  private readonly material: THREE.MeshStandardMaterial;
  private readonly patch = bladePatch(0x9a55);
  private readonly slots: number;
  /** The ground under the cell being planted: corners of a small grid. */
  private readonly grid = new Float32Array(ROWS * COLS * 3);
  private readonly bare = new Uint8Array(ROWS * COLS);
  private share = 1;
  /** Where not to grow it, in the world: paths, and the floors of houses. */
  keepOff: ((x: number, z: number) => boolean) | null = null;

  constructor(
    private readonly track: Track,
    private readonly ground: Ground,
    private readonly biomes: readonly BiomeSegment[],
    patches: THREE.Texture,
  ) {
    this.group.name = 'grass';
    this.material = grassMaterial(patches, this.uniforms);
    this.slots = Math.ceil((GRASS.ahead + GRASS.behind) / CELL) + 1;
    for (let i = 0; i < this.slots; i++) for (const side of [-1, 0, 1] as const) this.cells.push(this.cell(side));
  }

  private cell(side: -1 | 0 | 1): GrassCell {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = this.patch.index;
    for (const name of ['position', 'normal', 'blade']) geometry.setAttribute(name, this.patch.getAttribute(name));
    for (const [name, size] of [['rootAt', 3], ['look', 4]] as const) {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(GRASS.perCell * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    geometry.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    mesh.visible = false;
    this.group.add(mesh);
    return { mesh, side, s: -Infinity, total: 0, drawn: 0 };
  }

  /** How much of it to draw, 0..1, for machines that cannot manage all of it. */
  setShare(share: number): void {
    this.share = share;
  }

  /** Call every frame with where the camera's rider is along the road. */
  update(s: number, time: number): void {
    this.uniforms.grassTime.value = time;
    const first = Math.floor((s - GRASS.behind) / CELL);

    // Whichever stretch in reach is not planted yet and is nearest, one a frame.
    let next: GrassCell | null = null;
    let nextRow = Infinity;
    this.cells.forEach((cell, i) => {
      // Each slot always serves the same row of every `slots`, so which cell
      // belongs where never has to be searched for.
      const slot = Math.floor(i / 3);
      const row = first + ((((slot - first) % this.slots) + this.slots) % this.slots);
      const wanted = row * CELL;
      if (cell.s !== wanted) {
        cell.mesh.visible = false;
        if (row < nextRow || !next) {
          next = cell;
          nextRow = row;
        }
        return;
      }
      const gap = Math.max(0, wanted - s, s - wanted - CELL);
      const near = clamp((gap / GRASS.ahead - 0.12) / 0.88, 0, 1);
      // The same curve the shader thins by, so nothing is dropped that shows.
      const room = 1 - near * near * (3 - 2 * near) * 0.9;
      cell.drawn = Math.ceil(cell.total * Math.min(1, room * this.share));
      cell.mesh.geometry.instanceCount = cell.drawn;
      cell.mesh.visible = cell.drawn > 0;
    });
    if (next) this.plant(next, nextRow * CELL);
  }

  /** Plant everything in reach at once: before a race, not during one. */
  fill(s: number): void {
    let before;
    do {
      before = this.planted;
      this.update(s, 0);
    } while (this.planted !== before);
  }

  /** The strip of ground a cell covers at `s`, as distances from the centreline. */
  private strip(side: number, s: number): [number, number] {
    if (side === 0) {
      // Concrete, not grass.
      if (this.track.expresswayAt(s) > 0) return [0, 0];
      const half = this.track.medianAt(s) - 0.35;
      return half > 0.8 ? [-half, half] : [0, 0];
    }
    const edge = this.track.limitAt(s, side) + 0.65;
    // A paddy starts a few steps from the road, and grass does not grow in it.
    const reach = GRASS.out * (1 - blendAt(this.biomes, s, 'paddy') * 0.88);
    const sea = coastAt(this.biomes, s);
    const out = edge + (sea.side === side ? reach * (1 - sea.blend * 0.75) : reach);
    // Inside a corner there is only so much ground before it is the other side.
    return [edge, Math.max(edge, Math.min(out, this.track.ownGround(s, side) - 0.3))];
  }

  private plant(cell: GrassCell, s: number): void {
    this.planted++;
    cell.s = s;
    cell.total = 0;
    cell.drawn = 0;
    const { track, grid, bare } = this;
    const side = cell.side;
    if (s > track.length || inCity(this.biomes, s) || inCity(this.biomes, s + CELL)) return;
    const [a, b] = this.strip(side, s + CELL / 2);
    if (b - a < 1) return;

    // Work the ground out at a few points and read everything else off those.
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
    for (let r = 0; r < ROWS; r++) {
      const at = s + r * 3;
      const [from, to] = this.strip(side, at);
      for (let c = 0; c < COLS; c++) {
        const lateral = (from + (to - from) * (c / (COLS - 1))) * (side || 1);
        track.toWorld(at, lateral, p);
        const i = r * COLS + c;
        grid[i * 3] = p.x;
        grid[i * 3 + 1] = p.y + (side === 0 ? 0.06 : this.ground.heightAt(at, lateral));
        grid[i * 3 + 2] = p.z;
        bare[i] = side !== 0 && (this.ground.normalAt(at, lateral).y < 0.84
          || grid[i * 3 + 1] < this.ground.waterAt(at, lateral) + 0.25
          || track.clearance(at, lateral) < VERGE) ? 1 : 0;
      }
    }

    const rng = makeRng((track.seed ^ Math.imul(s + 5000, 0x9e3779b1) ^ side) >>> 0);
    const roots = cell.mesh.geometry.getAttribute('rootAt') as THREE.InstancedBufferAttribute;
    const looks = cell.mesh.geometry.getAttribute('look') as THREE.InstancedBufferAttribute;
    // The island is a narrow strip and needs fewer to be as thick.
    const wanted = side === 0
      ? Math.min(GRASS.perCell, Math.floor((b - a) * CELL * 9))
      // And on the inside of a corner the same length of road has less ground
      // beside it.
      : Math.floor(GRASS.perCell * clamp((b - a) / GRASS.out + 0.25, 0, 1)
        * clamp(track.stretch(s + CELL / 2, side * (a + b) / 2), 0.15, 1));
    // Somebody keeps a village's gardens.
    const mown = 1 - blendAt(this.biomes, s, 'village', 20) * 0.62;
    let n = 0;
    for (let k = 0; k < wanted; k++) {
      const u = rng() * (ROWS - 1);
      const t = side === 0 ? rng() : spread(rng());
      const v = t * (COLS - 1);
      const turn = rng() * Math.PI * 2;
      const size = rng.range(0.75, 1.35);
      const r = Math.min(ROWS - 2, Math.floor(u));
      const c = Math.min(COLS - 2, Math.floor(v));
      const i = r * COLS + c;
      if (bare[i] || bare[i + 1] || bare[i + COLS] || bare[i + COLS + 1]) continue;
      const fu = u - r;
      const fv = v - c;
      for (let axis = 0; axis < 3; axis++) {
        const near = grid[i * 3 + axis] + (grid[(i + 1) * 3 + axis] - grid[i * 3 + axis]) * fv;
        const far = grid[(i + COLS) * 3 + axis]
          + (grid[(i + COLS + 1) * 3 + axis] - grid[(i + COLS) * 3 + axis]) * fv;
        roots.array[n * 3 + axis] = near + (far - near) * fu;
      }
      if (this.keepOff?.(roots.array[n * 3]!, roots.array[n * 3 + 2]!)) continue;
      looks.array[n * 4] = Math.cos(turn);
      looks.array[n * 4 + 1] = Math.sin(turn);
      // Shorter on the island and by the kerb, where somebody mows it.
      looks.array[n * 4 + 2] = size * mown * (side === 0 ? 0.6 : 0.8 + Math.min(1, t * 6) * 0.45);
      n++;
    }
    for (let i = 0; i < n; i++) looks.array[i * 4 + 3] = i / n;
    cell.total = n;
    roots.needsUpdate = true;
    looks.needsUpdate = true;

    const sphere = cell.mesh.geometry.boundingSphere!;
    const mid = (Math.floor(ROWS / 2) * COLS + Math.floor(COLS / 2)) * 3;
    sphere.center.set(grid[mid], grid[mid + 1], grid[mid + 2]);
    sphere.radius = CELL + GRASS.out;
  }

  dispose(): void {
    for (const c of this.cells) c.mesh.geometry.dispose();
    this.patch.dispose();
    this.material.dispose();
  }
}
