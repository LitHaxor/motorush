// Laying out a village: a string of houses behind their garden walls, a few
// lanes going back from the road with more of them, and something in the middle
// that the rest of it grew up round.
//
// The land here is not level, so everything is stood on the ground it finds, and
// paths are draped over it.

import type * as THREE from 'three';
import type { Track } from '../../sim/track';
import type { Rng } from '../../sim/types';
import { ROAD_COLOURS } from '../carmodel';
import type { Ground } from '../ground';
import { between } from '../roadmesh';
import { Bucket, Builder, type Yard } from './builder';
import type { Bustle } from './bustle';
import { LAMPS, type CarName } from './cars';
import { lampTint } from './city';
import type { Person } from './crowd';
import { COMPANY, type Quarter, type Village } from './districts';
import { barn, farmyard, HOUSES, LANDMARKS, villageShop } from './houses';
import type { Kerbs } from './kerbs';
import type { Cover, Plots } from './plots';
import type { Paint } from './shape';
import { ICON, SIGNS } from './signs';
import { paint, plain, rgb } from './skins';

/** Distances out from the edge of the tarmac. A bike can get to 4.5. */
const WALL = 4.95;
const PATH: readonly [number, number] = [5.35, 6.9];

export interface VillagePlan {
  track: Track;
  ground: Ground;
  plots: Plots;
  kerbs: Kerbs;
  cover: Cover;
  yard: Yard;
  bustle: Bustle;
  rng: Rng;
  night: number;
  buckets: Bucket[];
}

/** What runs along the road, in lengths of so many metres. */
const EDGING: Record<Village, { thing: string; long: number; path: Paint; lane: Paint }> = {
  alpine: { thing: 'postrail', long: 3, path: paint('gravel', 0x9a8f7e), lane: paint('gravel', 0x8f8474) },
  stone: { thing: 'drywall', long: 3, path: paint('gravel', 0xa39680), lane: paint('gravel', 0x93886f) },
  coastal: { thing: 'whitewall', long: 3, path: paint('setts', 0xb5ab98), lane: paint('setts', 0xa89d8a) },
  farm: { thing: 'picket:e6e2d8', long: 2, path: paint('gravel', 0x9a8c74), lane: paint('gravel', 0x85765e) },
  paddy: { thing: 'cane', long: 2, path: paint('gravel', 0x8f8470), lane: paint('gravel', 0x7d725e) },
};


class VillageBuilder {
  private readonly rng: Rng;
  private readonly kind: Village;
  private readonly p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  /** Gaps in the garden wall, a list for each side. */
  private readonly gates: { side: -1 | 1; from: number; to: number }[] = [];

  constructor(private readonly plan: VillagePlan, private readonly quarter: Quarter<Village>) {
    this.rng = plan.rng;
    this.kind = quarter.kind;
  }

  private readonly buckets = new Map<number, Bucket>();

