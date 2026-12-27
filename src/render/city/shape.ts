// Building things out of boxes, tubes and sheets, quickly.
//
// A town is a few hundred thousand corners, laid down while a loading screen is
// up, so this writes numbers into arrays and makes no objects on the way. Every
// corner carries what it is made of (see skins.ts), which is what lets a whole
// block - brick, slate, iron and glass - be one mesh.

import * as THREE from 'three';
import { SKIN_TILES } from './skins';

export interface Paint {
  /** Which picture. 64 and up are the props' own, which do not repeat. */
  skin: number;
  /** The colour it should come out on the whole, in linear light. */
  tint: readonly [number, number, number];
  /** Against the picture's own roughness: 1 leaves it, less is glossier. */
  rough: number;
  metal: number;
  /** How far it shines by itself once the lamps are lit, 0..1. */
  glow: number;
}

/** Room for about this many corners before the arrays first have to grow. */
const FIRST = 4096;

export class Shape {
  position = new Float32Array(FIRST * 3);
  normal = new Int8Array(FIRST * 4);
  uv = new Float32Array(FIRST * 2);
  tint = new Uint8Array(FIRST * 4);
  skin = new Uint8Array(FIRST * 4);
  index = new Uint32Array(FIRST * 2);
  count = 0;
  indices = 0;

  // Where the thing being built stands, and which way it is turned.
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private cos = 1;
  private sin = 0;

  private r = 0;
  private g = 0;
  private b = 0;
  private s0 = 0;
  private s1 = 0;
  private s2 = 0;
  private s3 = 0;
  private tile = 1;

  /**
   * Everything after this is measured from here. At a yaw of 0, x is to the
   * right of somebody looking at the front of the thing, and z comes toward them.
   */
  at(x: number, y: number, z: number, yaw = 0): this {
    this.ox = x;
    this.oy = y;
    this.oz = z;
    this.cos = Math.cos(yaw);
    this.sin = Math.sin(yaw);
    return this;
  }

  paint(p: Paint): this {
    this.r = Math.round(Math.sqrt(Math.min(1, p.tint[0])) * 255);
    this.g = Math.round(Math.sqrt(Math.min(1, p.tint[1])) * 255);
    this.b = Math.round(Math.sqrt(Math.min(1, p.tint[2])) * 255);
    this.s0 = p.skin;
    this.s1 = Math.round(Math.min(1, p.rough / 2) * 255);
    this.s2 = Math.round(p.metal * 255);
    this.s3 = Math.round(p.glow * 255);
    this.tile = 1 / (SKIN_TILES[p.skin] ?? 1);
    return this;
  }

  private room(corners: number, indices: number): void {
    if ((this.count + corners) * 3 > this.position.length) {
      const to = Math.max(this.count + corners, (this.position.length / 3) * 2);
      const grow = <T extends Float32Array | Int8Array | Uint8Array>(a: T, size: number): T => {
        const b = new (a.constructor as { new(n: number): T })(to * size);
        b.set(a);
        return b;
      };
      this.position = grow(this.position, 3);
      this.normal = grow(this.normal, 4);
      this.uv = grow(this.uv, 2);
      this.tint = grow(this.tint, 4);
      this.skin = grow(this.skin, 4);
    }
    if (this.indices + indices > this.index.length) {
      const b = new Uint32Array(Math.max(this.indices + indices, this.index.length * 2));
      b.set(this.index);
      this.index = b;
    }
  }

  /** One corner, in the thing's own measure. `u` and `v` are metres. */
  corner(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): number {
    if ((this.count + 1) * 3 > this.position.length) this.room(1, 0);
    const i = this.count++;
    const { cos, sin, position, normal, uv, tint, skin } = this;
    position[i * 3] = this.ox + x * cos + z * sin;
    position[i * 3 + 1] = this.oy + y;
    position[i * 3 + 2] = this.oz - x * sin + z * cos;
    normal[i * 4] = (nx * cos + nz * sin) * 127;
    normal[i * 4 + 1] = ny * 127;
    normal[i * 4 + 2] = (-nx * sin + nz * cos) * 127;
    uv[i * 2] = u * this.tile;
    uv[i * 2 + 1] = v * this.tile;
    tint[i * 4] = this.r;
    tint[i * 4 + 1] = this.g;
    tint[i * 4 + 2] = this.b;
    tint[i * 4 + 3] = 255;
    skin[i * 4] = this.s0;
    skin[i * 4 + 1] = this.s1;
    skin[i * 4 + 2] = this.s2;
    skin[i * 4 + 3] = this.s3;
    return i;
  }

