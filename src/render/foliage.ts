// Photographic trees and turf, out of a handful of cut-outs.
//
// Whole-tree cut-outs are not something the CC0 libraries carry, but leaf sheets
// are. So: load photographed leaves, arrange a couple of dozen of them into a
// clump, and cut the clump out as one card. Seventy such cards fill a crown that
// used to take four hundred single leaves, and a few grass clumps stamped out by
// the thousand cover the whole verge.
//
// Source: ambientCG leaf sets, CC0.

import * as THREE from 'three';
import { clamp } from '../sim/mathx';
import { makeNoise } from '../sim/noise';
import type { Rng } from '../sim/types';
import { download, HASTY, openImage } from './download';
import { matte } from './matte';

export interface FoliageAtlas {
  conifer: HTMLCanvasElement | null;
  broadleaf: HTMLCanvasElement | null;
  oak: HTMLCanvasElement | null;
  maple: HTMLCanvasElement | null;
  blade: HTMLCanvasElement | null;
}

const loadImage = async (url: string): Promise<HTMLImageElement> => openImage(await download(url, HASTY));

/**
 * Combine a colour map and a separate greyscale opacity map into one RGBA
 * canvas. The opacity file is opaque greyscale, so its red channel has to be
 * copied into the colour image's alpha channel by hand.
 */
async function loadCutout(colorUrl: string, alphaUrl: string): Promise<HTMLCanvasElement> {
  const [colour, alpha] = await Promise.all([loadImage(colorUrl), loadImage(alphaUrl)]);
  const w = colour.width;
  const h = colour.height;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D context unavailable');
  ctx.drawImage(colour, 0, 0);
  const colourData = ctx.getImageData(0, 0, w, h);

  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const tctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!tctx) throw new Error('2D context unavailable');
  tctx.drawImage(alpha, 0, 0, w, h);
  const alphaData = tctx.getImageData(0, 0, w, h);

  for (let i = 0; i < colourData.data.length; i += 4) {
    colourData.data[i + 3] = alphaData.data[i];
  }
  ctx.putImageData(colourData, 0, 0);
  return out;
}

async function grab(name: string): Promise<HTMLCanvasElement | null> {
  try {
    return await loadCutout(`/textures/${name}_color.png`, `/textures/${name}_alpha.png`);
  } catch (err) {
    console.warn(`[motorush] no ${name} to make foliage of`, err);
    return null;
  }
}

/** What the verges are made of. */
export async function loadTurfLeaves(): Promise<Pick<FoliageAtlas, 'broadleaf' | 'blade'>> {
  const [broadleaf, blade] = await Promise.all([grab('broadleaf'), grab('grassblade')]);
  return { broadleaf, blade };
}

/** And what trees are, which is only wanted when there are no photographed ones. */
export async function loadTreeLeaves(): Promise<Pick<FoliageAtlas, 'conifer' | 'oak' | 'maple'>> {
  const [conifer, oak, maple] = await Promise.all([grab('conifer'), grab('oakleaf'), grab('maple')]);
  return { conifer, oak, maple };
}

/** Part of a sheet, in 0..1 from its top left corner. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The cells of a sheet laid out as a grid of specimens. */
export const leafCells = (cols: number, rows: number, inset = 0.01): Crop[] =>
  Array.from({ length: cols * rows }, (_, i) => ({
    x: (i % cols) / cols + inset,
    y: Math.floor(i / cols) / rows + inset,
    w: 1 / cols - inset * 2,
    h: 1 / rows - inset * 2,
  }));

/** Conifer branches, each with its stem at the right-hand end. */
export const CONIFER_SPRAYS: Crop[] = [
  { x: 0.23, y: 0.03, w: 0.73, h: 0.24 },
  { x: 0.01, y: 0.26, w: 0.98, h: 0.35 },
  { x: 0.0, y: 0.62, w: 0.99, h: 0.35 },
];
const MAPLE_LEAVES = leafCells(3, 3);
const OAK_LEAVES = leafCells(3, 2);
/** The sprig of three at the left, then two single leaves. */
const BROAD_LEAVES: Crop[] = [
  { x: 0.0, y: 0.0, w: 0.42, h: 1 },
  { x: 0.44, y: 0.02, w: 0.25, h: 0.86 },
  { x: 0.74, y: 0.02, w: 0.25, h: 0.86 },
];
const BLADES = leafCells(9, 1, 0.004);

