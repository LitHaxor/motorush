// The map in the corner: the road from above, turned so that ahead is up.
//
// What it is for is the next corner, seen in time to brake for it. `Chart` works
// out what is on the map and where, and can be asked about it without a screen;
// `Minimap` at the bottom puts that on a canvas. The road is cut into lengths that
// are each worked out once, the first time they come into sight, so a frame has
// nothing to do but turn them round and fill them in.

import { damp, lerp, clamp } from '../sim/mathx';
import { smoothstep } from '../sim/centreline';
import { ROUNDABOUT } from '../sim/roundabout';
import type { Bridge, Ring, Site, Track } from '../sim/track';
import type { Racer, TrackSample } from '../sim/types';
import type { World } from '../sim/world';
import { course } from '../render/valley';

export const MAP = {
  /** Metres of road in front of you, standing still and as fast as it goes. */
  ahead: [250, 450] as const,
  fastest: 92,
  /** How far down the panel you are. */
  rider: 0.74,
  /** How quickly it zooms and how quickly it turns, a second. */
  zoom: 1.4,
  swing: 9,
  /** Further than this in a frame, in metres, and you have been put there. */
  jump: 60,
  /** Pixels in from the edge that riders who are off the map are held. */
  inset: 9,
  /** A corner that cannot be taken at this, in m/s, is marked. Every bike does 74. */
  slow: 60,
  /** Road further along than this is somewhere else, however near it passes. */
  along: 900,
};

/** Metres of road in one length, and from one point on its edge to the next. */
const LENGTH = 120;
const STEP = 4;
/** Road drawn behind the start line, for the grid to be standing on. */
const RUNUP = 120;

/** A place on the ground. */
type Spot = Readonly<{ x: number; z: number }>;
/** The outline of something, as x and z by turns. */
type Loop = number[];

/** Something that lies on the ground and stays there. */
export interface Patch extends Spot {
  /** All of it is within this of its middle. */
  reach: number;
  /** One inside another is a hole. */
  loops: Loop[];
  /** The parts of it to brake for. */
  slow: Loop[];
  /** The edges of a bridge, which are lines and not outlines. */
  rails: Loop[];
  water?: boolean;
  path?: Path2D;
  slowPath?: Path2D;
  railPath?: Path2D;
}

export interface Dot {
  kind: 'rival' | 'police' | 'car';
  x: number;
  y: number;
  color: number;
  /** Off the map, and held at the edge of it. */
  pinned: boolean;
  /** On the floor. */
  down: boolean;
}

/** Whether a place is on something, holes and all. */
export function inside(loops: readonly Loop[], x: number, z: number): boolean {
  let is = false;
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) {
      const [ax, az, bx, bz] = [loop[i]!, loop[i + 1]!, loop[j]!, loop[j + 1]!];
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) is = !is;
    }
  }
  return is;
}

/** Where the map is looking from. */
export class View {
  width = 0;
  height = 0;
  /** Where on the panel you are, and how many pixels there are to a metre. */
  x = 0;
  y = 0;
  scale = 1;
  /** What takes the ground to the panel, in the order a canvas asks for it. */
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  e = 0;
  f = 0;

  aim(at: Spot, heading: number, ahead: number, width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.x = width / 2;
    this.y = height * MAP.rider;
    this.scale = this.y / ahead;
    // Right is (cos h, -sin h) and goes to the right; ahead is (-sin h, -cos h)
    // and goes up, which on a panel is less.
    this.a = this.d = Math.cos(heading) * this.scale;
    this.b = Math.sin(heading) * this.scale;
    this.c = -this.b;
    this.e = this.x - this.a * at.x - this.c * at.z;
    this.f = this.y - this.b * at.x - this.d * at.z;
  }

  project(x: number, z: number, out = { x: 0, y: 0 }): { x: number; y: number } {
    out.x = this.a * x + this.c * z + this.e;
    out.y = this.b * x + this.d * z + this.f;
    return out;
  }

