// Who has built where, and how far that is from any road.
//
// Buildings are straight and roads are not, and a road can come round and pass
// behind itself. So before anything is built its outline is held up against
// every stretch of road near it, not only the one it faces, and against every
// outline already standing.

import type { Track } from '../../sim/track';
import { REACHED } from './kerbs';

export interface Plot {
  x: number;
  z: number;
  /** Half of its width, along its own front, and half of its depth. */
  hw: number;
  hd: number;
  yaw: number;
  /** Kept clear rather than built on. */
  open?: boolean;
}

/** The pavement round a junction or a roundabout, and a little over. */
const BESIDE = 8.4;
const CELL = 48;
const EVERY = 6;
const key = (x: number, z: number): number => (Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096;

export class Plots {
  private readonly road = new Map<number, number[]>();
  private readonly built = new Map<number, Plot[]>();
  private readonly samples: Float64Array;

  constructor(private readonly track: Track) {
    const n = Math.ceil(track.length / EVERY) + 1;
    this.samples = new Float64Array(n * 6);
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
    for (let i = 0; i < n; i++) {
      const s = i * EVERY;
      track.sampleAt(s, p);
      this.samples.set([p.x, p.z, Math.cos(p.heading), -Math.sin(p.heading), track.edgeAt(s, -1), track.edgeAt(s, 1)], i * 6);
      const k = key(p.x, p.z);
      const list = this.road.get(k);
      if (list) list.push(i);
      else this.road.set(k, [i]);
    }
  }

  /**
   * How far a point is from the nearest tarmac, in metres; negative is on it.
   * Beyond `reach` it only says that it is further than that.
   */
  gap(x: number, z: number, reach = CELL): number {
    let best = reach;
    const cells = Math.ceil((reach + 30) / CELL);
    for (let i = -cells; i <= cells; i++) {
      for (let j = -cells; j <= cells; j++) {
        const list = this.road.get(key(x + i * CELL, z + j * CELL));
        if (!list) continue;
        for (const n of list) {
          const at = n * 6;
          const dx = x - this.samples[at]!;
          const dz = z - this.samples[at + 1]!;
          const cos = this.samples[at + 2]!;
          const sin = this.samples[at + 3]!;
          const lateral = dx * cos + dz * sin;
          const across = lateral < 0 ? -lateral - this.samples[at + 4]! : lateral - this.samples[at + 5]!;
          const along = Math.abs(dx * sin - dz * cos) - EVERY / 2 - 0.4;
          const d = along <= 0 ? across : Math.hypot(along, Math.max(0, across));
          if (d < best) best = d;
        }
      }
    }
    return best;
  }

  /**
   * Whether anything may stand here at all: nowhere a bike can get to, and not on
   * a roundabout or a street that comes in from the side.
   */
  free(x: number, z: number): boolean {
    return this.gap(x, z, 6) > REACHED + 0.1 && this.track.clearanceAt(x, z) > REACHED + 0.1;
  }

  /** Whether an outline stays this far from every road, and `aside` from any other. */
  clear({ x, z, hw, hd, yaw }: Plot, from: number, aside = BESIDE): boolean {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    // Round the edge, close enough together that no road could slip between.
    const nx = Math.max(1, Math.ceil(hw / 6));
    const nz = Math.max(1, Math.ceil(hd / 6));
    for (let i = -nx; i <= nx; i++) {
      for (let j = -nz; j <= nz; j++) {
        const lx = (i / nx) * hw;
        const lz = (j / nz) * hd;
        const px = x + lx * cos + lz * sin;
        const pz = z - lx * sin + lz * cos;
        if (this.track.clearanceAt(px, pz) < aside || this.gap(px, pz, from + 1) < from) return false;
      }
    }
    return true;
  }

  private near(p: Plot): Set<Plot> {
    const reach = Math.hypot(p.hw, p.hd);
    const out = new Set<Plot>();
    for (let x = p.x - reach; x <= p.x + reach + CELL; x += CELL) {
      for (let z = p.z - reach; z <= p.z + reach + CELL; z += CELL) {
        for (const other of this.built.get(key(Math.min(x, p.x + reach), Math.min(z, p.z + reach))) ?? []) out.add(other);
      }
    }
    return out;
  }

  /** Every building there is, once each. */
  buildings(): Set<Plot> {
    return new Set([...this.built.values()].flat().filter((p) => !p.open));
  }

  /** Take a plot if nobody has any of it. `slack` lets neighbours touch. */
  claim(p: Plot, slack = 0.3): boolean {
    for (const other of this.near(p)) if (overlap(p, other, slack)) return false;
    const reach = Math.hypot(p.hw, p.hd);
    const cells = new Set<number>();
    for (let x = p.x - reach; x <= p.x + reach + CELL; x += CELL) {
      for (let z = p.z - reach; z <= p.z + reach + CELL; z += CELL) {
        cells.add(key(Math.min(x, p.x + reach), Math.min(z, p.z + reach)));
      }
    }
    for (const k of cells) {
      const list = this.built.get(k);
      if (list) list.push(p);
      else this.built.set(k, [p]);
    }
    return true;
  }
}

/** Whether two turned rectangles share any ground, give or take the slack. */
export function overlap(a: Plot, b: Plot, slack = 0): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const yaw of [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2]) {
    const ax = Math.cos(yaw);
    const az = -Math.sin(yaw);
    const reach = (p: Plot): number =>
      p.hw * Math.abs(Math.cos(p.yaw) * ax - Math.sin(p.yaw) * az) + p.hd * Math.abs(Math.sin(p.yaw) * ax + Math.cos(p.yaw) * az);
    if (Math.abs(dx * ax + dz * az) > reach(a) + reach(b) - slack) return false;
  }
  return true;
}

/** Ground that has been built on or laid, a square at a time. */
export class Cover {
  private readonly squares = new Set<number>();

  /** A rectangle this wide and deep, turned, with its middle at `x`, `z`. */
  mark(x: number, z: number, wide: number, deep: number, yaw: number): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    for (let i = -wide / 2; i <= wide / 2; i += SQUARE * 0.7) {
      for (let j = -deep / 2; j <= deep / 2; j += SQUARE * 0.7) {
        this.squares.add(square(x + i * cos + j * sin, z - i * sin + j * cos));
      }
    }
  }

  has(x: number, z: number): boolean {
    return this.squares.has(square(x, z));
  }
}

const SQUARE = 0.8;
const square = (x: number, z: number): number => (Math.floor(x / SQUARE) + 32768) * 65536 + Math.floor(z / SQUARE) + 32768;