/** Every sheet we compose holds four clumps, two by two. */
const CLUMPS = leafCells(2, 2, 0.004);
const SHEET = 512;
/** Below this much opacity a pixel is a hole. */
const CUT = 0.4;

// ------------------------------------------------------------------ sheets

/**
 * Thicken a shrunken cut-out until `want` of it is solid again.
 *
 * Averaging a sparse picture down blurs its edges below the cutting point, so
 * a tree that is full of leaves up close is bare twigs at a hundred metres and
 * gone at two.
 */
export function coverageAlpha(px: Uint8ClampedArray, want: number, cut: number): void {
  const alphas: number[] = [];
  for (let i = 3; i < px.length; i += 4) alphas.push(px[i]!);
  alphas.sort((a, b) => b - a);
  const edge = alphas[clamp(Math.round(want * alphas.length), 0, alphas.length - 1)]!;
  if (edge <= 0) return;
  // Just past the cut, or rounding leaves the pixels it is aimed at behind.
  const gain = (cut * 255 + 1) / edge;
  for (let i = 3; i < px.length; i += 4) px[i] = px[i]! * gain;
}

/** Half the size, with see-through pixels kept out of the colour. */
function halve(px: Uint8ClampedArray, size: number): Uint8ClampedArray<ArrayBuffer> {
  const half = size / 2;
  const out = new Uint8ClampedArray(half * half * 4);
  for (let y = 0; y < half; y++) {
    for (let x = 0; x < half; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const i = ((y * 2 + dy) * size + x * 2 + dx) * 4;
        // A whisker of weight even where it is clear, so there is a colour to
        // blend toward and no dark rim round the leaf.
        const w = px[i + 3]! + 0.5;
        r += px[i]! * w;
        g += px[i + 1]! * w;
        b += px[i + 2]! * w;
        a += w;
      }
      const o = (y * half + x) * 4;
      out[o] = r / a;
      out[o + 1] = g / a;
      out[o + 2] = b / a;
      out[o + 3] = a / 4;
    }
  }
  return out;
}

const solid = (px: Uint8ClampedArray, cut: number): number => {
  let n = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]! > cut * 255) n++;
  return n / (px.length / 4);
};

/** Turn a drawn sheet into a texture whose distant copies stay as leafy. */
function cutoutTexture(canvas: HTMLCanvasElement): THREE.DataTexture {
  const size = canvas.width;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, size, size);

  // Clear pixels come back black. Give them the average leaf's colour.
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n++;
  }
  // Rows run bottom to top in a texture and top to bottom in a canvas.
  let px = new Uint8ClampedArray(data.length);
  for (let y = 0; y < size; y++) {
    px.set(data.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
  }
  for (let i = 0; n && i < px.length; i += 4) {
    if (px[i + 3]! >= 8) continue;
    px[i] = r / n; px[i + 1] = g / n; px[i + 2] = b / n;
  }

  const want = solid(px, CUT);
  const mipmaps = [{ data: px, width: size, height: size }];
  for (let s = size; s > 1; s /= 2) {
    px = halve(px, s);
    coverageAlpha(px, want, CUT);
    mipmaps.push({ data: px, width: s / 2, height: s / 2 });
  }
  const tex = new THREE.DataTexture(mipmaps[0]!.data, size, size);
  tex.mipmaps = mipmaps as unknown as typeof tex.mipmaps;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function sheet(draw: (ctx: CanvasRenderingContext2D, cell: number, size: number) => void): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = SHEET;
  canvas.height = SHEET;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const size = SHEET / 2;
  for (let cell = 0; cell < 4; cell++) {
    ctx.save();
    ctx.translate((cell % 2) * size, Math.floor(cell / 2) * size);
    ctx.beginPath();
    ctx.rect(3, 3, size - 6, size - 6);
    ctx.clip();
    draw(ctx, cell, size);
    ctx.restore();
  }
  return cutoutTexture(canvas);
}

/** Stamp one specimen, standing on (x, y) and leaning over by `turn`. */
function stamp(
  ctx: CanvasRenderingContext2D, from: HTMLCanvasElement, crop: Crop,
  x: number, y: number, tall: number, turn: number, light: number,
): void {
  const w = crop.w * from.width;
  const h = crop.h * from.height;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.filter = `brightness(${light.toFixed(2)})`;
  const wide = (tall * w) / h;
  ctx.drawImage(from, crop.x * from.width, crop.y * from.height, w, h, -wide / 2, -tall, wide, tall);
  ctx.restore();
}