  /** Building at `s` on one side goes into the mesh for that stretch of it. */
  private builder(side: -1 | 1, s: number): Builder {
    const key = Math.floor(s / 95) * 2 + (side > 0 ? 1 : 0);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = new Bucket();
      this.buckets.set(key, bucket);
      this.plan.buckets.push(bucket);
    }
    return new Builder(this.plan.yard, this.rng, COMPANY[this.kind], bucket);
  }

  /** How high the ground is, out here, in the world. */
  private land(s: number, lateral: number): number {
    return this.plan.track.sampleAt(s).y + this.plan.ground.heightAt(s, lateral);
  }

  private stand(b: Builder, side: -1 | 1, s: number, out: number, turn = 0): Builder {
    const { track } = this.plan;
    const lateral = side * (track.edgeAt(s, side) + out);
    const y = this.land(s, lateral);
    const p = track.toWorld(s, lateral, this.p);
    return b.at(p.x, y, p.z, p.heading - (side * Math.PI) / 2 + turn);
  }

  /** A path or a yard laid over the ground as it lies. */
  private lay(b: Builder, side: -1 | 1, from: number, to: number, near: number, far: number, p: Paint, lift = 0.05): void {
    const { track, cover } = this.plan;
    const s = b.solid.at(0, 0, 0).paint(p);
    const along = Math.max(1, Math.ceil((to - from) / 2.6));
    const across = Math.max(1, Math.ceil((far - near) / 3));
    const rows: number[][] = [];
    for (let i = 0; i <= along; i++) {
      const d = from + ((to - from) * i) / along;
      const edge = track.edgeAt(d, side);
      rows.push(Array.from({ length: across + 1 }, (_, j) => {
        const o = near + ((far - near) * j) / across;
        const y = this.land(d, side * (edge + o));
        const w = track.toWorld(d, side * (edge + o), this.p);
        if (i < along && j < across) cover.mark(w.x, w.z, (far - near) / across, (to - from) / along, w.heading);
        return s.corner(w.x, y + lift, w.z, 0, 1, 0, o, d);
      }));
    }
    for (let i = 0; i < along; i++) for (let j = 0; j < across; j++) {
      const [a, c, e, f] = [rows[i]![j]!, rows[i]![j + 1]!, rows[i + 1]![j + 1]!, rows[i + 1]![j]!];
      if (side > 0) {
        s.tri(a, c, e);
        s.tri(a, e, f);
      } else {
        s.tri(c, a, f);
        s.tri(c, f, e);
      }
    }
  }

  /**
   * Find somewhere for a building and put it there. It stands level, its floor a
   * step above the highest ground it covers in front, on footings at the back.
   */
  private raise(side: -1 | 1, s: number, out: number, w: number, d: number, turn: number, build: (b: Builder) => void, pad = 2): Builder | null {
    const { track, plots, cover } = this.plan;
    if (!this.reaches(side, s, out + d)) return null;
    const b = this.builder(side, s);
    this.stand(b, side, s, out, turn);
    const mid = b.point(0, 0, -d / 2);
    const plot = { x: mid.x, z: mid.z, hw: w / 2, hd: d / 2, yaw: b.yaw };
    if (!plots.clear(plot, PATH[1] + 0.4) || !plots.claim(plot, -pad)) {
      return null;
    }
    cover.mark(mid.x, mid.z, w + 1, d + 1, b.yaw);
    // The ground at the corners, by way of where they are along the road.
    let high = b.y;
    for (const [x, z] of [[-w / 2, 0], [w / 2, 0], [0, -d]] as const) {
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      const y = this.land(s - side * (x * cos + z * sin), side * (track.edgeAt(s, side) + out - (-x * sin + z * cos)));
      high = Math.max(high, Math.min(y, b.y + 1.1));
    }
    b.at(b.x, high + 0.12, b.z, b.yaw);
    build(b);
    return b;
  }

  /** Whether the ground this far out still belongs to this bit of road. */
  private reaches(side: -1 | 1, s: number, out: number): boolean {
    return this.plan.track.edgeAt(s, side) + out < this.plan.track.ownGround(s, side);
  }

  /** Whether there is open ground from here back, this wide and this deep. */
  private roomFor(side: -1 | 1, s: number, half: number, deep: number): boolean {
    const { track } = this.plan;
    for (const d of [-half, 0, half]) {
      if (Math.abs(track.curvatureAt(s + d)) > 0.008) return false;
      for (let out = 5; out <= deep; out += 8) {
        if (!this.reaches(side, s + d, out) || track.clearance(s + d, side * (track.edgeAt(s + d, side) + out)) < 12) return false;
      }
    }
    return true;
  }

  build(): void {
    const { rng } = this;
    const { from, to } = this.quarter;
    // Somewhere near the middle with room for it, on whichever side has some.
    const middle = (from + to) / 2 + rng.range(-30, 30);
    let centre: -1 | 1 = rng.chance(0.5) ? 1 : -1;
    let mid: number | null = null;
    for (let step = 0; step < 24 && mid === null; step++) {
      const s = middle + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 12;
      if (s < from + 34 || s > to - 34) continue;
      for (const side of [centre, -centre as -1 | 1]) {
        if (mid === null && this.roomFor(side, s, 24, 44)) {
          mid = s;
          centre = side;
        }
      }
    }
    if (mid !== null) this.centre(centre, mid);
    for (const side of [-1, 1] as const) {
      this.lanes(side, from, to, side === centre ? mid : null);
      this.row(side, from + 6, to - 6, side === centre ? mid : null);
      this.behind(side, from, to);
      this.edge(side, from, to);
    }
    this.poles(rng.chance(0.5) ? 1 : -1, from, to);
  }

  /** The church, or whatever this place has instead, and the green in front. */
  private centre(side: -1 | 1, s: number): void {
    const { rng, kind, plan } = this;
    const b = this.builder(side, s);
    const look = EDGING[kind];
    this.lay(b, side, s - 15, s + 15, PATH[0], 21, kind === 'farm' ? look.lane : paint('setts', kind === 'coastal' ? 0xbdb3a2 : 0x8f8776));
    this.gates.push({ side, from: s - 7, to: s + 7 });
    const deep = { alpine: 17, stone: 15, coastal: 14, farm: 18, paddy: 16 }[kind];
    this.raise(side, s + 2, kind === 'stone' ? 25 : 23.5, kind === 'stone' ? 23 : kind === 'paddy' ? 25 : 17, deep, 0, LANDMARKS[kind], 1);
    // Opposite, where people go afterwards.
    this.raise(-side as -1 | 1, s - 4, 13.5, 13, 10, 0, (h) => villageShop(h, kind), 1);
    this.gates.push({ side: -side as -1 | 1, from: s - 9, to: s + 1 });
    const front = this.builder(-side as -1 | 1, s);
    this.lay(front, -side as -1 | 1, s - 11, s + 4, PATH[0], 13.4, look.path);

    this.stand(b, side, s - 6, 13);
    if (kind === 'farm') {
      this.stand(b, side, s + 21, 27);
      farmyard(b);
    } else {
      b.thing(kind === 'coastal' ? 'trough' : 'well', 0, 0.04, 0);
      for (let i = rng.int(1, 3); i > 0; i--) b.person(rng.pick(['talk', 'listen', 'idle']), rng.range(-1.7, -1.1) + i * 0.7, 0.04, 1.5, rng.range(-0.8, 0.8) + Math.PI);
      this.stand(b, side, s + 8, 13);
      b.plant(kind === 'alpine' ? 'conifer' : 'oak', 0, 0, 0, rng.range(8, 11));
      for (const e of [-1, 1]) b.thing('bench', e * 2, 0.04, 0.6, 0);
      if (rng.chance(0.8)) b.person('sit_chair_idle', 2.2, 0.04, 0.6, 0);
      if (rng.chance(0.5)) b.person('sit_table_idle', -1.7, 0.04, 0.6, 0);
      plan.bustle.flock(b.point(0.4, 0.06, 3), rng.int(6, 12), rng);
    }
    if (rng.chance(0.8)) {
      // Market day.
      for (let i = 0; i < 3; i++) {
        this.stand(b, side, s - 13 + i * 3.4, 9.4);
        b.thing(`stall:${rng.pick(['b0382a', '2f6b46', '2c5a86', 'd09a2e'])}`, 0, 0.04, 0);
        b.person(rng.pick(['idle_look_around', 'work_table', 'talk']), rng.range(-0.5, 0.5), 0.04, -0.7, 0, rng.pick(b.company.workers));
        for (let k = rng.int(1, 2); k > 0; k--) b.person(rng.pick(['idle', 'talk', 'listen']), rng.range(-1, 1), 0.04, 1.5, Math.PI + rng.range(-0.5, 0.5));
        b.thing(rng.pick(['crate', 'basket', 'box_']), 1.3, 0.04, 0.9, rng() * 6);
      }
      this.stand(b, side, s - 9.5, 9.5);
      b.glow(0, 2.6, 0.8, 0xffbd70, 40);
      plan.yard.murmur.push(b.point(0, 1.3, 0));
    }
    // A stop for the one bus.
    this.stand(b, side, s + 13, 6);
    b.thing('shelter', 0, 0, 0);
    b.thing('shelterglass', 0, 0, 0);
    b.thing('signpost', -2.7, 0, 0.5);
    for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.icon[ICON.bus]!, -2.7 + (turn > 0 ? 0.04 : -0.04), 2.6, 0.5, 0.6, 0.6, turn);
    for (let i = rng.int(1, 3); i > 0; i--) b.person(rng.pick(['idle', 'phone_text', 'sit_chair_idle']), -1.1 + i * 0.6, 0, i === 1 ? -0.36 : 0.35, 0);
    this.gates.push({ side, from: s + 10, to: s + 16 });
  }

  /** Lanes back from the road, with houses on them. */
  private lanes(side: -1 | 1, from: number, to: number, middle: number | null): void {
    const { rng, kind, plan } = this;
    for (let s = from + rng.range(35, 70); s < to - 20; s += rng.range(80, 125)) {
      if (middle !== null && Math.abs(s - middle) < 30) continue;
      if (!this.roomFor(side, s, 8, 84)) continue;
      const b = this.builder(side, s);
      const long = rng.range(58, 82);
      this.lay(b, side, s - 2.3, s + 2.3, 4.7, long, EDGING[kind].lane, 0.045);
      this.gates.push({ side, from: s - 3, to: s + 3 });
      // Keep it open: nobody builds across the lane.
      for (let o = 12; o < long; o += 8) {
        const c = this.stand(b, side, s, o).point(0, 0, 0);
        plan.plots.claim({ x: c.x, z: c.z, hw: 2.4, hd: 4, yaw: b.yaw, open: true }, 8);
      }
      this.parked(b, side, s + rng.pick([-1, 1]) * 3.7, rng.range(12, 30), Math.PI / 2 + (rng.chance(0.5) ? Math.PI : 0));
      for (let o = 24; o < long; o += rng.range(14, 19)) {
        for (const e of [-1, 1]) {
          if (rng.chance(0.2)) continue;
          // Side on to the road, facing the lane.
          this.raise(side, s + e * rng.range(6, 9), o, 11.5, 9, e * side * (Math.PI / 2), HOUSES[kind], 1.4);
        }
      }
      if (rng.chance(0.7)) {
        const person = this.body();
        const a = this.stand(b, side, s, 9).point(0.7, 0.05, 0);
        const c = this.stand(b, side, s, long * 0.6).point(0.7, 0.05, 0);
        plan.bustle.strollers.push({ person, from: a, to: c, at: rng(), dir: 1 });
      }
    }
  }

  /** The houses along the road, each with a gate, a path and a bit of garden. */
  private row(side: -1 | 1, from: number, to: number, middle: number | null): void {
    const { rng, kind } = this;
    const look = EDGING[kind];
    const spread = { alpine: [17, 27], stone: [14, 23], coastal: [11, 18], farm: [30, 52], paddy: [17, 28] }[kind] as [number, number];
    for (let s = from + rng.range(0, 8); s < to;) {
      const step = rng.range(spread[0], spread[1]);
      const at = s + step / 2;
      s += step;
      if (middle !== null && Math.abs(at - middle) < 24) continue;
      const out = rng.range(kind === 'coastal' ? 8.4 : 10.5, kind === 'farm' ? 24 : 15.5);
      const turn = rng.range(-0.09, 0.09);
      const b = this.raise(side, at, out, 12, 9.5, turn, HOUSES[kind], kind === 'coastal' ? 0.5 : 1.6);
      if (!b) continue;
      // From the gate to the door.
      this.lay(b, side, at - 0.65, at + 0.65, PATH[1] - 0.1, out - 0.2, look.path);
      this.gates.push({ side, from: at - 0.9, to: at + 0.9 });
      if (rng.chance(0.55)) {
        // Somewhere to leave the car, through a wider gap in the wall.
        const c = at + rng.pick([-1, 1]) * rng.range(6.2, 7.4);
        this.lay(b, side, c - 1.7, c + 1.7, 4.7, 12.6, look.lane);
        this.gates.push({ side, from: c - 2, to: c + 2 });
        this.parked(b, side, c, rng.range(8.9, 9.6), rng.chance(0.7) ? 0 : Math.PI);
      }
      this.garden(b, side, at, out);
    }
  }

  private garden(b: Builder, side: -1 | 1, s: number, out: number): void {
    const { rng, kind } = this;
    for (let i = rng.int(2, 5); i > 0; i--) {
      this.stand(b, side, s + rng.range(-7.5, 7.5), rng.range(7.8, Math.max(8, out - 1.4)));
      if (rng.chance(0.75)) b.plant('bush', 0, -0.1, 0, rng.range(3, 6.5));
      else if (kind !== 'coastal') b.plant(kind === 'alpine' ? 'conifer' : 'maple', 0, -0.1, 0, rng.range(4.5, 7));
    }
    this.stand(b, side, s + rng.pick([-1, 1]) * rng.range(8, 10), out + rng.range(3, 8), rng.range(-0.3, 0.3));
    const roll = rng();
    if (roll < 0.3) {
      b.thing(`washing:${rng.pick(['b0513f', '3f6f8a', 'c9a23c'])}`, 0, 0, 0);
      if (rng.chance(0.6)) b.person('work_table', 0.6, 0, 0.9, Math.PI);
    } else if (roll < 0.42) for (let i = 0; i < 3; i++) b.thing(`beehive:${rng.pick(['e8e2d0', '9ab0b8', 'd8b45a'])}`, i * 1.1, 0, 0);
    else if (roll < 0.56) b.thing('woodpile', 0, 0, 0, rng.pick([0, Math.PI / 2]));
    else if (roll < 0.7) b.thing(`dog:${rng.pick(['6b4a30', '2a2522', 'c9b28a'])}`, 0, 0, 0, rng() * 6);
    this.stand(b, side, s + 1.25, WALL + 0.12);
    b.thing(`mailbox:${rng.pick(['a02a20', '2a4a70', '3a5a3a', '222426'])}`, 0, 0, 0, Math.PI);
    if (rng.chance(0.28)) {
      this.stand(b, side, s + rng.range(-3, 3), rng.range(8, Math.max(8.2, out - 1.5)));
      b.person(rng.pick(['idle', 'phone_talk', 'work_table', 'talk', 'newspaper']), 0, 0, 0, rng.range(-1.5, 1.5), rng.chance(0.4) ? b.company.workers[0] : undefined);
    }
  }

  private parked(b: Builder, side: -1 | 1, s: number, out: number, turn: number): void {
    const { rng, plan } = this;
    this.stand(b, side, s, out);
    if (!plan.plots.free(b.x, b.z)) return;
    const name: CarName = rng.pick(['hatch', 'hatch_small', 'pickup', 'suv', 'hatch_small', 'van', 'sedan'] as const);
    plan.yard.cars.push({
      name, x: b.x, y: b.y + 0.04, z: b.z, yaw: b.yaw + turn, colour: rgb(rng.pick(ROAD_COLOURS)),
      lamps: plan.night > 0.3 && rng.chance(0.12) ? LAMPS.parked : LAMPS.off, rolled: 0,
    });
  }

  /** Houses further off, wherever there is room for one, and what stands about. */
  private behind(side: -1 | 1, from: number, to: number): void {
    const { rng, kind } = this;
    const many = { alpine: 6, stone: 5, coastal: 8, farm: 2, paddy: 5 }[kind];
    for (let i = ((to - from) / 100) * many; i > 0; i--) {
      this.raise(side, rng.range(from, to), rng.range(27, 88), 12, 10, rng.range(-0.8, 0.8), HOUSES[kind], 2);
    }
    if (kind === 'farm' || kind === 'alpine') {
      for (let i = ((to - from) / 100) * (kind === 'farm' ? 1.4 : 0.6); i > 0; i--) {
        this.raise(side, rng.range(from, to), rng.range(30, 70), 13, 20, rng.pick([0, 0.3, -0.4, Math.PI / 2]), (b) => {
          barn(b);
          if (rng.chance(0.6)) b.thing('silo', 9.5, 0, -6, 0, 0.7);
          for (let k = rng.int(0, 7); k > 0; k--) b.thing('bale', -8.5 + (k % 3) * 1.35, 0, rng.range(-9, 2), rng() * 0.6);
        }, 3);
      }
    }
  }

  /** The path, the wall between it and the road, lamps, and people on foot. */
  private edge(side: -1 | 1, from: number, to: number): void {
    const { rng, kind, plan } = this;
    const look = EDGING[kind];
    const own = plan.kerbs.ours(side, from, to).flatMap((o) => Array.from(
      { length: Math.ceil((o.to - o.from) / 60) }, (_, i) => ({ s: o.from + i * 60, end: Math.min(o.to, o.from + (i + 1) * 60) }),
    ));
    for (const { s, end } of own) {
      const b = this.builder(side, s);
      this.lay(b, side, s, end, PATH[0], PATH[1], look.path, 0.035);
      for (let x = s + look.long / 2; x < end; x += look.long) {
        if (this.gates.some((g) => g.side === side && x + look.long / 2 > g.from && x - look.long / 2 < g.to)) continue;
        this.stand(b, side, x, WALL);
        b.thing(look.thing, 0, -0.04, 0, Math.PI);
        // Something growing over it.
        if (kind !== 'farm' && rng.chance(0.2)) b.plant('bush', rng.range(-1, 1), -0.1, -2.4, rng.range(3, 5));
      }
      const walks = between(s, end, plan.kerbs.corners).filter((w) => w.to - w.from > 12);
      for (let i = walks.length ? ((end - s) / 100) * 4 : 0; i > 0; i--) {
        const walk = rng.pick(walks);
        plan.bustle.walkers.push({
          person: this.body(), side, out: rng.range(PATH[0] + 0.3, PATH[1] - 0.3), s: rng.range(walk.from, walk.to), from: walk.from, to: walk.to, dir: rng.chance(0.5) ? 1 : -1, lift: 0.04,
        });
      }
    }
    const b = this.builder(side, from);
    for (let s = from + (side > 0 ? 12 : 34); s < to; s += 44) {
      if (this.gates.some((g) => g.side === side && s > g.from - 0.4 && s < g.to + 0.4)) continue;
      this.stand(b, side, s, WALL + 0.3);
      if (!plan.plots.free(b.x, b.z)) continue;
      b.thing('lampold', 0, 0, 0);
      const head = b.point(0, 5.6, 3.4);
      plan.yard.lamps.push(head);
      plan.yard.glows.push({ at: head, tint: lampTint(0.62), down: true });
    }
  }

  private body(): Person {
    const { rng, kind } = this;
    return {
      who: rng.pick(COMPANY[kind].everyone), pose: rng.chance(0.5) ? 'walk' : 'stroll', x: 0, y: 0, z: 0, yaw: 0,
      tall: rng.range(0.92, 1.05), phase: rng.range(0, 60), shade: rng(),
    };
  }

  /** Telegraph poles, and the wires between them. */
  private poles(side: -1 | 1, from: number, to: number): void {
    let last: THREE.Vector3[] | null = null;
    for (let s = from + 8; s < to; s += 37) {
      const b = this.builder(side, s);
      this.stand(b, side, s, 7.7);
      b.thing('pole', 0, 0, 0, Math.PI / 2);
      const tops = [-0.8, -0.4, 0.4, 0.8].map((x) => b.point(0.08, 7.14, x));
      if (last) {
        const w = b.at(0, 0, 0, 0).paint(plain(0x17181a, 1.2));
        tops.forEach((top, k) => {
          const from_ = last![k]!;
          const sag = (t: number): number => from_.y + (top.y - from_.y) * t - 2.6 * t * (1 - t);
          for (let i = 0; i < 8; i++) {
            const [t, u] = [i / 8, (i + 1) / 8];
            w.bar(from_.x + (top.x - from_.x) * t, sag(t), from_.z + (top.z - from_.z) * t, from_.x + (top.x - from_.x) * u, sag(u), from_.z + (top.z - from_.z) * u, 0.022);
          }
        });
      }
      last = tops;
    }
  }
}

export function buildVillage(plan: VillagePlan, quarter: Quarter<Village>): void {
  new VillageBuilder(plan, quarter).build();
}