  /** Metres to the furthest corner of the panel. */
  get sight(): number {
    return Math.hypot(this.x, this.y) / this.scale;
  }

  /**
   * Bring somebody who is off the map to the edge of it, straight in towards you.
   * Says whether they were.
   */
  pin(spot: { x: number; y: number }): boolean {
    const { inset } = MAP;
    const dx = spot.x - this.x;
    const dy = spot.y - this.y;
    const across = dx > 0 ? this.width - inset - this.x : inset - this.x;
    const up = dy > 0 ? this.height - inset - this.y : inset - this.y;
    const share = Math.min(dx ? across / dx : 1, dy ? up / dy : 1);
    if (share >= 1) return false;
    spot.x = this.x + dx * share;
    spot.y = this.y + dy * share;
    return true;
  }
}

const sample = (): TrackSample => ({ x: 0, y: 0, z: 0, heading: 0, curvature: 0 });
const HERE = sample();
const THERE = sample();

/**
 * Where something is on the ground. What comes the other way goes round the far
 * side of a roundabout, and `lateral` alone does not say so.
 */
const lies = (track: Track, s: number, lateral: number, dir: 1 | -1, out: TrackSample): TrackSample =>
  (dir === -1 && track.oncoming(s, lateral, out)) || track.toWorld(s, lateral, out);

/** The outline of a strip of road, up one side of it and back down the other. */
function strip(
  track: Track, from: number, to: number,
  left: (s: number) => number, right: (s: number) => number, dir: 1 | -1 = 1,
): Loop {
  const loop: Loop = [];
  const n = Math.max(1, Math.ceil((to - from) / STEP));
  const add = (i: number, side: (s: number) => number): void => {
    const s = from + ((to - from) * i) / n;
    const p = lies(track, s, side(s), dir, THERE);
    loop.push(p.x, p.z);
  };
  for (let i = 0; i <= n; i++) add(i, left);
  for (let i = n; i >= 0; i--) add(i, right);
  return loop;
}

type Stretch = [from: number, to: number];

/**
 * The stretches from `from` to `to` where `is` holds, let out by a step at each end.
 * Any nearer each other than `apart` are one.
 */
function stretches(from: number, to: number, is: (s: number) => boolean, apart = 0): Stretch[] {
  const found: Stretch[] = [];
  for (let s = from; s <= to; s += STEP) {
    if (!is(s)) continue;
    const last = found[found.length - 1];
    if (last && s - STEP <= last[1] + apart) last[1] = Math.min(to, s + STEP);
    else found.push([Math.max(from, s - STEP), Math.min(to, s + STEP)]);
  }
  return found;
}

/** One length of our own road, with whatever there is to brake for along it. */
function lay(track: Track, middle: Spot, from: number, brake: readonly Stretch[]): Patch {
  // On into the next one, or there would be a hair of nothing between the two.
  const to = from + LENGTH + STEP;
  const left = (s: number): number => -track.edgeAt(s, -1);
  const right = (s: number): number => track.edgeAt(s, 1);
  const median = (s: number): number => track.medianAt(s);
  const patch: Patch = {
    x: middle.x, z: middle.z, reach: LENGTH / 2 + 40, slow: [], rails: [],
    loops: [
      strip(track, from, to, left, right),
      ...stretches(from, to, (s) => median(s) > 0)
        .map(([a, b]) => strip(track, a, b, (s) => -median(s), median)),
    ],
  };
  for (const stretch of brake) {
    const [a, b] = [Math.max(from, stretch[0]), Math.min(to, stretch[1])];
    if (a < b) patch.slow.push(strip(track, a, b, left, right));
  }
  for (const bridge of track.bridges) {
    const [a, b] = [Math.max(from, bridge.from), Math.min(to, bridge.to)];
    if (a < b) for (const side of [-1, 1]) patch.rails.push(rail(track, bridge, a, b, side));
  }
  return patch;
}