/** Four clumps of leaves: dark ones behind, bright ones in front, a ragged edge. */
const leafSheet = (from: HTMLCanvasElement, leaves: Crop[], rng: Rng, count = 34): THREE.DataTexture =>
  sheet((ctx, _cell, size) => {
    for (let i = 0; i < count; i++) {
      const front = i / count;
      const angle = rng() * Math.PI * 2;
      const out = Math.sqrt(rng()) * size * 0.31;
      stamp(
        ctx, from, rng.pick(leaves),
        size / 2 + Math.cos(angle) * out, size / 2 + Math.sin(angle) * out,
        size * rng.range(0.2, 0.3), angle + Math.PI / 2 + rng.range(-0.7, 0.7),
        0.85 + front * 0.75,
      );
    }
  });

/** What grows on the verge. Each is one clump on the turf sheet. */
export interface TurfSpec {
  /** Cell of the sheet. */
  cell: number;
  width: number;
  height: number;
  /** How much of it there is, against the others. */
  share: number;
}

export const TURF: readonly TurfSpec[] = [
  { cell: 0, width: 1.5, height: 0.7, share: 2 },
  { cell: 1, width: 1.2, height: 1.25, share: 3 },
  { cell: 2, width: 1.1, height: 0.65, share: 1.6 },
  { cell: 3, width: 1.2, height: 0.8, share: 1.8 },
];

