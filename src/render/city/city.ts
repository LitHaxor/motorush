// Laying out a city along the road.
//
// Everything is measured outward from the edge of the tarmac, wherever that has
// got to: first the margin a rider can use, which stays empty; then a lane of
// parked cars, café terraces, trees and bus stops; then the kerb and the
// pavement; then the buildings. Side streets are cut through between the blocks,
// a back street runs behind them with its own traffic, and beyond that stands
// enough skyline that you never see out to a field.

import * as THREE from 'three';
import { CITY } from '../../sim/config';
import { ROUNDABOUT } from '../../sim/roundabout';
import type { Ring, Site, Track } from '../../sim/track';
import type { Rng } from '../../sim/types';
import { ROAD_COLOURS } from '../carmodel';
import type { Ground } from '../ground';
import { between } from '../roadmesh';
import { chordBow, islandDepth, maxChordLength } from '../siting';
import { Bucket, Builder, type Yard } from './builder';
import { backdrop, PLOTS, RECIPES, type Lot, type Trade } from './buildings';
import type { Bustle } from './bustle';
import { LAMPS, type CarName, type TownCar } from './cars';
import type { Person } from './crowd';
import { COMPANY, type District, type Quarter } from './districts';
import { KERB, LIFT, REACHED, type Kerbs, type Stretch } from './kerbs';
import type { Plots } from './plots';
import type { Paint, Shape } from './shape';
import { lampBanners, namePlates, slungBanner } from './dressing';
import { PENNANT, STREETS } from './hoardings';
import { ICON, SIGNS } from './signs';
import { paint, plain, rgb, shade, type Rgb } from './skins';

/** Offsets from the edge of the tarmac. A bike can get as far as REACHED. */
const LINE = CITY.buildingSetback;
const LANE = REACHED + 0.12;
const POST = KERB + 0.27;
/** Middle of a car parked at the kerb. */
const BAY = KERB - 1.12;

const STREET = 13;
const ROADWAY = 4;
/** Where the street behind runs, and how wide it is. */
const BEHIND = LINE + 54;

const PUDDLE = plain(0x15171a, 0.1);
const PAINT_LINE = plain(0xcfccc2, 1.5);
const TACTILE = paint('slabs', 0xc9a94a);
const STONE = paint('concrete', 0xa9a59a);

export interface CityPlan {
  track: Track;
  ground: Ground;
  plots: Plots;
  kerbs: Kerbs;
  yard: Yard;
  bustle: Bustle;
  rng: Rng;
  crossings: readonly { s: number }[];
  /** 0 by day to 1. Who is out, and whose lights are on. */
  night: number;
  /** What it is all built into, a block to each. */
  buckets: Bucket[];
  cars: { has(name: CarName): boolean };
}

const PAVING: Record<District, { slab: Paint; lane: Paint; lamp: string; reach: number; yard: Paint }> = {
  downtown: { slab: paint('granite', 0x8c8b87, { rough: 1.2 }), lane: paint('setts', 0x6f6c66), lamp: 'lamp', reach: 4.7, yard: paint('concrete', 0x8b8880) },
  brick: { slab: paint('slabs', 0x9c958a), lane: paint('tarmac', 0x4b4a48), lamp: 'lamp', reach: 4.7, yard: paint('tarmac', 0x55524e) },
  terrace: { slab: paint('slabs', 0xb3a892), lane: paint('setts', 0x837c70), lamp: 'lampold', reach: 3.4, yard: paint('setts', 0x7d766a) },
  neon: { slab: paint('slabs', 0x77736f), lane: paint('tarmac', 0x3c3b3d), lamp: 'lamp', reach: 4.7, yard: paint('tarmac', 0x444244) },
  port: { slab: paint('concrete', 0x989389), lane: paint('concrete', 0x7e7a72), lamp: 'lamp', reach: 4.7, yard: paint('concrete', 0x86827a) },
  modern: { slab: paint('slabs', 0xb5b0a6), lane: paint('setts', 0x8b8780), lamp: 'lamp', reach: 4.7, yard: paint('slabs', 0x9d9a92) },
};

/** What fills the kerbside, and how much of each. */
const KERBSIDE: Record<District, Record<'cars' | 'tree' | 'terrace' | 'bus' | 'market' | 'scooters' | 'bikes' | 'loading' | 'seats', number>> = {
  downtown: { cars: 5, tree: 3, terrace: 1.6, bus: 1.2, market: 0, scooters: 0.8, bikes: 1, loading: 1, seats: 1.6 },
  brick: { cars: 6, tree: 1.6, terrace: 1.4, bus: 0.8, market: 0.7, scooters: 0.8, bikes: 1, loading: 1.8, seats: 0.8 },
  terrace: { cars: 4.6, tree: 2.6, terrace: 3, bus: 0.8, market: 1.5, scooters: 1.4, bikes: 1.2, loading: 0.8, seats: 1 },
  neon: { cars: 5, tree: 0.8, terrace: 1.8, bus: 0.7, market: 1.5, scooters: 2.2, bikes: 0.4, loading: 0.9, seats: 0.6 },
  port: { cars: 5, tree: 0.2, terrace: 0.4, bus: 0.6, market: 0.3, scooters: 0.4, bikes: 0.4, loading: 4, seats: 0.2 },
  modern: { cars: 4.4, tree: 3.4, terrace: 1.6, bus: 1, market: 0.4, scooters: 0.7, bikes: 1.8, loading: 0.7, seats: 1.6 },
};

/** A distance out from the tarmac, or one that changes along the road. */
type Out = number | ((s: number) => number);
const outAt = (o: Out, s: number): number => (typeof o === 'number' ? o : o(s));

/** The end of the first crossing that anything between here and there would be on. */
function nextTo(zebras: readonly number[], from: number, to: number): number | null {
  for (const c of zebras) if (to > c - 4 && from < c + CITY.crossingLength + 4) return c + CITY.crossingLength + 4;
  return null;
}

/** A plot along the street, and what is in it. */
interface Let { s: number; w: number; trade: Trade; forecourt: number }

/** Great screens to a district. Any more and it is another sort of city. */
const SCREENS: Partial<Record<District, number>> = { downtown: 2, neon: 1 };

class CityBuilder {
  private readonly rng: Rng;
  private readonly track: Track;
  private readonly yard: Yard;
  private readonly kind: District;
  /** Stretches cut out of each side of the street, for a side street. */
  /** Which of the streets there are this is. */
  private readonly name: number;
  private screens: number;
  /** Where the last screen went up. */
  private lit = -Infinity;
  private readonly cuts: { side: -1 | 1; from: number; to: number }[] = [];
  private readonly p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

  constructor(private readonly plan: CityPlan, private readonly quarter: Quarter<District>) {
    this.rng = plan.rng;
    this.track = plan.track;
    this.yard = plan.yard;
    this.kind = quarter.kind;
    this.name = this.rng.int(0, STREETS.length - 1);
    this.screens = SCREENS[this.kind] ?? 0;
  }

  private bucket = new Bucket();

  private nextBucket(): void {
    this.bucket = new Bucket();
    this.plan.buckets.push(this.bucket);
  }

  private builder(): Builder {
    return new Builder(this.yard, this.rng, COMPANY[this.kind], this.bucket);
  }

  /**
   * Stand at a point beside the road, facing it. `out` is from the tarmac's
   * edge; after this, +z is toward the road and `out` shrinks along it.
   */
  private stand(b: Builder, side: -1 | 1, s: number, out: number, lift = 0): Builder {
    const p = this.track.toWorld(s, side * (this.track.edgeAt(s, side) + out), this.p);
    return b.at(p.x, p.y + lift, p.z, p.heading - (side * Math.PI) / 2);
  }

  build(): void {
    const { from, to } = this.quarter;
    // The awkward plots first: round the roundabouts, and down the streets that
    // come in from the side. The rows along the race fit themselves in after.
    for (const site of this.track.sites) if (site.feature.at > from && site.feature.at < to) this.round(site);
    for (const side of [-1, 1] as const) {
      for (const own of this.plan.kerbs.ours(side, from, to)) this.sideOf(side, own.from, own.to);
      // The pavement by a roundabout is laid already, and wants a street behind it.
      for (const other of this.plan.kerbs.others(side, from, to)) this.frontage(this.builder(), side, other.from, other.to);
    }
    for (const { s } of this.plan.crossings) {
      if (s < from + 1 || s + CITY.crossingLength > to - 1) continue;
      for (const side of [-1, 1] as const) if (!this.inBay(side, s)) this.waiting(side, s);
    }
    this.islands(from, to);
    this.lamps(from, to);
    this.overhead(from, to);
  }

  /** Whether a crossing here has parked cars either side of it to build out past. */
  private inBay(side: -1 | 1, c: number): boolean {
    const { kerbs } = this.plan;
    return kerbs.open(side, c - 3.6) === 1 && kerbs.open(side, c + CITY.crossingLength + 3.6) === 1;
  }

  private sideOf(side: -1 | 1, from: number, to: number): void {
    const { rng } = this;
    let s = from;
    while (s < to - 1) {
      this.nextBucket();
      let end = Math.min(to, s + rng.range(64, 108));
      if (to - end < 34) end = to;
      const cut = end < to && this.opens(side, end);
      if (!cut && end < to) end = Math.min(to, end + 1);
      this.block(side, s, end);
      if (cut) this.street(side, end, end + STREET);
      s = end + (cut ? STREET : 0);
    }
  }