/** The edge of a bridge, splayed out at the ends the way maps have always had them. */
function rail(track: Track, bridge: Bridge, from: number, to: number, side: number): Loop {
  const line: Loop = [];
  const add = (s: number, out: number): void => {
    const p = track.toWorld(s, side * (track.edgeAt(s, side) + out), THERE);
    line.push(p.x, p.z);
  };
  if (from === bridge.from) add(from - 7, 13);
  for (let s = from; s < to; s += STEP) add(s, 5);
  add(to, 5);
  if (to === bridge.to) add(to + 7, 13);
  return line;
}

const plain = ({ x, z }: Spot, reach: number, ...loops: Loop[]): Patch =>
  ({ x, z, reach, loops, slow: [], rails: [] });

function arm(site: Site, { x, z, length }: Site['arms'][number], from: number): Patch {
  const half = ROUNDABOUT.arm;
  const at = (out: number, side: number): [number, number] =>
    [site.x + x * out - z * side, site.z + z * out + x * side];
  return plain(site, length + half, [
    ...at(from, -half), ...at(length, -half), ...at(length, half), ...at(from, half),
  ]);
}

/** A roundabout, less our own way through it. */
function circus(track: Track, ring: Ring): Patch[] {
  const circle = (radius: number): Loop =>
    Array.from({ length: 48 }, (_, i) => (i / 48) * Math.PI * 2)
      .flatMap((angle) => [ring.x + Math.cos(angle) * radius, ring.z + Math.sin(angle) * radius]);
  const { going, inside: within } = ROUNDABOUT;
  const [from, to] = [ring.enter - going, ring.leave + going];
  // Where the other half of our road has gone, there and back.
  const otherHalf = strip(
    track, from, to, (s) => -track.edgeAt(s, 1), (s) => -track.innerAt(s), -1,
  );
  return [
    plain(ring, to - from, otherHalf),
    plain(ring, ring.radius + track.halfWidth, circle(ring.radius + track.halfWidth), circle(ring.radius - within)),
    ...ring.arms.filter((a) => a.use === 'closed').map((a) => arm(ring, a, ring.radius)),
  ];
}

/** The river under a bridge, for as far as its valley runs before it closes in. */
function river(track: Track, bridge: Bridge): Patch {
  const loop: Loop = [];
  const add = (side: number, lateral: number): void => {
    const wide = 15 * (1 - smoothstep((Math.abs(lateral) - 190) / 70));
    const p = track.toWorld(bridge.feature.at + course(bridge, lateral) + side * wide, lateral, THERE);
    loop.push(p.x, p.z);
  };
  for (let lateral = -260; lateral <= 260; lateral += 13) add(1, lateral);
  for (let lateral = 260; lateral >= -260; lateral -= 13) add(-1, lateral);
  return { ...plain(track.sampleAt(bridge.feature.at), 290, loop), water: true };
}

export class Chart {
  readonly view = new View();
  /** Our road, as much of it as is in sight and coming up or just gone. */
  readonly route: Patch[] = [];
  /** Everything else that is in sight, lowest first. */
  readonly others: Patch[] = [];
  /** Who is on it, police last. Only the first `shown` of these. */
  readonly dots: Dot[] = [];
  shown = 0;
  /** How much further round to the left you are pointing than the map is, in radians. */
  turn = 0;
  /** The two ends of the finishing line. */
  readonly finish = { ax: 0, az: 0, bx: 0, bz: 0 };

  private track: Track | null = null;
  private lengths: (Patch | undefined)[] = [];
  private middles: Spot[] = [];
  private around: Patch[] = [];
  private brake: Stretch[] = [];
  private heading = 0;
  private ahead = 0;
  private s = 0;