  tri(a: number, b: number, c: number): void {
    if (this.indices + 3 > this.index.length) this.room(0, 3);
    this.index[this.indices++] = a;
    this.index[this.indices++] = b;
    this.index[this.indices++] = c;
  }

  /**
   * A flat sheet, its corners given anticlockwise as you look at it. The picture
   * is laid along the first edge.
   */
  sheet(...p: readonly (readonly [number, number, number])[]): void {
    const [a, b, c] = p as unknown as [number[], number[], number[]];
    let ux = b[0]! - a[0]!;
    let uy = b[1]! - a[1]!;
    let uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!;
    const vy = c[1]! - a[1]!;
    const vz = c[2]! - a[2]!;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul;
    uy /= ul;
    uz /= ul;
    // Up the sheet, square to the first edge.
    const wx = ny * uz - nz * uy;
    const wy = nz * ux - nx * uz;
    const wz = nx * uy - ny * ux;
    const first = this.count;
    for (const q of p) {
      const dx = q[0]! - a[0]!;
      const dy = q[1]! - a[1]!;
      const dz = q[2]! - a[2]!;
      this.corner(q[0]!, q[1]!, q[2]!, nx, ny, nz, dx * ux + dy * uy + dz * uz, dx * wx + dy * wy + dz * wz);
    }
    for (let i = 2; i < p.length; i++) this.tri(first, first + i - 1, first + i);
  }