  /** Whether there is somewhere for a side street of our own to go from here. */
  private opens(side: -1 | 1, s: number): boolean {
    const { track, plan } = this;
    const mid = s + STREET / 2;
    if (plan.kerbs.open(side, s - 8) < 1 || plan.kerbs.open(side, s + STREET + 8) < 1) return false;
    for (let out = 8; out <= BEHIND; out += 9) {
      if (!this.reaches(side, mid, out + 8) || track.clearance(mid, side * (track.edgeAt(mid, side) + out)) < 22) return false;
    }
    return true;
  }

  /** Whether the ground this far out still belongs to this bit of road. */
  private reaches(side: -1 | 1, s: number, out: number): boolean {
    return this.track.edgeAt(s, side) + out < this.track.ownGround(s, side);
  }

  // --------------------------------------------------------------- the ground

  /** How many pieces to lay a stretch in. Corners are cut finely enough to be round. */
  private pieces(from: number, to: number, every: number): number {
    const sharpest = Math.max(...[0, 0.25, 0.5, 0.75, 1].map((t) => Math.abs(this.track.curvatureAt(from + (to - from) * t))));
    return Math.max(1, Math.ceil((to - from) / (sharpest > 0.004 ? Math.min(2, every) : every)));
  }

  /** A strip of ground along the road, between two distances out from it. */
  private pave(s: Shape, side: -1 | 1, from: number, to: number, near: Out, far: Out, lift: number, p: Paint, every = 6): void {
    const { track } = this;
    s.at(0, 0, 0).paint(p);
    const n = this.pieces(from, to, every);
    let last: [number, number] | null = null;
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      const edge = track.edgeAt(d, side);
      // On the inside of a corner the lines out from the road all meet at its
      // middle. Stop short of that.
      const inward = -side * track.curvatureAt(d);
      const limit = inward > 0 ? 0.86 / inward - edge : Infinity;
      const b = Math.min(limit, outAt(far, d));
      const a = Math.min(b, outAt(near, d));
      const row = [a, b].map((o) => {
        const w = track.toWorld(d, side * (edge + o), this.p);
        return s.corner(w.x, w.y + lift, w.z, 0, 1, 0, o, d);
      }) as [number, number];
      if (last) {
        const [q, r, t, u] = side > 0 ? [last[0], last[1], row[1], row[0]] : [last[1], last[0], row[0], row[1]];
        s.tri(q, r, t);
        s.tri(q, t, u);
      }
      last = row;
    }
  }

  /** A kerb face along the road, looking at it, and the stone on top. */
  private kerb(s: Shape, side: -1 | 1, from: number, to: number, out: Out, low: number, high: number, every = 6): void {
    const { track } = this;
    const n = this.pieces(from, to, every);
    s.at(0, 0, 0).paint(STONE);
    let last: number | null = null;
    for (let i = 0; i <= n; i++) {
      const d = from + ((to - from) * i) / n;
      const p = track.toWorld(d, side * (track.edgeAt(d, side) + outAt(out, d)), this.p);
      const nx = -side * Math.cos(p.heading);
      const nz = side * Math.sin(p.heading);
      const a = s.corner(p.x, p.y + low, p.z, nx, 0, nz, d, 0);
      s.corner(p.x, p.y + high, p.z, nx, 0, nz, d, high - low);
      if (last !== null) {
        if (side > 0) {
          s.tri(last, last + 1, a);
          s.tri(a, last + 1, a + 1);
        } else {
          s.tri(last, a, last + 1);
          s.tri(a, a + 1, last + 1);
        }
      }
      last = a;
    }
    this.pave(s, side, from, to, out, (d) => outAt(out, d) + 0.2, high + 0.002, STONE, every);
  }

  // ----------------------------------------------------------------- a block

  private block(side: -1 | 1, from: number, to: number): void {
    const { rng, kind, track, plan } = this;
    const look = PAVING[kind];
    const b = this.builder();
    const g = b.solid;
    const { kerbs } = plan;
    const kerbAt = (d: number): number => kerbs.out(side, d);
    // The margin beside the tarmac, the lane beyond it, and the pavement, each
    // giving way to the next where the kerb comes out to the road.
    // All cut at the same places, or there are slivers between them where it bends.
    const every = kerbs.bays(side, from, to)[0]?.to === to && kerbs.open(side, from) === 1 ? 6 : 2;
    this.pave(g, side, from, to, 0.02, (d) => Math.min(LANE, kerbAt(d)), 0.024, paint('tarmac', kind === 'port' ? 0x605d58 : 0x4a4947), every);
    this.pave(g, side, from, to, LANE, kerbAt, 0.026, look.lane, every);
    this.kerb(g, side, from, to, kerbAt, -0.04, LIFT, every);
    this.pave(g, side, from, to, (d) => kerbAt(d) + 0.2, LINE + 0.4, LIFT, look.slab, every);
    for (const bay of kerbs.bays(side, from, to)) this.pave(g, side, bay.from, bay.to, LANE - 0.16, LANE, 0.03, PAINT_LINE);

    const lots = this.frontage(b, side, from, to);
    const zebras = plan.crossings.map((c) => c.s).filter((c) => c > from + 1 && c + CITY.crossingLength < to - 1);
    // Out in the open the pavement comes out to meet it. By a junction it has
    // already, and the lights are the junction's: see `waiting`.
    for (const c of zebras) if (this.inBay(side, c)) this.zebra(b, side, c - 3.4, c + CITY.crossingLength + 3.4, c);
    for (const bay of kerbs.bays(side, from, to)) if (bay.to - bay.from > 12) this.kerbside(b, side, bay.from, bay.to, lots, zebras);
    this.oddments(b, side, from, to, zebras);
    this.trees(b, side, from, to, zebras);
    this.passersby(b, side, from, to);
    this.rear(side, from, to);
  }

  /** The buildings along a stretch of street, wherever there is room for one. */
  private frontage(b: Builder, side: -1 | 1, from: number, to: number): Let[] {
    const { rng, kind, track, plan } = this;
    const look = PAVING[kind];
    const rule = PLOTS[kind];
    const lots: Let[] = [];
    let s = from + 0.4;
    while (s < to - 4) {
      // The bend as it is at the building line: round the outside of a corner
      // that is a good deal gentler than down the middle, and longer.
      // The sharpest of it, where it is still tightening.
      const curve = [0, 7, 14, 21].map((d) => track.curvatureAt(s + d)).reduce((a, c) => (Math.abs(c) > Math.abs(a) ? c : a));
      const round = 1 + side * curve * (track.edgeAt(s, side) + LINE);
      if (round < 0.6) {
        // The inside of a corner is all pavement.
        s += 4;
        continue;
      }
      const bend = curve / round;
      const most = maxChordLength(bend, 0.4);
      let w = Math.min(most, rng.range(rule.wide[0], rule.wide[1]));
      const left = (to - 0.4 - s) * round;
      if (left - w < rule.wide[0] * 0.8) w = Math.min(left, most * 1.15, rule.wide[1] * 1.35);
      if (w < 5) break;
      const trade = rule.trade(rng);
      // Room for tables out in front.
      const seats = trade === 'cafe' || trade === 'dinner';
      // ...or for whatever is being loaded, at the docks, or a few flower beds.
      const forecourt = kind === 'port' || (kind === 'modern' && trade === 'none') ? rng.range(1.5, 2.6) : seats ? rng.pick([3.1, 3.4, 2.9, 0]) : rng.chance(0.12) ? rng.range(1, 2.5) : rng.range(0, 0.25);
      const d = rng.range(rule.deep[0], rule.deep[1]);
      const mid = s + w / 2 / round;
      const bow = chordBow(w, bend);
      // By a roundabout the road narrows as it goes along. A straight front is set
      // back for wherever along it the road is widest.
      const swell = Math.max(...[0, 0.25, 0.5, 0.75, 1].map((t) => track.edgeAt(s + (t * w) / round, side))) - track.edgeAt(mid, side);
      const out = LINE + forecourt + bow + swell;
      const c = track.toWorld(mid, side * (track.edgeAt(mid, side) + out + d / 2), this.p);
      const plot = { x: c.x, z: c.z, hw: w / 2, hd: d / 2, yaw: c.heading - (side * Math.PI) / 2 };
      if (!plan.plots.clear(plot, CITY.walkway[1] + 0.2) || !plan.plots.claim(plot, 1.3)) {
        // Somebody has it, or it is in the next street. Step along a little.
        s += 5 / round;
        continue;
      }
      const end = s + w / round;
      const y = Math.max(track.sampleAt(s).y, track.sampleAt(end).y);
      const corner = side > 0
        ? (s < from + 1 ? 1 : end > to - 1 ? -1 : 0) : (s < from + 1 ? -1 : end > to - 1 ? 1 : 0);
      this.stand(b, side, mid, out);
      b.at(b.x, y + LIFT, b.z, b.yaw);
      b.oncoming = side;
      // Down to the ground at the low end of the hill.
      b.paint(paint('concrete', 0x77736b)).box(0, -2.2, -d / 2, w - 0.02, 2.2, d - 0.02);
      if (forecourt > 0.3) b.paint(look.slab).box(0, -0.4, forecourt / 2, w, 0.405, forecourt + 0.3);
      const big = this.screens > 0 && w > 12 && Math.abs(mid - this.lit) > 110 && rng.chance(0.4);
      if (big) {
        this.screens--;
        this.lit = mid;
      }
      RECIPES[kind](b, { w: w - 0.06, d, corner: corner as Lot['corner'], trade, forecourt, screen: big });
      b.oncoming = 0;
      if (seats && forecourt > 2) this.tables(b, w, forecourt);
      lots.push({ s, w: w / round, trade, forecourt });
      s = end;
      // Now and then a way through between two buildings.
      if (rng.chance(0.16) && to - s > 30 && Math.abs(bend) < 0.004) {
        this.alley(b, side, s, 3.6);
        s += 3.6;
      }
    }
    return lots;
  }

  private alley(b: Builder, side: -1 | 1, s: number, w: number): void {
    const { rng } = this;
    this.stand(b, side, s + w / 2, LINE + 3, 0.05);
    for (let i = 0; i < rng.int(2, 5); i++) b.thing(rng.pick(['trashbag', 'can', 'box_', 'crate']), rng.range(-1.2, 1.2), 0, -i * 1.6, rng() * 6);
    b.thing(`skip:${rng.pick(['2f5b43', '34526e', '6b3a2a'])}`, 0.55, 0, -9, Math.PI / 2);
    b.thing('walllamp', -w / 2 + 0.05, 3.1, -4, Math.PI / 2);
    b.glow(0, 3, -4, 0xffb060, 26);
    if (rng.chance(0.6)) b.smoke(rng.range(-0.8, 0.8), 0.1, -6, 'steam');
    if (rng.chance(0.5)) b.person('idle_look_around', -1.1, 0, -1.2, Math.PI / 2);
    b.thing('bulbs', 0, 3.6, -1, 0, [w / 8, 1, 1]);
  }

  /** Tables, chairs, parasols, and people making an afternoon of it. */
  private tables(b: Builder, w: number, deep: number): void {
    const { rng } = this;
    const hue = rng.pick(['c8bfa8', '8e2f24', '2c5b41', 'd9cfb8', '24405f', 'c99a3b']);
    const n = Math.max(1, Math.floor((w - 1.4) / 2.05));
    const row = deep * 0.56;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.7 + ((i + 0.5) * (w - 1.4)) / n;
      // A way through to the door.
      if (Math.abs(x) < 0.8 && n > 2) continue;
      this.table(b, x, row + rng.range(-0.12, 0.12), rng.range(-0.3, 0.3));
      if (i % 2 === 0 && deep > 2.6) b.thing(`parasol:${hue}`, x + 1, 0, row, rng() * 0.6);
    }
    // Something green at either end, and a board with the day's dishes on it.
    for (const x of [-w / 2 + 0.75, w / 2 - 0.75]) {
      b.thing('box:3b3f3a', x, 0, deep - 0.35);
      for (const dx of [-0.35, 0, 0.35]) b.plant('bush', x + dx, 0.38, deep - 0.35, rng.range(3.4, 4.6));
    }
    b.thing('chalkboard', rng.range(-0.6, 0.6), 0, deep - 0.2, rng.range(-0.4, 0.4), 0.72);
    for (let x = -w / 2; x < w / 2 - 3; x += 8) b.thing('bulbs', Math.min(x + 4, w / 2 - 4), 3.35, deep - 0.15, 0, [Math.min(1, w / 8), 1, 1]);
    b.glow(0, 2.9, deep * 0.6, 0xffb566, 46);
    // Whoever is waiting on them.
    b.person(rng.pick(['idle_look_around', 'work_table', 'listen']), rng.range(-w / 3, w / 3), 0, 0.7, rng.range(-1, 1), b.company.workers[0]);
    this.yard.murmur.push(b.point(0, 1.2, deep / 2));
  }

  private table(b: Builder, x: number, z: number, turn: number): void {
    const { rng } = this;
    const round = rng.chance(0.4);
    b.thing(round ? 'roundtable' : 'cafetable', x, 0, z, turn, round ? 0.86 : 1);
    const seats = rng.int(2, 3);
    let taken = 0;
    for (let k = 0; k < seats; k++) {
      const a = turn + (k * Math.PI * 2) / seats + (seats === 2 ? Math.PI / 2 : 0.5);
      const cx = x + Math.sin(a) * 0.68;
      const cz = z + Math.cos(a) * 0.68;
      b.thing('cafechair', cx, 0, cz, a + Math.PI);
      if (rng.chance(0.72)) {
        // Sat down, the hips are over the middle of the chair.
        b.person(rng.pick(['sit_table_idle', 'sit_table_idle', 'sit_chair_idle']), cx + Math.sin(a) * 0.02, 0, cz + Math.cos(a) * 0.02, a + Math.PI);
        taken++;
      }
    }
    if (taken) b.thing('clutter', x, round ? 0.66 : 0.735, z, rng() * 6);
  }

  // -------------------------------------------------------------- the kerbside

  private car(b: Builder, name: CarName, z: number, x: number, turn: number, lamps: number, hue = this.rng.pick(ROAD_COLOURS)): void {
    const p = b.point(x, 0, z);
    const car: TownCar = { name, x: p.x, y: p.y, z: p.z, yaw: b.yaw + turn, colour: rgb(hue), lamps, rolled: this.rng.range(0, 3) };
    this.yard.cars.push(car);
  }

  private anyCar(): CarName {
    return this.rng.pick(['sedan', 'suv', 'hatch', 'hatch_small', 'sedan', 'hatch', 'suv', 'pickup', 'van'] as const);
  }

  /** Pavement built out into the parking lane, level with the rest of it. */
  private buildOut(b: Builder, side: -1 | 1, from: number, to: number): void {
    const { kind } = this;
    this.pave(b.solid, side, from, to, LANE + 0.16, KERB + 0.24, LIFT, PAVING[kind].slab, 5);
    this.kerb(b.solid, side, from, to, LANE + 0.02, -0.02, LIFT);
    for (const s of [from, to]) {
      this.stand(b, side, s, (LANE + KERB) / 2);
      b.paint(STONE).box(0, -0.02, 0, 0.12, LIFT + 0.02, KERB - LANE);
    }
  }

  private kerbside(b: Builder, side: -1 | 1, from: number, to: number, lots: readonly Let[], zebras: readonly number[]): void {
    const { rng, kind, plan } = this;
    const shares = KERBSIDE[kind];
    const names = Object.keys(shares) as (keyof typeof shares)[];
    const total = names.reduce((a, n) => a + shares[n], 0);
    const roll = (): keyof typeof shares => {
      let r = rng() * total;
      for (const n of names) {
        r -= shares[n];
        if (r <= 0) return n;
      }
      return 'cars';
    };
    const taken = (a: number, z: number): number | null => nextTo(zebras, a, z);

    let s = from + 1;
    let last = '';
    while (s < to - 5) {
      const skip = taken(s, s + 6);
      if (skip !== null) {
        s = skip;
        continue;
      }
      let what = roll();
      if (what === last && what !== 'cars') what = 'cars';
      // Nothing you cannot see over in front of a sign.
      const low = plan.kerbs.hides(side, s + 8);
      if (low && what !== 'scooters' && what !== 'bikes') what = 'cars';
      last = what;
      const lot = lots.find((l) => s >= l.s && s < l.s + l.w);
      if (what === 'terrace' && !(lot && (lot.trade === 'cafe' || lot.trade === 'dinner' || lot.trade === 'bar')) && rng.chance(0.5)) what = 'seats';
      const room = (len: number): number => {
        const next = taken(s, s + len);
        return Math.min(to - 1 - s, next === null ? len : zebras.find((c) => c > s)! - 4 - s);
      };
      if (what === 'cars') {
        const count = rng.int(2, 6);
        for (let i = 0; i < count; i++) {
          const name = low ? rng.pick(['sedan', 'hatch', 'hatch_small'] as const) : this.anyCar();
          const long = name === 'van' || name === 'pickup' ? 6.7 : 5.75;
          if (room(long) < long) break;
          if (rng.chance(0.88)) this.park(b, side, s + long / 2, name);
          this.stand(b, side, s, (LANE + KERB) / 2, 0.034);
          b.paint(PAINT_LINE).sheet([-0.05, 0, 1.02], [0.05, 0, 1.02], [0.05, 0, -1.02], [-0.05, 0, -1.02]);
          s += long;
        }
        s += 0.4;
      } else if (what === 'loading') {
        const long = room(11);
        if (long < 9) {
          s += 6;
          continue;
        }
        this.park(b, side, s + 5, plan.cars.has('truck') && rng.chance(0.55) ? 'truck' : 'van', LAMPS.hazards);
        // What has come off it, stacked at the tail and out of people's way.
        this.stand(b, side, s + 10, BAY, 0.028);
        b.thing('pallets', 0, 0, 0.1, rng() * 0.4);
        for (let i = 0; i < 4; i++) b.thing('box_', rng.range(-0.8, 0.8), i > 1 ? 0 : 0.92, rng.range(-0.3, 0.3), rng() * 6, 1.2);
        b.person('idle_look_around', -1, 0, -0.75, rng.range(1, 2), b.company.workers.at(-1));
        s += long;
      } else if (what === 'scooters') {
        const long = Math.min(room(7), rng.range(4.5, 7));
        for (let x = 0.7; x < long - 0.4; x += 0.92) {
          if (rng.chance(0.15)) continue;
          this.stand(b, side, s + x, BAY + 0.15, 0.028);
          b.thing(`scooter:${rng.pick(['a8322a', 'd8cdb0', '2f5a4a', '2b2f36', '6f9aa8', 'c98a2a', 'e4e2dc'])}`, 0, 0, 0, Math.PI + rng.range(-0.12, 0.12));
        }
        s += Math.max(2, long);
      } else {
        const want = { tree: 5.4, terrace: rng.range(8, 12), bus: 12, market: rng.range(13, 23), bikes: 6, seats: 8 }[what];
        const long = room(want);
        if (long < Math.min(want, 5.2)) {
          s += Math.max(3, long);
          continue;
        }
        this.buildOut(b, side, s, s + long);
        this[what](b, side, s, long);
        s += long;
      }
    }

  }

  /** Small things along the edge of the pavement, and in the road by it. */
  private oddments(b: Builder, side: -1 | 1, from: number, to: number, zebras: readonly number[]): void {
    const { rng, kind } = this;
    const taken = (a: number, z: number): number | null => nextTo(zebras, a, z);
    for (let x = from + rng.range(3, 9); x < to - 3; x += rng.range(7, 15)) {
      if (taken(x - 0.5, x + 0.5) !== null) continue;
      this.stand(b, side, x, POST, LIFT);
      const thing = rng();
      if (thing < 0.2) b.thing('hydrant', 0, 0, 0, rng() * 6);
      else if (thing < 0.36) b.thing('bin', 0, 0, 0);
      else if (thing < 0.58) b.thing('meter', 0, 0, 0, Math.PI);
      else if (thing < 0.72) {
        b.thing('signpost', 0, 0, 0);
        const icon = rng.pick([ICON.parking, ICON.noEntry, ICON.fifty, ICON.oneWay, ICON.taxi, ICON.charge, ICON.info]);
        // Signs face the traffic, not the pavement.
        for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.icon[icon]!, turn > 0 ? 0.04 : -0.04, 2.55, 0, 0.58, 0.58, turn);
      } else if (thing < 0.86) {
        for (const [i, hue] of ['9a2a22', '2a5a8a', 'c79a2a'].slice(0, rng.int(1, 3)).entries()) b.thing(`newsbox:${hue}`, i * 0.52, 0, 0, Math.PI);
      } else b.thing(rng.pick(['cabinet', 'cabinet2']), 0, 0, 0, Math.PI);
    }
    for (let i = 0; i < 3; i++) {
      const at = rng.range(from + 3, to - 3);
      if (this.plan.kerbs.open(side, at) < 1) continue;
      this.stand(b, side, at, rng.range(1.2, 3.6), 0.005);
      b.thing('manhole', 0, -0.035, 0, rng() * 6);
      if (kind !== 'modern' && rng.chance(0.3)) b.smoke(0, 0.05, 0, 'steam');
    }
    for (let i = rng.int(1, 3); i > 0; i--) {
      const at = rng.range(from + 5, to - 5);
      if (this.plan.kerbs.open(side, at) < 1) continue;
      this.stand(b, side, at, rng.range(1.4, REACHED - 0.7), 0.031);
      this.puddle(b, 0, 0, rng.range(0.8, 2.6), rng.range(0.3, 0.75));
    }
    // Gullies in the gutter.
    b.paint(plain(0x17181a, 1, 0.5));
    for (let x = from + 6; x < to; x += 19) {
      if (this.plan.kerbs.open(side, x) < 1) continue;
      this.stand(b, side, x, KERB - 0.24, 0.03);
      b.solid.paint(plain(0x141517, 1, 0.5)).sheet([-0.26, 0, 0.18], [0.26, 0, 0.18], [0.26, 0, -0.18], [-0.26, 0, -0.18]);
    }
  }

  /** Where the kerb is out to the road there is room for a tree, and posts to keep cars off it. */
  private trees(b: Builder, side: -1 | 1, from: number, to: number, zebras: readonly number[]): void {
    const { rng, plan, track } = this;
    for (let s = from + 3; s < to - 6; s += rng.range(6.5, 9)) {
      if (plan.kerbs.open(side, s) > 0 || plan.kerbs.open(side, s + 5) > 0 || nextTo(zebras, s, s + 5) !== null) continue;
      if (plan.kerbs.hides(side, s) || Math.abs(track.curvatureAt(s)) > 0.008) {
        for (const x of [0, 2.1, 4.2]) {
          this.stand(b, side, s + x, LANE + 0.3, LIFT);
          b.thing('bollard', 0, 0, 0);
        }
      } else if (rng.chance(0.3)) this.bikes(b, side, s, 5);
      else this.tree(b, side, s, 5);
    }
  }

  private park(b: Builder, side: -1 | 1, s: number, name: CarName, lamps?: number): void {
    const { rng, plan } = this;
    const wide = name === 'truck' ? 0.16 : name === 'van' || name === 'pickup' ? 0.06 : 0;
    this.stand(b, side, s, BAY + wide, 0.028);
    const own = lamps ?? (rng() < 0.05 ? LAMPS.hazards : plan.night > 0.3 && rng.chance(0.16) ? LAMPS.parked : LAMPS.off);
    // Nose the way that side's traffic goes, near enough straight.
    this.car(b, name, 0, 0, Math.PI / 2 + rng.range(-0.025, 0.025), own);
    if (own === LAMPS.off && rng.chance(0.07)) b.person('phone_text', 0.4, 0.12, -1.35, rng.range(-1, 1));
  }

  private zebra(b: Builder, side: -1 | 1, from: number, to: number, c: number): void {
    this.buildOut(b, side, from, to);
    // Studs you can feel through your shoes, out to the edge.
    this.pave(b.solid, side, c, c + CITY.crossingLength, LANE + 0.24, LANE + 1.1, LIFT + 0.006, TACTILE, 4);
    this.pave(b.solid, side, c, c + 0.8, LANE + 1.1, LINE - 0.4, LIFT + 0.006, TACTILE, 4);
    this.stand(b, side, c - 0.7, LANE + 0.7, LIFT);
    b.thing('greenlight', 0, 0, 0);
    for (const x of [c - 2, c - 1.3, c + CITY.crossingLength + 0.5, c + CITY.crossingLength + 1.2, c + CITY.crossingLength + 1.9]) {
      this.stand(b, side, x, LANE + 0.32, LIFT);
      b.thing('bollard', 0, 0, 0);
    }
    if (this.rng.chance(0.75)) {
      this.stand(b, side, c + 1.4, KERB + 0.4, LIFT);
      for (let i = 0; i < this.rng.int(1, 3); i++) b.person(this.rng.pick(['idle', 'phone_text', 'idle_look_around', 'phone_talk']), i * 0.7 - 0.6, 0, this.rng.range(-0.3, 0.4), this.rng.range(-0.3, 0.3));
    }
  }

  /** People at the lights, where the pavement is out to the road already. */
  private waiting(side: -1 | 1, c: number): void {
    const { rng, plan, track } = this;
    const b = this.builder();
    // The corner of a cross street is nobody's to park or build on, but there is
    // pavement there, and that is where the crossing is.
    b.guarded = false;
    const ours = plan.kerbs.ours(side, c, c + CITY.crossingLength);
    const kerb = (d: number): number => plan.kerbs.out(side, d);
    for (const own of ours) this.pave(b.solid, side, own.from, own.to, (d) => kerb(d) + 0.3, (d) => kerb(d) + 1.15, LIFT + 0.006, TACTILE, 2);
    const many = rng.int(3, 6);
    for (let i = 0; i < many; i++) {
      this.stand(b, side, c + ((i + rng.range(0.3, 0.7)) * CITY.crossingLength) / many, Math.max(REACHED + 0.4, kerb(c) + 0.6) + (i % 2) * 0.75 + rng.range(0, 0.25), LIFT);
      if (plan.plots.gap(b.x, b.z, 6) < REACHED + 0.1 || track.clearanceAt(b.x, b.z) < 0.5) continue;
      b.person(rng.pick(['idle', 'phone_text', 'idle_look_around', 'phone_talk', 'listen']), 0, 0, 0, rng.range(-0.35, 0.35));
    }
  }

  private tree(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    this.stand(b, side, s + long * 0.5, LANE + 1.25, LIFT);
    b.thing('treepit', 0, 0, 0);
    b.plant(rng.pick(['oak', 'broadleaf', 'maple', 'oak']), 0, -0.1, 0, rng.range(6.6, 9));
    if (rng.chance(0.6)) {
      b.thing('bench', rng.chance(0.5) ? -1.7 : 1.7, 0, -0.35, Math.PI);
    }
    if (rng.chance(0.35)) this.plan.bustle.flock(b.point(0, 0, -0.6), rng.int(5, 11), rng);
  }

  private terrace(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    const hue = rng.pick(['b84a2f', 'c8bfa8', '2c5b41', 'd8a13a', '34506e']);
    // Straight, on a street that may not be, so pulled in by as much as it bends.
    this.stand(b, side, s + long / 2, LANE + 1.1 + chordBow(long, this.track.curvatureAt(s + long / 2)), LIFT);
    const w = long - 0.8;
    // Planters along the road side, which is what keeps it from being the road.
    b.paint(paint('planks', 0x7a5a3c)).box(0, 0, -0.1, w, 0.03, 1.95);
    for (let x = -w / 2 + 0.65; x < w / 2 - 0.4; x += 1.32) {
      b.thing('box:4a3a2c', x, 0, 0.82, 0, [1, 1, 0.8]);
      for (const dx of [-0.36, 0.02, 0.38]) b.plant('bush', x + dx, 0.38, 0.8, rng.range(2.9, 3.9));
    }
    const n = Math.floor(w / 1.95);
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + ((i + 0.5) * w) / n;
      this.table(b, x, -0.12, rng.range(-0.2, 0.2));
      if (i % 2 === 0) b.thing(`parasol:${hue}`, x + w / n / 2, 0, -0.1);
    }
    for (const x of [-w / 2 + 0.05, w / 2 - 0.05]) b.paint(plain(0x2a2c2e, 0.8, 0.5)).box(x, 0, 0.7, 0.06, 2.9, 0.06);
    b.thing('bulbs', 0, 2.95, 0.7, 0, [w / 8, 1, 1]);
    b.glow(0, 2.8, 0, 0xffb566, 42);
    this.yard.murmur.push(b.point(0, 1.2, 0));
  }

  private bus(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    this.stand(b, side, s + long * 0.45, LANE + 1.35, LIFT);
    b.thing('shelter', 0, 0, 0);
    b.thing('shelterglass', 0, 0, 0);
    const ad = rng.pick(SIGNS.square);
    for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(ad, 1.95 + (turn > 0 ? 0.07 : -0.07), 1.2, -0.05, 0.98, 1.62, turn, 0.8);
    b.glow(1.2, 2.1, 0.4, 0xdfeaff, 24);
    b.thing('signpost', -2.8, 0, 0.55);
    for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.icon[ICON.bus]!, -2.8 + (turn > 0 ? 0.04 : -0.04), 2.6, 0.55, 0.6, 0.6, turn);
    for (const x of [-1.2, -0.5, 0.25]) if (rng.chance(0.6)) b.person(rng.pick(['sit_chair_idle', 'sit_chair_idle']), x, 0, -0.36, 0);
    for (let i = rng.int(2, 5); i > 0; i--) b.person(rng.pick(['phone_text', 'idle', 'phone_talk', 'idle_look_around', 'newspaper']), rng.range(-4, 3.4), 0, rng.range(0, 0.6), rng.range(-0.9, 0.9));
    this.yard.murmur.push(b.point(0, 1.4, 0));
  }

  private market(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    const hues = ['b0382a', '2f6b46', '2c5a86', 'd09a2e', '7a3b6a'];
    const n = Math.floor(long / 3.3);
    for (let i = 0; i < n; i++) {
      this.stand(b, side, s + (i + 0.5) * (long / n), LANE + 1.05, LIFT);
      // They serve the pavement, so they have their backs to the road.
      if (rng.chance(0.75)) {
        b.thing(`stall:${rng.pick(hues)}`, 0, 0, 0.1, Math.PI, [1, 1, 0.92]);
        b.person(rng.pick(['idle_look_around', 'work_table', 'talk', 'drink']), rng.range(-0.6, 0.6), 0, 0.62, Math.PI, rng.pick(b.company.workers));
      } else {
        b.thing(`cart:${rng.pick(hues)}`, 0, 0, 0.1, Math.PI);
        b.person('work_table', 0.2, 0, 0.75, Math.PI, b.company.workers[0]);
        b.smoke(-0.35, 1.3, 0.1, 'steam');
      }
      for (let k = rng.int(1, 3); k > 0; k--) b.person(rng.pick(['idle', 'talk', 'listen', 'phone_text', 'idle_look_around']), rng.range(-1.2, 1.2), 0, rng.range(-1.7, -1.15), rng.range(-0.7, 0.7));
      if (rng.chance(0.5)) b.thing(rng.pick(['crate', 'box_', 'basket']), rng.range(-1.3, 1.3), 0, -0.95, rng() * 6);
    }
    this.stand(b, side, s + long / 2, LANE + 0.4, LIFT);
    for (let x = -long / 2 + 4; x < long / 2; x += 8) b.thing('bulbs', x, 3.1, -1, 0);
    b.glow(0, 2.6, -1.2, 0xffbd70, 60);
    this.yard.murmur.push(b.point(0, 1.4, -0.8));
  }

  private bikes(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    for (let x = 1.6; x < long - 1; x += 2.6) {
      this.stand(b, side, s + x, LANE + 1.2, LIFT);
      b.thing('hoops', 0, 0, 0);
      for (const dx of [-0.92, -0.68, -0.1, 0.14, 0.7, 0.92]) {
        if (rng.chance(0.6)) b.thing(`bicycle:${rng.pick(['a33327', '2b5f7a', '222527', 'd6d2c6', '3f6b46', 'c78a2b'])}`, dx, 0, rng.range(-0.06, 0.06), rng.chance(0.5) ? Math.PI : 0);
      }
    }
  }

  private seats(b: Builder, side: -1 | 1, s: number, long: number): void {
    const { rng } = this;
    this.stand(b, side, s + long / 2, LANE + 1.15, LIFT);
    b.thing('bed', 0, 0, 0.45, 0, [1.3, 1, 0.8]);
    for (let i = 0; i < 6; i++) b.plant('bush', -1.35 + i * 0.54, 0.42, 0.45, rng.range(3.4, 5.6));
    for (const x of [-long / 4, long / 4]) {
      b.thing('bench', x, 0, -0.45, Math.PI);
      if (rng.chance(0.55)) b.person(rng.pick(['sit_chair_idle', 'sit_table_idle']), x + rng.range(-0.5, 0.5), 0, -0.45, Math.PI);
    }
    b.thing('bin', long / 2 - 0.6, 0, -0.5);
    if (rng.chance(0.5)) this.plan.bustle.flock(b.point(rng.range(-1, 1), 0, -1.3), rng.int(6, 13), rng);
    if (rng.chance(0.3)) b.thing(`dog:${rng.pick(['6b4a30', '2a2522', 'b89a70'])}`, 0.9, 0, -1, rng() * 6);
  }

  // ------------------------------------------------------------------- people

  private body(): Person {
    const { rng, kind } = this;
    return {
      who: rng.pick(COMPANY[kind].everyone), pose: rng.chance(0.7) ? 'walk' : 'stroll', x: 0, y: 0, z: 0, yaw: 0,
      tall: rng.range(0.94, 1.06), phase: rng.range(0, 60), shade: rng(),
    };
  }

  private passersby(b: Builder, side: -1 | 1, from: number, to: number): void {
    const { rng, kind, plan } = this;
    const per = { downtown: 10, brick: 7, terrace: 11, neon: 12, port: 3.5, modern: 7 }[kind];
    const walks = between(from, to, plan.kerbs.corners).filter((w) => w.to - w.from > 14);
    for (let i = walks.length ? ((to - from) / 100) * per : 0; i > 0; i--) {
      const out = rng.range(CITY.walkway[0] + 0.1, CITY.walkway[1] + 0.1);
      const walk = rng.pick(walks);
      const s = rng.range(walk.from, walk.to);
      const dir = rng.chance(0.5) ? 1 : -1;
      const pose = rng.chance(0.75) ? 'walk' : 'stroll';
      plan.bustle.walkers.push({ person: { ...this.body(), pose }, side, out, s, from: walk.from, to: walk.to, dir, lift: LIFT });
      // Some of them are together.
      if (rng.chance(0.32)) plan.bustle.walkers.push({ person: { ...this.body(), pose }, side, out: out + (out > 8.4 ? -0.66 : 0.66), s: s + 0.1, from: walk.from, to: walk.to, dir, lift: LIFT });
    }
    // Knots of people who have run into each other.
    for (let i = ((to - from) / 100) * per * 0.35; i > 0; i--) {
      this.stand(b, side, rng.range(from + 2, to - 2), LINE - 0.55, LIFT);
      const n = rng.int(2, 3);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + 0.4;
        b.person(k === 0 ? 'talk' : 'listen', Math.sin(a) * 0.48, 0, Math.cos(a) * 0.4, a + Math.PI);
      }
    }
    if (rng.chance(0.5)) {
      this.stand(b, side, rng.range(from + 4, to - 4), LINE - 0.22, LIFT);
      b.person('work_table', 0, 0, 0, 0.6, b.company.workers.at(-1));
      b.thing('broom', 0, 0, 0, 0.6);
    }
  }

  // ------------------------------------------------------------- side streets

  private street(side: -1 | 1, from: number, to: number): void {
    const { rng, kind, track, plan, yard } = this;
    const look = PAVING[kind];
    const mid = (from + to) / 2;
    this.cuts.push({ side, from, to });
    const b = this.builder();
    this.stand(b, side, to + 0.9, KERB + 0.35, LIFT);
    if (plan.plots.free(b.x, b.z)) namePlates(b, this.name, (this.name + 1 + rng.int(0, STREETS.length - 2)) % STREETS.length);
    // What stands along it is on ground of its own, well back from the race.
    b.guarded = false;
    const g = b.solid;
    this.pave(g, side, from, to, 0.02, LANE, 0.024, paint('tarmac', 0x4a4947), 4);
    this.pave(g, side, from, to, LANE, KERB + 1, 0.026, paint('tarmac', 0x454442), 4);

    const long = BEHIND - LANE;
    const half = STREET / 2;
    const curve = side * track.curvatureAt(mid);
    const base = track.sampleAt(mid).y;
    /** The hill the road is on carries on out here, a little stretched by the bend. */
    const rise = (x: number, z: number): number => {
      const out = track.edgeAt(mid, side) + LANE - z;
      return track.sampleAt(mid - (side * x) / Math.max(0.3, 1 + curve * out)).y - base;
    };
    this.stand(b, side, mid, LANE);
    const strip = (x0: number, x1: number, z0: number, z1: number, lift: number, p: Paint): void => {
      const s = b.paint(p);
      const n = Math.ceil(Math.abs(z1 - z0) / 12);
      for (let i = 0; i < n; i++) {
        const a = z0 + ((z1 - z0) * i) / n;
        const c = z0 + ((z1 - z0) * (i + 1)) / n;
        s.sheet([x0, rise(x0, a) + lift, a], [x1, rise(x1, a) + lift, a], [x1, rise(x1, c) + lift, c], [x0, rise(x0, c) + lift, c]);
      }
    };
    strip(-ROADWAY, ROADWAY, 0, -long, 0.07, kind === 'terrace' ? look.lane : paint('tarmac', 0x3f3e3d));
    for (const e of [-1, 1]) {
      const [x0, x1] = e < 0 ? [-half, -ROADWAY] : [ROADWAY, half];
      strip(x0, x1, -(KERB - LANE), -long, LIFT + 0.05, look.slab);
      // Its kerb, facing the roadway.
      const s = b.paint(STONE);
      const n = Math.ceil(long / 12);
      for (let i = 0; i < n; i++) {
        const a = -(KERB - LANE) - ((long - KERB + LANE) * i) / n;
        const c = -(KERB - LANE) - ((long - KERB + LANE) * (i + 1)) / n;
        const x = e * ROADWAY;
        const [p, q] = e > 0 ? [c, a] : [a, c];
        s.sheet([x, rise(x, p), p], [x, rise(x, q), q], [x, rise(x, q) + LIFT + 0.052, q], [x, rise(x, p) + LIFT + 0.052, p]);
      }
      s.box(e * ((ROADWAY + half) / 2), -0.05, -(KERB - LANE), half - ROADWAY, LIFT + 0.1, 0.14);
    }
    this.stand(b, side, mid, LANE);
    for (let i = 0; i < 3; i++) {
      const z = rng.range(-30, -7);
      b.at(b.x, base + rise(0, z) + 0.074, b.z, b.yaw);
      this.puddle(b, rng.pick([-1, 1]) * rng.range(1.5, 3), z, rng.range(0.4, 1), rng.range(0.8, 2.4));
    }
    b.at(b.x, base, b.z, b.yaw);
    // Paint: a line to stop at, a line down the middle, somewhere to cross.
    b.paint(PAINT_LINE);
    g.sheet([-ROADWAY + 0.2, 0.078, -0.3], [-0.2, 0.078, -0.3], [-0.2, 0.078, -0.65], [-ROADWAY + 0.2, 0.078, -0.65]);
    for (let z = -7; z > -long; z -= 5) g.sheet([-0.06, rise(0, z) + 0.078, z], [0.06, rise(0, z) + 0.078, z], [0.06, rise(0, z) + 0.078, z - 2.2], [-0.06, rise(0, z) + 0.078, z - 2.2]);
    for (let x = -ROADWAY + 0.5; x < ROADWAY; x += 1) {
      g.sheet([x - 0.24, rise(x, -3.2) + 0.08, -(CITY.walkway[0] - LANE)], [x + 0.24, rise(x, -3.2) + 0.08, -(CITY.walkway[0] - LANE)],
        [x + 0.24, rise(x, -4.6) + 0.08, -(CITY.walkway[1] - LANE)], [x - 0.24, rise(x, -4.6) + 0.08, -(CITY.walkway[1] - LANE)]);
    }

    // Lights at the corner, and the names of things.
    for (const e of [-1, 1]) {
      b.thing('trafficlight', e * (ROADWAY + 0.45), LIFT, -(KERB - LANE) - 0.35, e > 0 ? 0 : Math.PI);
      for (let k = 0; k < 3; k++) b.thing(kind === 'downtown' || kind === 'modern' ? 'steelbollard' : 'bollard', e * (ROADWAY + 0.4), LIFT, -(KERB - LANE) - 1.4 - k * 1.3);
    }
    b.thing('signpost', half - 0.5, LIFT, -(KERB - LANE) - 0.4);
    b.sign(SIGNS.icon[rng.pick([ICON.stop, ICON.giveWay])]!, half - 0.5, 2.7, -(KERB - LANE) - 0.36, 0.62, 0.62, Math.PI);

    // Lamps, trees, cars at both kerbs, and people about.
    for (let z = -20; z > -long + 8; z -= 26) {
      const e = z % 52 === -20 ? 1 : -1;
      b.thing('lampold', e * (ROADWAY + 0.45), LIFT + rise(e * 4, z), z, e > 0 ? -Math.PI / 2 : Math.PI / 2);
      const at = b.point(e * (ROADWAY - 2.9), 5.6 + rise(0, z), z);
      yard.glows.push({ at, tint: lampTint(0.55), down: true });
    }
    for (const e of [-1, 1]) {
      for (let z = -13; z > -long + 7; z -= 6.1) {
        if (rng.chance(0.3)) continue;
        const name = this.anyCar();
        const x = e * (ROADWAY - 1.05);
        const p = b.point(x, 0.07 + rise(x, z), z);
        yard.cars.push({
          name, x: p.x, y: p.y, z: p.z, yaw: b.yaw + (e > 0 ? 0 : Math.PI) + rng.range(-0.03, 0.03), colour: rgb(rng.pick(ROAD_COLOURS)),
          lamps: plan.night > 0.3 && rng.chance(0.1) ? LAMPS.parked : LAMPS.off, rolled: 0,
        });
      }
      for (let z = -16; z > -long + 10; z -= 17) if (kind !== 'port' && rng.chance(0.6)) b.plant('oak', e * (half - 0.7), LIFT + rise(e * 6, z), z, rng.range(5, 7));
    }
    for (let i = rng.int(3, 7); i > 0; i--) {
      const x = (rng.chance(0.5) ? -1 : 1) * rng.range(ROADWAY + 0.8, half - 0.5);
      const z0 = rng.range(-long + 6, -14);
      const z1 = Math.min(-5, z0 + rng.range(16, 34));
      plan.bustle.strollers.push({
        person: this.body(), at: rng(), dir: rng.chance(0.5) ? 1 : -1,
        from: b.point(x, LIFT + 0.05 + rise(x, z0), z0), to: b.point(x, LIFT + 0.05 + rise(x, z1), z1),
      });
    }
    // One car coming down to the line, and on some streets one going away.
    const lane = (x: number, z: number): THREE.Vector3 => b.point(x, 0.07 + rise(x, z), z);
    if (rng.chance(0.85)) {
      plan.bustle.turners.push({
        car: { name: this.anyCar(), x: 0, y: 0, z: 0, yaw: b.yaw + Math.PI, colour: rgb(rng.pick(ROAD_COLOURS)), lamps: LAMPS.driving, rolled: 0 },
        start: lane(-1.6 + 0.35, -long + 6), end: lane(-1.25, -3.6), wake: rng.range(110, 190), at: 0, speed: rng.range(8, 11), dir: -1,
      });
    }
    if (rng.chance(0.5)) {
      plan.bustle.turners.push({
        car: { name: this.anyCar(), x: 0, y: 0, z: 0, yaw: b.yaw, colour: rgb(rng.pick(ROAD_COLOURS)), lamps: LAMPS.braking, rolled: 0 },
        start: lane(1.25, -12), end: lane(1.25, -long + 2), wake: rng.range(60, 110), at: 0, speed: rng.range(7, 10), dir: 1,
      });
    }
    if (rng.chance(0.5)) {
      // Wires across, and lamps on them.
      b.thing('bulbs', 0, 6.4, -14, 0, [STREET / 8, 1.6, 1]);
      b.thing('bulbs', 0, 6.6, -22, 0, [STREET / 8, 1.6, 1]);
    }

    // The houses either side of it, facing it.
    const rule = PLOTS[kind];
    for (const e of [-1, 1]) {
      let z = -(LINE - LANE) - rule.deep[1] - 3.5;
      while (z > -long + 9) {
        const w = rng.range(Math.max(10, rule.wide[0]), Math.min(21, rule.wide[1]));
        const d = rng.range(11, 15);
        const c = b.point(e * (half + d / 2 + 0.1), 0, z - w / 2);
        const yaw = b.yaw - (e * Math.PI) / 2;
        const plot = { x: c.x, z: c.z, hw: w / 2, hd: d / 2, yaw };
        if (z - w > -long + 4 && plan.plots.clear(plot, 24) && plan.plots.claim(plot, 0.6)) {
          const h = this.builder();
          const at = b.point(e * (half + 0.1), 0, z - w / 2);
          h.at(at.x, base + rise(e * half, z - w / 2) + LIFT + 0.05, at.z, yaw);
          h.paint(paint('concrete', 0x77736b)).box(0, -2.5, -d / 2, w, 2.5, d);
          RECIPES[kind](h, { w: w - 0.06, d, corner: 0, trade: rng.chance(0.45) ? rule.trade(rng) : 'none', forecourt: 0 });
        }
        z -= w;
      }
    }
  }

  // --------------------------------------------------------- behind the scenes

  /** Water lying in the gutter, some hours after the rain. */
  private puddle(b: Builder, x: number, z: number, wide: number, deep: number): void {
    const { rng } = this;
    const turn = rng() * 6;
    const ring = Array.from({ length: 11 }, (_, i): [number, number, number] => {
      const a = (i / 11) * Math.PI * 2;
      const r = 0.72 + 0.28 * Math.sin(a * 3 + turn) * Math.cos(a * 2 + turn * 2);
      return [x + Math.cos(a) * wide * r, 0, z - Math.sin(a) * deep * r];
    });
    b.paint(PUDDLE).sheet(...ring);
  }

  private rear(side: -1 | 1, from: number, to: number): void {
    const { rng, kind, plan, track } = this;
    const b = this.builder();
    const place = (s: number, out: number, w: number, d: number, tall: number, away: boolean): void => {
      if (!this.reaches(side, s, out + (away ? 0 : d))) return;
      const p = track.toWorld(s, side * (track.edgeAt(s, side) + out + (away ? -d / 2 : d / 2)), this.p);
      const yaw = p.heading - (side * Math.PI) / 2 + (away ? Math.PI : 0);
      const plot = { x: p.x, z: p.z, hw: w / 2, hd: d / 2, yaw };
      if (!plan.plots.clear(plot, 26, 5) || !plan.plots.claim(plot, 0.4)) return;
      const f = track.toWorld(s, side * (track.edgeAt(s, side) + out), this.p);
      b.at(f.x, f.y + 0.1, f.z, yaw);
      b.paint(paint('concrete', 0x77736b)).box(0, -3.5, -d / 2, w, 3.5, d);
      backdrop(b, kind, w, d, tall);
    };
    const low = kind === 'port' ? [6, 13] : kind === 'downtown' ? [18, 60] : [10, 21];
    const high = kind === 'downtown' ? [45, 130] : kind === 'neon' ? [22, 70] : kind === 'modern' ? [24, 58] : kind === 'port' ? [9, 26] : [16, 40];
    // The other side of the block, with its back to us.
    for (let s = from + 4; s < to - 4;) {
      const w = rng.range(12, 22);
      place(s + w / 2, BEHIND - 6.6, w, rng.range(10, 13), rng.range(low[0]!, low[1]!), true);
      s += w + rng.range(0.4, 5);
    }
    // Across the street behind.
    for (let s = from; s < to;) {
      const w = rng.range(14, 27);
      place(s + w / 2, BEHIND + 6.6, w, rng.range(13, 18), rng.range(low[0]! * 1.2, low[1]! * 1.4), false);
      s += w + rng.range(0, 4);
    }
    // And the skyline.
    for (let s = from - 6; s < to;) {
      const w = rng.range(20, 40);
      place(s + w / 2, BEHIND + rng.range(33, 58), w, rng.range(18, 28), rng.range(high[0]!, high[1]!), false);
      s += w + rng.range(5, 22);
    }

    // The street itself, for as far as it can go without meeting a corner or
    // another road, and the traffic on it, which shows when a side street goes by.
    for (const run of this.behindRuns(side, from, to)) {
      const s = b.solid;
      this.pave(s, side, run.from, run.to, BEHIND - 4, BEHIND + 4, 0.1, paint('tarmac', 0x3f3e3d), 9);
      if (run.to - run.from < 45) continue;
      if (kind !== 'port' && kind !== 'neon' && rng.chance(0.42)) {
        for (const o of [-2.52, -1.08, 1.08, 2.52]) this.pave(s, side, run.from, run.to, BEHIND + o - 0.04, BEHIND + o + 0.04, 0.107, plain(0x8f9397, 0.5, 0.8), 9);
        const dir = rng.chance(0.5) ? 1 : -1;
        plan.bustle.trams.push({
          side, out: BEHIND + (dir * side > 0 ? 1.8 : -1.8), s: rng.range(run.from, run.to), from: run.from + 5, to: run.to - 5, dir, speed: 8.5,
        });
      }
      for (let i = (run.to - run.from) / 34; i > 0; i--) {
        const dir = rng.chance(0.5) ? 1 : -1;
        const name: CarName = rng.chance(0.14) && plan.cars.has('bus') ? 'bus' : this.anyCar();
        plan.bustle.passers.push({
          car: { name, x: 0, y: 0, z: 0, yaw: 0, colour: rgb(rng.pick(ROAD_COLOURS)), lamps: LAMPS.driving, rolled: 0 },
          side, out: BEHIND + (dir * side > 0 ? 1.8 : -1.8), s: rng.range(run.from, run.to), from: run.from, to: run.to, dir, speed: rng.range(9, 13),
        });
      }
    }
  }

  /** Where the street behind has room to be. */
  private behindRuns(side: -1 | 1, from: number, to: number): Stretch[] {
    const { track } = this;
    const out: Stretch[] = [];
    let begun: number | null = null;
    for (let s = from; s <= to + 0.01; s += 6) {
      const lateral = side * (track.edgeAt(s, side) + BEHIND);
      const good = s < to && this.reaches(side, s, BEHIND + 5) && Math.abs(track.curvatureAt(s)) < 0.007 && track.clearance(s, lateral) > 9;
      if (good) begun ??= s;
      else if (begun !== null) {
        if (s - 6 > begun) out.push({ from: begun, to: Math.min(to, s - 6) });
        begun = null;
      }
    }
    return out;
  }

  // ------------------------------------------------------------- roundabouts

  /**
   * Where other roads meet ours. The road there, its kerbs and its signs are
   * built already. This is what stands round about: a building to each corner of
   * a roundabout, looking at the middle of it, and a row down either side of
   * every street the race does not take.
   */
  private round(site: Site): void {
    const { rng, kind, plan } = this;
    const { x, z, y, arms } = site;
    const rule = PLOTS[kind];
    this.nextBucket();
    const raise = (px: number, pz: number, base: number, yaw: number, w: number, d: number, aside: number, corner: boolean): boolean => {
      const plot = { x: px - Math.sin(yaw) * (d / 2), z: pz - Math.cos(yaw) * (d / 2), hw: w / 2, hd: d / 2, yaw };
      if (!plan.plots.clear(plot, LINE - 0.7, aside) || !plan.plots.claim(plot, 0.7)) return false;
      const b = this.builder();
      b.at(px, base, pz, yaw);
      b.paint(paint('concrete', 0x77736b)).box(0, -2.6, -d / 2, w, 2.6, d);
      RECIPES[kind](b, { w: w - 0.06, d, corner: 0, trade: corner || rng.chance(0.5) ? rule.trade(rng) : 'none', forecourt: 0 });
      return true;
    };

    if ('radius' in site) {
      const ring = site as Ring;
      arms.forEach((arm, i) => {
        const next = arms[(i + 1) % arms.length]!;
        const flat = Math.abs(arm.x + next.x) + Math.abs(arm.z + next.z) < 0.1;
        // Opposite a missing arm there is a whole side to fill, not a corner.
        const mid = flat ? Math.atan2(arm.z, -arm.x) : Math.atan2(arm.x + next.x, arm.z + next.z);
        for (const off of flat ? [0, 0.62, -0.62, 1.05, -1.05] : [0, 0.5, -0.5]) {
          for (let tries = 0; tries < 7; tries++) {
            const w = rng.range(Math.max(11, rule.wide[0]), Math.min(23, rule.wide[1])) - tries;
            const away = ring.radius + this.track.halfWidth + LINE + 1.2 + tries * 2.2;
            const turn = mid + off;
            if (raise(x + Math.sin(turn) * away, z + Math.cos(turn) * away, y + LIFT, turn + Math.PI, Math.max(8, w), 13, 8.4, true)) break;
          }
        }
      });
      // Trees and seats on its pavement, behind the rail.
      const b = this.builder();
      const out = ring.radius + this.track.halfWidth + 6.3;
      for (let turn = rng.range(0, 0.2), n = 0; turn < Math.PI * 2; turn += 5.4 / out, n++) {
        b.at(x + Math.sin(turn) * out, y + LIFT, z + Math.cos(turn) * out, turn + Math.PI);
        // Not over a zebra, nor in the way of somebody walking to one.
        if (!plan.plots.free(b.x, b.z) || this.track.clearanceAt(b.x, b.z) < 6) continue;
        if (n % 2) {
          b.thing('treepit', 0, 0, 0);
          b.plant(rng.pick(['oak', 'broadleaf', 'maple']), 0, -0.1, 0, rng.range(6, 8));
        } else {
          b.thing('bench', 0, 0, 0);
          if (rng.chance(0.6)) b.person(rng.pick(['sit_chair_idle', 'sit_table_idle']), rng.range(-0.5, 0.5), 0, 0, 0);
          if (rng.chance(0.5)) b.thing('bin', 1.5, 0, 0);
        }
      }
    }
    for (const { arm, heightAt } of plan.ground.sides.filter((g) => g.site === site)) {
      const b = this.builder();
      b.guarded = false;
      const far = Math.min(arm.length - 6, 150);
      for (const hand of [-1, 1]) {
        // From the middle of the street to the front of the buildings along it.
        const aside = ROUNDABOUT.arm + 4.35;
        const spot = (u: number, v: number): [number, number] => [x + arm.x * u + arm.z * v * hand, z + arm.z * u - arm.x * v * hand];
        const yaw = Math.atan2(-arm.z * hand, arm.x * hand);
        for (let u = site.reach + 5; u < far;) {
          const w = rng.range(rule.wide[0], Math.min(24, rule.wide[1]));
          const [px, pz] = spot(u + w / 2, aside);
          if (raise(px, pz, Math.max(heightAt(u), heightAt(u + w)) + LIFT, yaw, w, rng.range(11, 14), 4.1, false)) u += w + rng.range(0.1, 2);
          else u += 5;
        }
        // Lamps on its pavement, and people out for the evening: a street with no
        // cars on it, just for today.
        for (let u = site.reach + (hand > 0 ? 14 : 27); u < far; u += 26) {
          const [px, pz] = spot(u, ROUNDABOUT.arm + 0.55);
          // It is wider where it comes in to the ring.
          if (this.track.clearanceAt(px, pz) < 0.4) continue;
          b.at(px, heightAt(u) + LIFT, pz, yaw);
          b.thing('lampold', 0, 0, 0);
          this.yard.glows.push({ at: b.point(0, 5.6, 3.4), tint: lampTint(0.6), down: true });
        }
        for (let i = rng.int(2, 5); i > 0; i--) {
          const u = rng.range(site.reach + 8, far - 24);
          const v = ROUNDABOUT.arm + rng.range(1.4, 3.2);
          const [ax, az] = spot(u, v);
          const [cx, cz] = spot(u + 20, v);
          if (far - 24 < site.reach + 8) break;
          plan.bustle.strollers.push({
            person: this.body(), at: rng(), dir: rng.chance(0.5) ? 1 : -1,
            from: new THREE.Vector3(ax, heightAt(u) + LIFT, az), to: new THREE.Vector3(cx, heightAt(u + 20) + LIFT, cz),
          });
        }
      }
      // Something at the end of it, so that it does not run out into the sky.
      const w = rng.range(20, 30);
      const u = arm.length + ROUNDABOUT.arm + 4;
      const plot = { x: x + arm.x * (u + 8), z: z + arm.z * (u + 8), hw: w / 2, hd: 8, yaw: Math.atan2(-arm.x, -arm.z) };
      if (plan.plots.clear(plot, 20, 3) && plan.plots.claim(plot, 0.5)) {
        b.at(x + arm.x * u, heightAt(arm.length) - 0.9, z + arm.z * u, plot.yaw);
        b.paint(paint('concrete', 0x77736b)).box(0, -3, -8, w, 3, 16);
        backdrop(b, kind, w, 16, rng.range(16, 34));
      }
    }
    // And the city going on behind.
    for (let turn = 0; turn < Math.PI * 2; turn += 0.3) {
      const away = rng.range(74, 112);
      const [w, d] = [rng.range(18, 32), rng.range(15, 24)];
      const plot = { x: x + Math.sin(turn) * (away + d / 2), z: z + Math.cos(turn) * (away + d / 2), hw: w / 2, hd: d / 2, yaw: turn + Math.PI };
      if (!plan.plots.clear(plot, 30, 16) || !plan.plots.claim(plot, 0.4)) continue;
      const b = this.builder();
      b.at(x + Math.sin(turn) * away, y, z + Math.cos(turn) * away, turn + Math.PI);
      b.paint(paint('concrete', 0x77736b)).box(0, -5, -d / 2, w, 5, d);
      backdrop(b, kind, w, d, rng.range(kind === 'port' ? 8 : 15, kind === 'downtown' ? 80 : kind === 'port' ? 18 : 38));
    }
  }

  // ------------------------------------------------------------------ islands

  /** A wide split in town is a block of city with a street either side of it. */
  private islands(from: number, to: number): void {
    const { track, rng, kind, plan } = this;
    const look = PAVING[kind];
    let run: number | null = null;
    let b: Builder | null = null;
    let next = 0;
    let opened = 0;
    for (let s = from; s < to; s += 4) {
      const wide = track.medianAt(s);
      if (wide < CITY.islandMinHalfWidth) {
        run = null;
        b = null;
        continue;
      }
      if (run === null || !b || s - opened > 110) {
        opened = s;
        run = run === null ? s : run;
        this.nextBucket();
        b = this.builder();
      }
      for (const side of [-1, 1] as const) {
        this.verge(b, side, s, Math.min(to, s + 4), look.slab);
      }
      // Leave the end you ride up to clear, so that it reads as a way to choose
      // and not as a wall.
      if (s - run < 95 || s < next) continue;
      const w = Math.min(rng.range(13, 24), maxChordLength(track.curvatureAt(s), 0.35) * 0.95);
      const bow = chordBow(w, track.curvatureAt(s));
      const d = islandDepth(Math.min(wide, track.medianAt(s + w)), CITY.islandPavement + 0.3, bow);
      if (d < 7 || s + w > to) continue;
      const p = track.toWorld(s + w / 2, 0, this.p);
      const plot = { x: p.x, z: p.z, hw: w / 2, hd: d / 2, yaw: p.heading - Math.PI / 2 };
      next = s + w + (rng.chance(0.25) ? rng.range(5, 12) : 0.3);
      if (!plan.plots.claim(plot, 0.6)) continue;
      const own = this.builder();
      own.guarded = false;
      const y = Math.max(track.sampleAt(s).y, track.sampleAt(s + w).y) + LIFT;
      // Its two halves back to back, each with a front on its own street.
      for (const e of [-1, 1] as const) {
        const q = track.toWorld(s + w / 2, (e * d) / 2, this.p);
        own.at(q.x, y, q.z, q.heading + (e * Math.PI) / 2);
        own.paint(paint('concrete', 0x77736b)).box(0, -1.4, -d / 4, w, 1.4, d / 2);
        RECIPES[kind === 'downtown' ? 'brick' : kind](own, { w: w - 0.06, d: d / 2, corner: 0, trade: PLOTS[kind].trade(rng), forecourt: 0 });
      }
    }
  }

  private verge(b: Builder, side: -1 | 1, from: number, to: number, slab: Paint): void {
    const { track } = this;
    const s = b.solid.at(0, 0, 0);
    const rows = [from, to].map((d) => {
      const m = track.medianAt(d);
      const out: number[] = [];
      for (const [lat, lift, up, p] of [[m, -0.04, false, STONE], [m, LIFT, false, STONE], [m, LIFT, true, STONE], [m - 0.2, LIFT, true, STONE], [m - 0.2, LIFT, true, slab], [Math.max(0, m - 9.5), LIFT, true, slab]] as const) {
        const w = track.toWorld(d, side * lat, this.p);
        s.paint(p);
        out.push(s.corner(w.x, w.y + lift, w.z, up ? 0 : side * Math.cos(w.heading), up ? 1 : 0, up ? 0 : -side * Math.sin(w.heading), lat, d));
      }
      return out;
    });
    const [a, c] = rows as [number[], number[]];
    for (const [i, j] of [[0, 1], [2, 3], [4, 5]] as const) {
      if (side > 0) {
        s.tri(a[i]!, c[i]!, a[j]!);
        s.tri(c[i]!, c[j]!, a[j]!);
      } else {
        s.tri(a[i]!, a[j]!, c[i]!);
        s.tri(c[i]!, a[j]!, c[j]!);
      }
    }
  }

  // -------------------------------------------------------------------- lamps

  private lamps(from: number, to: number): void {
    const { yard, rng } = this;
    const look = PAVING[this.kind];
    this.nextBucket();
    const b = this.builder();
    const EVERY = 27;
    let n = 0;
    for (let s = from + 6; s < to - 2; s += EVERY / 2, n++) {
      const side = n % 2 ? 1 : -1;
      // Not in the middle of a side street: at its corner.
      const cut = this.cuts.find((c) => c.side === side && s > c.from - 1 && s < c.to + 1);
      const at = cut ? (s - cut.from < cut.to - s ? cut.from - 1.2 : cut.to + 1.2) : s;
      // Not on a roundabout, nor in the mouth of a street: as near to it as there
      // is a kerb to stand on.
      let stood = false;
      for (const off of [0, 5, -5, 10, -10, 15, -15]) {
        this.stand(b, side, at + off, POST, LIFT);
        stood = at + off > from && at + off < to && this.plan.plots.free(b.x, b.z);
        if (stood) break;
      }
      if (!stood) continue;
      b.thing(look.lamp, 0, 0, 0);
      const old = look.lamp === 'lampold';
      const head = b.point(0, old ? 5.6 : 8.92, look.reach);
      yard.lamps.push(head);
      yard.glows.push({ at: head, tint: lampTint(old ? 0.75 : 1), down: true });
      if (rng.chance(this.kind === 'port' ? 0.3 : 0.62)) lampBanners(b, this.kind, !old);
      else if (this.kind === 'downtown' && rng.chance(0.4)) for (const e of [1, -1]) b.thing(`flag:${rng.pick(['8a2432', '1f4a7a', '2f6a4a'])}`, 0, 4.4, 0.05, e * 0.9);
    }
  }

  /** Now and then something slung across the whole street. */
  private overhead(from: number, to: number): void {
    const { rng, kind, plan, track } = this;
    if (kind === 'port') return;
    for (let s = from + rng.range(30, 80); s < to - 30; s += rng.range(130, 230)) {
      // Between two straight kerbs, clear of the lights and of any crossing.
      const good = track.medianAt(s) === 0 && Math.abs(track.curvatureAt(s)) < 0.004
        && [-1, 1].every((e) => plan.kerbs.open(e, s) === 1 && !this.cuts.some((c) => c.side === e && s > c.from - 3 && s < c.to + 3))
        && !plan.crossings.some((c) => Math.abs(c.s - s) < 9);
      if (!good) continue;
      this.nextBucket();
      const b = this.builder();
      const p = track.toWorld(s, 0, this.p);
      b.at(p.x, p.y + LIFT, p.z, p.heading);
      const cell = SIGNS.strung[rng.chance(0.6) ? PENNANT[kind] : rng.chance(0.5) ? PENNANT.festival : PENNANT.race]!;
      slungBanner(b, cell, track.edgeAt(s, 1) + POST, 8.3);
    }
  }
}

/** What a street lamp puts out, in the same measure as the lights in lights.ts. */
export function lampTint(strength: number, hue: Rgb = rgb(0xffc88a)): THREE.Vector3 {
  return new THREE.Vector3(...shade(hue, 1150 * strength));
}

export function buildCity(plan: CityPlan, quarter: Quarter<District>): void {
  new CityBuilder(plan, quarter).build();
}