  follow(world: World, dt: number, width: number, height: number): void {
    this.shown = 0;
    this.route.length = 0;
    this.others.length = 0;
    if (!(width > 0 && height > 0)) return;

    const { track, localRacer: me } = world;
    const elsewhere = track !== this.track || Math.abs(me.s - this.s) > MAP.jump;
    if (track !== this.track) this.survey(track, world.raceDistance);
    this.s = me.s;

    const here = track.toWorld(me.s, me.lateral, HERE);
    const ahead = lerp(MAP.ahead[0], MAP.ahead[1], clamp(me.speed / MAP.fastest, 0, 1));
    this.ahead = elsewhere ? ahead : damp(this.ahead, ahead, MAP.zoom, dt);
    this.heading = elsewhere ? here.heading : damp(this.heading, here.heading, MAP.swing, dt);
    this.turn = here.heading - this.heading;
    this.view.aim(here, this.heading, this.ahead, width, height);

    this.look(track, here, this.view.sight);
    for (const car of world.traffic.cars) {
      if (car.active) this.mark(track, 'car', car.s, car.lateral, car.dir, car.color);
    }
    for (const r of world.racers) if (r !== me) this.markRider(track, r, 'rival');
    if (world.cop) this.markRider(track, world.cop, 'police');
  }

  /** A new road. Nothing of the last one is kept. */
  private survey(track: Track, line: number): void {
    this.track = track;
    this.lengths = [];
    this.middles = [];
    for (let from = -RUNUP; from < track.length; from += LENGTH) {
      this.middles.push(track.sampleAt(from + LENGTH / 2));
    }
    const { pace } = track;
    // The way into a roundabout, the ring and the way out are the one thing to slow for.
    this.brake = stretches(0, track.length, (s) => pace.cornerAt(s) < MAP.slow, 40);
    this.around = [
      ...track.bridges.map((b) => river(track, b)),
      ...track.junctions.flatMap((j) => j.arms.map((a) => arm(j, a, 0))),
      ...track.rings.flatMap((r) => circus(track, r)),
    ];
    const { finish } = this;
    const left = track.toWorld(line, -track.edgeAt(line, -1) - 10, THERE);
    finish.ax = left.x;
    finish.az = left.z;
    const right = track.toWorld(line, track.edgeAt(line, 1) + 10, THERE);
    finish.bx = right.x;
    finish.bz = right.z;
  }

  private look(track: Track, here: Spot, sight: number): void {
    const near = (p: Spot, reach: number): boolean =>
      (p.x - here.x) ** 2 + (p.z - here.z) ** 2 < (sight + reach) ** 2;
    for (const patch of this.around) if (near(patch, patch.reach)) this.others.push(patch);
    for (let i = 0; i < this.middles.length; i++) {
      const middle = this.middles[i]!;
      if (!near(middle, LENGTH / 2 + 40)) continue;
      const from = i * LENGTH - RUNUP;
      const patch = this.lengths[i] ??= lay(track, middle, from, this.brake);
      const along = Math.abs(from + LENGTH / 2 - this.s) < MAP.along;
      (along ? this.route : this.others).push(patch);
    }
  }

  private markRider(track: Track, r: Racer, kind: 'rival' | 'police'): void {
    const dot = this.mark(track, kind, r.s, r.lateral, 1, r.color);
    if (!dot) return;
    dot.down = r.state === 'down' || r.state === 'busted';
    // Whoever is home or out of it is not up the road from anybody.
    if (dot.pinned && (r.finishTime != null || r.state === 'finished' || r.state === 'busted')) this.shown--;
  }

  /** Cars are only there if they are in sight; riders are always somewhere. */
  private mark(
    track: Track, kind: Dot['kind'], s: number, lateral: number, dir: 1 | -1, color: number,
  ): Dot | null {
    const { view } = this;
    const at = lies(track, s, lateral, dir, THERE);
    const dot = this.dots[this.shown] ??= { kind, x: 0, y: 0, color, pinned: false, down: false };
    view.project(at.x, at.z, dot);
    if (kind === 'car' && (dot.x < 0 || dot.y < 0 || dot.x > view.width || dot.y > view.height)) return null;
    dot.kind = kind;
    dot.color = color;
    dot.down = false;
    dot.pinned = kind !== 'car' && view.pin(dot);
    this.shown++;
    return dot;
  }
}

