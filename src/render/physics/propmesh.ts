// What the loose things look like. Each stands on its own origin, facing -z,
// and is one piece of geometry wearing its colours on its corners, so a whole
// roadworks is a single draw.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeNoise } from '../../sim/noise';
import { PROP_SPECS, type PropKind } from './props';

const colour = new THREE.Color();
const grain = makeNoise(0x9a11);

type Paint = number | ((x: number, y: number, z: number) => number);

/**
 * Colour every face by where its middle is, so that a stripe has a clean edge,
 * and shake each corner a little so that nothing is one flat tone.
 */
function paint(g: THREE.BufferGeometry, tint: Paint, wear = 0.12): THREE.BufferGeometry {
  const plain = g.index ? g.toNonIndexed() : g;
  const at = plain.getAttribute('position');
  const out = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i);
    const y = at.getY(i);
    const z = at.getZ(i);
    const f = i - (i % 3);
    const mid = (get: 'getX' | 'getY' | 'getZ'): number => (at[get](f) + at[get](f + 1) + at[get](f + 2)) / 3;
    colour.set(typeof tint === 'function' ? tint(mid('getX'), mid('getY'), mid('getZ')) : tint);
    colour.multiplyScalar(1 + grain.at(x * 7 + z * 11, y * 9 + z * 3) * wear);
    colour.toArray(out, i * 3);
  }
  plain.setAttribute('color', new THREE.BufferAttribute(out, 3));
  plain.deleteAttribute('uv');
  if (plain !== g) g.dispose();
  return plain;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

const rod = (r: number, long: number, x: number, y: number, z: number, along: 'x' | 'y' | 'z' = 'y'): THREE.BufferGeometry => {
  const g = new THREE.CylinderGeometry(r, r, long, 8);
  if (along === 'x') g.rotateZ(Math.PI / 2);
  if (along === 'z') g.rotateX(Math.PI / 2);
  return g.translate(x, y, z);
};

function join(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const whole = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return whole;
}

const ORANGE = 0xe8501a;
const BAND = 0xf2f0e6;

function cone(): THREE.BufferGeometry {
  const profile = [[0.02, 0.72], [0.045, 0.72], [0.05, 0.7], [0.075, 0.52], [0.076, 0.52], [0.104, 0.36], [0.105, 0.36], [0.128, 0.22], [0.15, 0.06], [0.158, 0.045]];
  const body = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 20);
  return join([
    paint(body.toNonIndexed(), (_x, y) => ((y > 0.365 && y < 0.515) || (y > 0.6 && y < 0.66) ? BAND : ORANGE), 0.1),
    paint(new THREE.CylinderGeometry(0.17, 0.19, 0.045, 4, 1).rotateY(Math.PI / 4).scale(1.36, 1, 1.36).translate(0, 0.0225, 0), 0x2b2724),
  ]);
}

function bin(): THREE.BufferGeometry {
  const body = new THREE.BoxGeometry(0.54, 0.84, 0.58, 1, 4, 1);
  const at = body.getAttribute('position');
  // Narrower at the foot, as they are, so that they stack.
  for (let i = 0; i < at.count; i++) {
    const t = 0.8 + 0.2 * (at.getY(i) / 0.84 + 0.5);
    at.setX(i, at.getX(i) * t);
    at.setZ(i, at.getZ(i) * t);
  }
  body.translate(0, 0.52, 0);
  body.computeVertexNormals();
  const green = 0x27513a;
  return join([
    paint(body, green, 0.2),
    paint(box(0.58, 0.05, 0.64, 0, 0.965, 0), 0x1d3f2d, 0.15),
    paint(box(0.44, 0.025, 0.46, 0, 1.0, -0.02), 0x234a35, 0.15),
    paint(rod(0.022, 0.5, 0, 0.94, 0.34, 'x'), 0x17191b),
    paint(rod(0.09, 0.05, -0.24, 0.09, 0.25, 'x'), 0x141416),
    paint(rod(0.09, 0.05, 0.24, 0.09, 0.25, 'x'), 0x141416),
  ]);
}

function sign(): THREE.BufferGeometry {
  // A warning triangle on a folding frame.
  const face = (size: number, z: number, thick: number): THREE.BufferGeometry =>
    new THREE.CylinderGeometry(size, size, thick, 3).rotateX(Math.PI / 2).rotateZ(Math.PI)
      .translate(0, 0.7, z);
  const leg = (x: number, tilt: number): THREE.BufferGeometry =>
    new THREE.BoxGeometry(0.035, 0.98, 0.03).rotateX(tilt).translate(x, 0.48, Math.sin(tilt) * 0.42);
  return join([
    paint(face(0.44, -0.075, 0.02), 0xc2261f, 0.06),
    paint(face(0.33, -0.088, 0.01), 0xf0ead8, 0.06),
    paint(box(0.05, 0.2, 0.012, 0, 0.71, -0.096), 0x16181b, 0),
    paint(box(0.05, 0.05, 0.012, 0, 0.55, -0.096), 0x16181b, 0),
    ...[-0.3, 0.3].flatMap((x) => [
      paint(leg(x, 0.16), 0x3b3f45),
      paint(leg(x, -0.34), 0x3b3f45),
    ]),
    paint(box(0.62, 0.03, 0.025, 0, 0.24, 0.05), 0x3b3f45),
  ]);
}