function turfSheet(blade: HTMLCanvasElement, leaf: HTMLCanvasElement | null, rng: Rng): THREE.DataTexture {
  const blades = (
    ctx: CanvasRenderingContext2D, size: number, count: number, tall: [number, number], light: number,
  ) => {
    for (let i = 0; i < count; i++) {
      const x = rng.range(-1, 1);
      stamp(
        ctx, blade, rng.pick(BLADES), size * (0.5 + x * 0.3), size,
        size * rng.range(tall[0], tall[1]), x * 0.5 + rng.range(-0.2, 0.2),
        light * (0.65 + (i / count) * 0.55),
      );
    }
  };
  return sheet((ctx, cell, size) => {
    if (cell === 0) blades(ctx, size, 70, [0.45, 0.95], 2.1);
    if (cell === 1) blades(ctx, size, 38, [0.6, 0.98], 2.4);
    if (cell === 2) {
      blades(ctx, size, 16, [0.3, 0.6], 1.9);
      for (let i = 0; leaf && i < 26; i++) {
        stamp(
          ctx, leaf, rng.pick(BROAD_LEAVES), size * rng.range(0.25, 0.75), size * rng.range(0.6, 1),
          size * rng.range(0.22, 0.42), rng.range(-1.2, 1.2), 1 + (i / 26) * 0.9,
        );
      }
    }
    if (cell === 3) {
      blades(ctx, size, 34, [0.35, 0.85], 2.1);
      for (let i = 0; i < 13; i++) {
        const x = size * rng.range(0.15, 0.85);
        const y = size * rng.range(0.12, 0.5);
        const r = size * rng.range(0.022, 0.036);
        ctx.fillStyle = i % 3 ? '#f4f1e4' : '#f0c93a';
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#d99a1f';
        ctx.beginPath();
        ctx.arc(x, y, r * 0.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

// ---------------------------------------------------------------- geometry

/** Collects cards: flat quads, one of them two triangles, seen from both sides. */
class Cards {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly colour: number[] = [];
  private readonly index: number[] = [];
  private readonly corner = new THREE.Vector3();
  private readonly facing = new THREE.Vector3();

  /**
   * `right` and `up` are the full edges of the card. Normals come from `light`
   * rather than from the card: lit flat by flat, neighbouring cards flash light
   * and dark at random, and a tree is not that. `shade` is how deep in it is.
   */
  add(
    centre: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, crop: Crop,
    light: (at: THREE.Vector3, out: THREE.Vector3) => void,
    shade: (at: THREE.Vector3) => number,
  ): void {
    const base = this.position.length / 3;
    for (const [x, y] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      const at = this.corner.copy(centre).addScaledVector(right, x).addScaledVector(up, y);
      light(at, this.facing);
      const dim = shade(at);
      this.position.push(at.x, at.y, at.z);
      this.normal.push(this.facing.x, this.facing.y, this.facing.z);
      this.colour.push(dim, dim, dim);
      this.uv.push(crop.x + (x + 0.5) * crop.w, 1 - crop.y - (0.5 - y) * crop.h);
    }
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colour, 3));
    geo.setIndex(this.index);
    geo.computeBoundingSphere();
    return geo;
  }
}

export interface CanopyOptions {
  cards: number;
  /** A round crown on a trunk, a conifer's cone, or a mound on the ground. */
  shape: 'crown' | 'cone' | 'bush';
  /** As shares of the tree's height. */
  radius: number;
  cardSize: number;
  crops?: Crop[];
}

/**
 * Leaves for a tree one metre tall, standing on the origin.
 *
 * Cards face outward from the middle of the crown and are turned at random, so
 * it is as full from above and below as it is from the road.
 */
export function buildCanopy(
  rng: Rng,
  { cards, shape, radius, cardSize, crops = CLUMPS }: CanopyOptions,
): THREE.BufferGeometry {
  const out = new Cards();
  const at = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const spin = new THREE.Quaternion();

  if (shape === 'cone') {
    const reachAt = (y: number): number => radius * Math.pow(clamp(1 - y, 0, 1), 0.85) + 0.035;
    for (let i = 0; i < cards; i++) {
      // More of them low down, where the cone is wide.
      const y = 0.08 + 0.9 * Math.pow(i / cards, 1.25);
      const angle = i * 2.399963 + rng.range(-0.3, 0.3);
      const long = reachAt(y) * rng.range(0.85, 1.15);
      const crop = rng.pick(crops);
      // Stem at the trunk, tip out and drooping, rolled so that some show their
      // flat to the road whichever way the road goes.
      right.set(-Math.cos(angle), rng.range(0.15, 0.45) * (1.1 - y), -Math.sin(angle)).normalize();
      up.set(0, 1, 0).cross(right).normalize();
      up.applyQuaternion(spin.setFromAxisAngle(right, (i % 2 ? 1 : -1) * rng.range(0.35, 1.05)));
      at.set(0, y, 0).addScaledVector(right, -long / 2);
      out.add(
        at, right.multiplyScalar(long), up.multiplyScalar(((long * crop.h) / crop.w) * 1.9), crop,
        (p, n) => n.set(p.x, radius * 0.55, p.z).normalize(),
        (p) => clamp(0.42 + (Math.hypot(p.x, p.z) / reachAt(clamp(p.y, 0, 1))) * 0.6, 0.4, 1),
      );
    }
    return out.build();
  }

  const middle = new THREE.Vector3(0, shape === 'bush' ? 0.36 : 0.62, 0);
  const tall = shape === 'bush' ? 0.42 : 0.33;
  for (let i = 0; i < cards; i++) {
    // Even all round, on a spiral. A few go deep, to close up the middle.
    const y = 1 - ((i + 0.5) / cards) * 2;
    const ring = Math.sqrt(1 - y * y);
    const angle = i * 2.399963;
    facing.set(Math.cos(angle) * ring, y, Math.sin(angle) * ring);
    const deep = i % 5 === 0 ? 0.35 : rng.range(0.68, 0.95);
    at.set(facing.x * radius * deep, facing.y * tall * deep, facing.z * radius * deep).add(middle);
    // Not quite flat to the surface, or it is a ball with leaves painted on.
    facing.x += rng.range(-0.5, 0.5);
    facing.y += rng.range(-0.4, 0.4);
    facing.z += rng.range(-0.5, 0.5);
    facing.normalize();
    right.set(facing.z, 0, -facing.x);
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    right.normalize().applyQuaternion(spin.setFromAxisAngle(facing, rng() * Math.PI * 2));
    up.crossVectors(facing, right);
    const size = cardSize * rng.range(0.8, 1.2);
    out.add(
      at, right.multiplyScalar(size), up.multiplyScalar(size), rng.pick(crops),
      (p, n) => n.subVectors(p, middle).normalize(),
      // Darker inside and underneath, where the sky does not reach.
      (p) => clamp(
        0.35 + Math.hypot(p.x / radius, (p.y - middle.y) / tall, p.z / radius) * 0.5
          + ((p.y - middle.y) / tall) * 0.16,
        0.35, 1,
      ),
    );
  }
  return out.build();
}

/** One clump of turf: three cards crossed over the same root. */
export function clumpGeometry(rng: Rng, spec: TurfSpec): THREE.BufferGeometry {
  const out = new Cards();
  const turn = rng() * Math.PI;
  for (let i = 0; i < 3; i++) {
    const angle = turn + (i / 3) * Math.PI;
    const lean = rng.range(-0.12, 0.12);
    out.add(
      new THREE.Vector3(Math.sin(angle) * 0.08, spec.height / 2, -Math.cos(angle) * 0.08),
      new THREE.Vector3(Math.cos(angle) * spec.width, 0, Math.sin(angle) * spec.width),
      new THREE.Vector3(Math.sin(angle) * lean, spec.height, -Math.cos(angle) * lean),
      CLUMPS[spec.cell]!,
      // Straight up, like the ground it grows out of, so the two shade alike.
      (_p, n) => n.set(0, 1, 0),
      (p) => (p.y > spec.height * 0.5 ? 1 : 0.55),
    );
  }
  return out.build();
}

export interface TurfClump {
  s: number;
  lateral: number;
  size: number;
  rot: number;
  tint: number;
  kind: number;
}

/** Clumps per metre of road, on each side, where it grows thickest. */
const TURF_PER_METRE = 1.7;
/** How far from the shoulder it is worth planting. */
const TURF_REACH = 22;

/** Where every clump on the verges goes. */
export function scatterTurf(
  rng: Rng,
  { from, to, edgeAt, keep }: {
    from: number;
    to: number;
    /** Where the rideable ground ends. */
    edgeAt(s: number): number;
    /** Asked last, so a patch that cannot grow does not move the rest. */
    keep(s: number, lateral: number): boolean;
  },
): TurfClump[] {
  const drifts = makeNoise(rng.int(0, 0x7fffffff));
  const shares = TURF.reduce((a, t) => a + t.share, 0);
  const out: TurfClump[] = [];
  const count = Math.floor((to - from) * TURF_PER_METRE);
  for (let i = 0; i < count; i++) {
    const s = from + ((i + rng()) / count) * (to - from);
    for (const side of [-1, 1] as const) {
      const lateral = side * (edgeAt(s) + 0.35 + rng() ** 2 * TURF_REACH);
      let pick = rng() * shares;
      let kind = 0;
      while (kind < TURF.length - 1 && (pick -= TURF[kind]!.share) > 0) kind++;
      const clump: TurfClump = {
        s, lateral, kind,
        size: rng.range(0.7, 1.35),
        rot: rng() * Math.PI * 2,
        tint: rng.range(0.75, 1.15),
      };
      const thick = 0.52 + drifts.at(s / 31, side * 40 + lateral / 40) * 1.1;
      if (rng() < thick && keep(s, lateral)) out.push(clump);
    }
  }
  return out;
}

// --------------------------------------------------------------- materials

/**
 * How much of the sun comes out of the far side of a leaf, and what colour. The
 * leaf keeps the blue and most of the red, which is why a wood glows
 * yellow-green when you look at the sun through it.
 */
const LEAF_GLOW = 'vec3(1.5, 1.75, 0.45)';

/**
 * Light something thin the same from either side, with the sun coming through.
 * `open` is how little of the plant is in the way, as shader code.
 */
export function leafLight(shader: { fragmentShader: string }, open = 'vColor.g * vColor.g'): void {
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <normal_fragment_begin>',
      THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'),
    )
    .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
  vec3 toSun = directionalLights[0].direction;
  float ahead = saturate(dot(geometryViewDir, -toSun));
  float leafGlow = (0.26 * saturate(0.3 - dot(normal, toSun)) + 0.9 * ahead * ahead * ahead)
  * ${open};
  reflectedLight.directDiffuse += leafGlow * diffuseColor.rgb * ${LEAF_GLOW} * directionalLights[0].color
  * RECIPROCAL_PI;
#endif`);
}

/**
 * Cut-out leaves, lit the same from either side, with the sun coming through.
 *
 * The scattering is a stand-in for the real thing: strongest looking straight
 * at the sun, a little wherever a leaf faces away from it, and less the deeper
 * in the crown it is, which is what the vertex colour already says.
 *
 * Three turns the normal round on the back of a two-sided surface, which is
 * right for a sheet of card. These normals describe the whole crown rather than
 * the card, and turned round they black out half of it. `fadeAt` shrinks things
 * into the ground at that distance instead of switching them off.
 */
export function leafMaterial(map: THREE.Texture, { fadeAt = 0 } = {}): THREE.MeshStandardMaterial {
  const material = matte(new THREE.MeshStandardMaterial({
    map, alphaTest: CUT, side: THREE.DoubleSide, vertexColors: true, roughness: 0.85, metalness: 0,
  }));
  if (fadeAt) material.defines = { ...material.defines, FADE_AT: fadeAt.toFixed(1) };
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
#if defined(FADE_AT) && defined(USE_INSTANCING)
  vec3 rootAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  transformed *= 1.0 - smoothstep(FADE_AT * 0.6, FADE_AT, distance(rootAt, cameraPosition));
#endif
#include <project_vertex>`);
    leafLight(shader);
  };
  return material;
}

// ------------------------------------------------------------------ roster

export type TreeSpecies = 'conifer' | 'broadleaf' | 'oak' | 'maple' | 'bush' | 'jungle';

export interface TreeVariant {
  species: TreeSpecies;
  /** The cut-outs this canopy is made of. Shared between variants. */
  texture: THREE.Texture;
  /** Canopy for a tree of unit height, base at y=0. */
  geometry: THREE.BufferGeometry;
}

/** Build the full roster of canopies from the leaf sheets. */
export function buildTreeVariants(atlas: FoliageAtlas, rng: Rng): TreeVariant[] {
  const variants: TreeVariant[] = [];
  const add = (species: TreeSpecies, texture: THREE.Texture, shapes: CanopyOptions[]) => {
    for (const shape of shapes) variants.push({ species, texture, geometry: buildCanopy(rng, shape) });
  };

  // --- conifers: the backbone of country and hills ----------------------
  if (atlas.conifer) {
    const crops = CONIFER_SPRAYS;
    add('conifer', cutoutTexture(atlas.conifer), [
      { cards: 100, shape: 'cone', radius: 0.26, cardSize: 0, crops },
      { cards: 84, shape: 'cone', radius: 0.31, cardSize: 0, crops },
      { cards: 112, shape: 'cone', radius: 0.22, cardSize: 0, crops },
    ]);
  }

  // --- broadleaf species ---------------------------------------------------
  if (atlas.broadleaf) {
    const leaves = leafSheet(atlas.broadleaf, BROAD_LEAVES, rng);
    add('broadleaf', leaves, [
      { cards: 84, shape: 'crown', radius: 0.35, cardSize: 0.3 },
      { cards: 70, shape: 'crown', radius: 0.29, cardSize: 0.28 },
    ]);
    // Low, wide scrub for verges and paddy bunds.
    add('bush', leaves, [
      { cards: 46, shape: 'bush', radius: 0.5, cardSize: 0.42 },
      { cards: 38, shape: 'bush', radius: 0.42, cardSize: 0.42 },
    ]);
  }
  if (atlas.oak) {
    const leaves = leafSheet(atlas.oak, OAK_LEAVES, rng);
    add('oak', leaves, [
      { cards: 88, shape: 'crown', radius: 0.4, cardSize: 0.31 },
      { cards: 74, shape: 'crown', radius: 0.33, cardSize: 0.28 },
    ]);
    // Jungle canopy: the same leaves, denser and wider.
    add('jungle', leaves, [{ cards: 120, shape: 'crown', radius: 0.48, cardSize: 0.34 }]);
  }
  if (atlas.maple) {
    add('maple', leafSheet(atlas.maple, MAPLE_LEAVES, rng), [
      { cards: 84, shape: 'crown', radius: 0.37, cardSize: 0.3 },
      { cards: 70, shape: 'crown', radius: 0.31, cardSize: 0.28 },
    ]);
  }
  return variants;
}

export interface TurfKit {
  texture: THREE.Texture;
  /** One per entry in TURF. */
  clumps: THREE.BufferGeometry[];
}

export function buildTurf(atlas: Pick<FoliageAtlas, 'broadleaf' | 'blade'>, rng: Rng): TurfKit | null {
  if (!atlas.blade) return null;
  return {
    texture: turfSheet(atlas.blade, atlas.broadleaf, rng),
    clumps: TURF.map((spec) => clumpGeometry(rng, spec)),
  };
}