const INK = {
  road: '#d3d9e4',
  /** Round the road, so that it stands off whatever it crosses. */
  casing: 'rgba(6, 8, 12, 0.9)',
  other: '#566074',
  water: '#1f5d8c',
  slow: '#ffb020',
  you: '#ff5a1f',
  car: '#333c4d',
  dark: '#0b0d12',
  light: '#f4f6fb',
  blue: '#2f8bff',
  red: '#ff2d3d',
};
const CHEQUER = [3, 3];
const NONE: number[] = [];
const FULL = Math.PI * 2;

function drawn(lines: readonly Loop[], close: boolean): Path2D {
  const path = new Path2D();
  for (const line of lines) {
    for (let i = 0; i < line.length; i += 2) {
      if (i === 0) path.moveTo(line[0]!, line[1]!);
      else path.lineTo(line[i]!, line[i + 1]!);
    }
    if (close) path.closePath();
  }
  return path;
}

export class Minimap {
  private readonly chart = new Chart();
  private readonly pen: CanvasRenderingContext2D | null;
  private readonly colours = new Map<number, string>();
  private readonly still = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly arrow = new Path2D('M0 -9.5 L6.8 7 L0 3.4 L-6.8 7 Z');
  /** Of the canvas, in the page's pixels, and how many real ones there are to each. */
  private width = 0;
  private height = 0;
  private density = 0;
  /** How big everybody is drawn: smaller on a small map, but never too small to see. */
  private size = 1;
  private time = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.pen = canvas.getContext('2d');
    // Asked for its size on every frame, the browser would have to lay the page out
    // again for the answer.
    new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]!.contentRect;
      this.width = box.width;
      this.height = box.height;
      this.size = clamp(Math.min(box.width, box.height) / 190, 0.74, 1);
      this.density = 0;
    }).observe(canvas);
  }

  /** Leave nothing to be seen when the next race puts the map back up. */
  clear(): void {
    this.canvas.width = 0;
    this.density = 0;
  }

  update(world: World, dt: number): void {
    const { pen, chart } = this;
    if (!pen) return;
    this.time += dt;
    chart.follow(world, dt, this.width, this.height);
    if (!this.width || !this.height) return;
    this.fit();

    const { view } = chart;
    const k = this.density;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.clearRect(0, 0, this.canvas.width, this.canvas.height);
    pen.setTransform(k * view.a, k * view.b, k * view.c, k * view.d, k * view.e, k * view.f);
    this.drawRoads(pen, 1 / view.scale);
    pen.setTransform(k, 0, 0, k, 0, 0);
    this.drawFinish(pen);
    this.drawDots(pen);
    pen.translate(view.x, view.y);
    pen.rotate(-chart.turn);
    pen.scale(this.size, this.size);
    pen.lineJoin = 'round';
    pen.lineWidth = 3.4;
    pen.strokeStyle = INK.dark;
    pen.stroke(this.arrow);
    pen.fillStyle = INK.you;
    pen.fill(this.arrow);
  }

  /** As many pixels as the screen really has, or it would be a blur on a good one. */
  private fit(): void {
    const density = Math.min(3, window.devicePixelRatio || 1);
    if (density === this.density) return;
    this.density = density;
    this.canvas.width = Math.round(this.width * density);
    this.canvas.height = Math.round(this.height * density);
  }

  /** `px` is a pixel, in metres. */
  private drawRoads(pen: CanvasRenderingContext2D, px: number): void {
    const { route, others } = this.chart;
    for (const p of others) {
      pen.fillStyle = p.water ? INK.water : INK.other;
      pen.fill(p.path ??= drawn(p.loops, true), 'evenodd');
    }
    pen.strokeStyle = INK.casing;
    pen.lineWidth = 3 * px;
    for (const p of route) pen.stroke(p.path ??= drawn(p.loops, true));
    pen.fillStyle = INK.road;
    for (const p of route) pen.fill(p.path!, 'evenodd');
    pen.fillStyle = INK.slow;
    for (const p of route) if (p.slow.length) pen.fill(p.slowPath ??= drawn(p.slow, true));
    pen.strokeStyle = INK.light;
    pen.lineWidth = 1.4 * px;
    for (const p of route) if (p.rails.length) pen.stroke(p.railPath ??= drawn(p.rails, false));
  }

  /** Two rows of squares, black and white. */
  private drawFinish(pen: CanvasRenderingContext2D): void {
    const { view, finish } = this.chart;
    const a = view.project(finish.ax, finish.az);
    const b = view.project(finish.bx, finish.bz);
    if (Math.max(a.y, b.y) < -9 || Math.min(a.y, b.y) > view.height + 9) return;
    if (Math.max(a.x, b.x) < -9 || Math.min(a.x, b.x) > view.width + 9) return;
    const long = Math.hypot(b.x - a.x, b.y - a.y);
    const [ox, oy] = [(-(b.y - a.y) / long) * 1.5, ((b.x - a.x) / long) * 1.5];
    const line = (side: number): void => {
      pen.beginPath();
      pen.moveTo(a.x + ox * side, a.y + oy * side);
      pen.lineTo(b.x + ox * side, b.y + oy * side);
      pen.stroke();
    };
    pen.strokeStyle = INK.dark;
    pen.lineWidth = 8;
    line(0);
    pen.strokeStyle = INK.light;
    pen.lineWidth = 3;
    pen.setLineDash(CHEQUER);
    line(-1);
    pen.lineDashOffset = 3;
    line(1);
    pen.lineDashOffset = 0;
    pen.setLineDash(NONE);
  }

  private drawDots(pen: CanvasRenderingContext2D): void {
    const { dots, shown } = this.chart;
    const half = 1.5 * this.size;
    pen.fillStyle = INK.car;
    pen.beginPath();
    for (let i = 0; i < shown; i++) {
      const { kind, x, y } = dots[i]!;
      if (kind === 'car') pen.rect(x - half, y - half, half * 2, half * 2);
    }
    pen.fill();
    for (let i = 0; i < shown; i++) {
      const dot = dots[i]!;
      if (dot.kind === 'rival') this.drawRival(pen, dot);
      else if (dot.kind === 'police') this.drawPolice(pen, dot);
    }
  }

  private drawRival(pen: CanvasRenderingContext2D, { x, y, color, pinned, down }: Dot): void {
    let colour = this.colours.get(color);
    if (!colour) this.colours.set(color, colour = `#${color.toString(16).padStart(6, '0')}`);
    pen.globalAlpha = down ? 0.4 : 1;
    // A dark ring to stand off the road and a light one to stand off the dark.
    const r = pinned ? 2.6 : 3.8;
    this.disc(pen, x, y, r + 2, INK.dark);
    this.disc(pen, x, y, r + 1.1, INK.light);
    this.disc(pen, x, y, r, colour);
    pen.globalAlpha = 1;
  }

  /** Half blue and half red, changing places, in a glow of whichever is on. */
  private drawPolice(pen: CanvasRenderingContext2D, { x, y }: Dot): void {
    const over = !this.still.matches && (this.time * 2.4) % 1 < 0.5;
    const [left, right] = over ? [INK.red, INK.blue] : [INK.blue, INK.red];
    pen.globalAlpha = 0.4;
    this.disc(pen, x, y, 11, left);
    pen.globalAlpha = 1;
    this.disc(pen, x, y, 6.4, INK.light);
    this.disc(pen, x, y, 5, right);
    pen.fillStyle = left;
    pen.beginPath();
    pen.arc(x, y, 5 * this.size, Math.PI / 2, Math.PI * 1.5);
    pen.fill();
  }

  private disc(pen: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(x, y, r * this.size, 0, FULL);
    pen.fill();
  }
}