  /** Standing on `y`, its middle over `x`, `z`. Leaves off the underside unless asked. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, under = false): void {
    this.room(24, 36);
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const y1 = y + h;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    const side = (
      ax: number, az: number, bx: number, bz: number, nx: number, nz: number, along: number,
    ): void => {
      const i = this.corner(ax, y, az, nx, 0, nz, 0, 0);
      this.corner(bx, y, bz, nx, 0, nz, along, 0);
      this.corner(bx, y1, bz, nx, 0, nz, along, h);
      this.corner(ax, y1, az, nx, 0, nz, 0, h);
      this.tri(i, i + 1, i + 2);
      this.tri(i, i + 2, i + 3);
    };
    side(x0, z1, x1, z1, 0, 1, w);
    side(x1, z0, x0, z0, 0, -1, w);
    side(x1, z1, x1, z0, 1, 0, d);
    side(x0, z0, x0, z1, -1, 0, d);
    const flat = (yy: number, ny: number): void => {
      const i = this.corner(x0, yy, z1, 0, ny, 0, 0, 0);
      this.corner(x1, yy, z1, 0, ny, 0, w, 0);
      this.corner(x1, yy, z0, 0, ny, 0, w, d);
      this.corner(x0, yy, z0, 0, ny, 0, 0, d);
      if (ny > 0) {
        this.tri(i, i + 1, i + 2);
        this.tri(i, i + 2, i + 3);
      } else {
        this.tri(i, i + 2, i + 1);
        this.tri(i, i + 3, i + 2);
      }
    };
    flat(y1, 1);
    if (under) flat(y, -1);
  }

  /** A round thing standing up: a pole, a drum, a cone if the top is narrower. */
  tube(x: number, y: number, z: number, low: number, high: number, h: number, sides = 8, lid = true): void {
    const slope = (low - high) / Math.max(h, 0.001);
    const first = this.count;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const u = (i / sides) * Math.PI * 2 * Math.max(low, high);
      const l = Math.hypot(1, slope);
      this.corner(x + s * low, y, z + c * low, s / l, slope / l, c / l, u, 0);
      this.corner(x + s * high, y + h, z + c * high, s / l, slope / l, c / l, u, h);
    }
    for (let i = 0; i < sides; i++) {
      const a = first + i * 2;
      this.tri(a, a + 2, a + 3);
      this.tri(a, a + 3, a + 1);
    }
    if (!lid || high < 0.01) return;
    const top = this.count;
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      this.corner(x + Math.sin(a) * high, y + h, z + Math.cos(a) * high, 0, 1, 0, Math.sin(a) * high, Math.cos(a) * high);
    }
    for (let i = 2; i < sides; i++) this.tri(top, top + i - 1, top + i);
  }

  /** A bar between two points, square in section. For braces, arms and wires. */
  bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number, wide = thick): void {
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    const l = Math.hypot(dx, dy, dz);
    if (l < 0.001) return;
    dx /= l;
    dy /= l;
    dz /= l;
    // Sideways and upward across the bar.
    let sx = dz;
    let sz = -dx;
    const sl = Math.hypot(sx, sz);
    if (sl < 0.01) {
      sx = 1;
      sz = 0;
    } else {
      sx /= sl;
      sz /= sl;
    }
    const tx = dy * sz;
    const ty = dz * sx - dx * sz;
    const tz = -dy * sx;
    const w = wide / 2;
    const t = thick / 2;
    const face = (px: number, py: number, pz: number, qx: number, qy: number, qz: number, out: number, across: number): void => {
      const c = this.corner.bind(this);
      const i = c(ax + px * out - qx * across, ay + py * out - qy * across, az + pz * out - qz * across, px, py, pz, 0, 0);
      c(ax + px * out + qx * across, ay + py * out + qy * across, az + pz * out + qz * across, px, py, pz, across * 2, 0);
      c(bx + px * out + qx * across, by + py * out + qy * across, bz + pz * out + qz * across, px, py, pz, across * 2, l);
      c(bx + px * out - qx * across, by + py * out - qy * across, bz + pz * out - qz * across, px, py, pz, 0, l);
      // The order depends on which way round the two axes are.
      const cx = qy * dz - qz * dy;
      const cy = qz * dx - qx * dz;
      const cz = qx * dy - qy * dx;
      if (cx * px + cy * py + cz * pz > 0) {
        this.tri(i, i + 1, i + 2);
        this.tri(i, i + 2, i + 3);
      } else {
        this.tri(i, i + 2, i + 1);
        this.tri(i, i + 3, i + 2);
      }
    };
    face(sx, 0, sz, tx, ty, tz, w, t);
    face(-sx, 0, -sz, tx, ty, tz, w, t);
    face(tx, ty, tz, sx, 0, sz, t, w);
    face(-tx, -ty, -tz, sx, 0, sz, t, w);
  }

  /** Copy something already built, turned and scaled into place here. */
  add(other: Shape, x = 0, y = 0, z = 0, yaw = 0, scale = 1): void {
    this.room(other.count, other.indices);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const first = this.count;
    const { cos, sin } = this;
    for (let i = 0; i < other.count; i++) {
      const ax = other.position[i * 3]! * scale;
      const ay = other.position[i * 3 + 1]! * scale;
      const az = other.position[i * 3 + 2]! * scale;
      const lx = x + ax * c + az * s;
      const lz = z - ax * s + az * c;
      const k = first + i;
      this.position[k * 3] = this.ox + lx * cos + lz * sin;
      this.position[k * 3 + 1] = this.oy + y + ay;
      this.position[k * 3 + 2] = this.oz - lx * sin + lz * cos;
      const nx = other.normal[i * 4]! * c + other.normal[i * 4 + 2]! * s;
      const nz = -other.normal[i * 4]! * s + other.normal[i * 4 + 2]! * c;
      this.normal[k * 4] = nx * cos + nz * sin;
      this.normal[k * 4 + 1] = other.normal[i * 4 + 1]!;
      this.normal[k * 4 + 2] = -nx * sin + nz * cos;
    }
    this.uv.set(other.uv.subarray(0, other.count * 2), first * 2);
    this.tint.set(other.tint.subarray(0, other.count * 4), first * 4);
    this.skin.set(other.skin.subarray(0, other.count * 4), first * 4);
    for (let i = 0; i < other.indices; i++) this.index[this.indices + i] = first + other.index[i]!;
    this.count += other.count;
    this.indices += other.indices;
  }

  geometry(): THREE.BufferGeometry {
    const n = this.count;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.position.slice(0, n * 3), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(this.normal.slice(0, n * 4), 4, true));
    geo.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    geo.setAttribute('tint', new THREE.BufferAttribute(this.tint.slice(0, n * 4), 4, true));
    geo.setAttribute('skin', new THREE.BufferAttribute(this.skin.slice(0, n * 4), 4));
    geo.setIndex(new THREE.BufferAttribute(this.index.slice(0, this.indices), 1));
    geo.computeBoundingSphere();
    return geo;
  }
}