function crate(): THREE.BufferGeometry {
  const [hx, hy, hz] = PROP_SPECS.crate.half;
  const parts: THREE.BufferGeometry[] = [];
  const pine = [0xb58d57, 0xa67d48, 0xbf9963, 0x9c7441];
  const slat = 0.022;
  let n = 0;
  const plank = (w: number, h: number, d: number, x: number, y: number, z: number): void => {
    parts.push(paint(box(w, h, d, x, y, z), pine[n++ % pine.length], 0.3));
  };
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const y = 0.075 + i * 0.145;
      plank(hx * 2, 0.125, slat, 0, y, side * (hz - slat / 2));
      plank(slat, 0.125, hz * 2 - slat * 2, side * (hx - slat / 2), y, 0);
    }
    for (const z of [-1, 1]) plank(0.05, hy * 2, 0.05, side * (hx - 0.045), hy, z * (hz - 0.045));
  }
  for (let i = 0; i < 4; i++) {
    const x = -hx + 0.08 + i * ((hx * 2 - 0.16) / 3);
    plank(0.13, slat, hz * 2, x, hy * 2 - slat / 2, 0);
    plank(0.13, slat, hz * 2, x, slat / 2, 0);
  }
  return join(parts);
}

function fence(): THREE.BufferGeometry {
  const [hx] = PROP_SPECS.fence.half;
  const steel = 0x9aa1a8;
  const parts = [
    paint(rod(0.02, hx * 2, 0, 1.06, 0, 'x'), steel),
    paint(rod(0.02, hx * 2, 0, 0.22, 0, 'x'), steel),
    paint(rod(0.02, 0.86, -hx, 0.64, 0), steel),
    paint(rod(0.02, 0.86, hx, 0.64, 0), steel),
  ];
  for (let i = 1; i < 15; i++) parts.push(paint(rod(0.0085, 0.84, -hx + (i * hx * 2) / 15, 0.64, 0), steel, 0.2));
  for (const x of [-hx * 0.72, hx * 0.72]) {
    parts.push(paint(box(0.05, 0.022, 0.4, x, 0.011, 0), 0x6f767d));
    parts.push(paint(box(0.03, 0.22, 0.03, x, 0.12, 0), 0x6f767d));
  }
  return join(parts);
}

function bale(): THREE.BufferGeometry {
  const [hx, hy, hz] = PROP_SPECS.bale.half;
  const g = new THREE.BoxGeometry(hx * 2, hy * 2, hz * 2, 18, 9, 9).toNonIndexed();
  const at = g.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i);
    const y = at.getY(i);
    const z = at.getZ(i);
    // Packed square but not cut square: corners rounded off, sides furred, and
    // two waists where the twine is.
    const corner = Math.max(0, Math.hypot(Math.abs(y) / hy, Math.abs(z) / hz) - 1.12) * 0.4;
    const waist = Math.exp(-(((Math.abs(x) - hx * 0.42) / 0.022) ** 2)) * 0.055;
    const fur = grain.at(x * 21 + z * 13, y * 24 - z * 17) * 0.016;
    const k = 1 - corner - waist;
    at.setXYZ(i, x + fur * 1.4, y * k + fur, z * k + fur);
  }
  g.translate(0, hy, 0);
  g.computeVertexNormals();
  const straw = [0xcfae62, 0xc6a356, 0xd8ba74, 0xbd994d];
  const dressed = paint(g, (x, y, z) => {
    if (Math.abs(Math.abs(x) - hx * 0.42) < 0.018) return 0x8f3d2a;
    // Stalks, lying along it: long one way and fine the other.
    const n = grain.at(x * 9 + 40, y * 90 + z * 75);
    return straw[Math.min(3, Math.floor((n * 0.5 + 0.5) * 4))];
  }, 0.22);
  return dressed;
}

const MAKE: Record<PropKind, () => THREE.BufferGeometry> = { cone, bin, sign, crate, fence, bale };
const ROUGH: Record<PropKind, number> = { cone: 0.62, bin: 0.55, sign: 0.5, crate: 0.92, fence: 0.38, bale: 1 };

export function makeProp(kind: PropKind): { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial } {
  return {
    geometry: MAKE[kind](),
    material: new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: ROUGH[kind], metalness: kind === 'fence' ? 0.7 : 0,
    }),
  };
}
