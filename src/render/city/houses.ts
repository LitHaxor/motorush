// Houses in the country: pitched roofs with an underside and an edge, walls
// that go down to the ground whichever way it slopes, chimneys, porches, and the
// church, barn or temple they stand round.
//
// All of them face +z, like the city's buildings, with their front wall at z = 0.

import type { Builder } from './builder';
import { door } from './buildings';
import type { Village } from './districts';
import type { WallStyle } from './facade';
import type { Paint } from './shape';
import { SIGNS, TRADES } from './signs';
import { paint, plain, rgb, shade, type Rgb, type SkinName } from './skins';

const CLEAR: Rgb = [0.02, 0.024, 0.028];

function wall(skin: SkinName, tint: number | Rgb, rest: Partial<WallStyle> = {}): WallStyle {
  return {
    skin, tint: typeof tint === 'number' ? rgb(tint) : tint, windows: 'sash', bay: 2.8, floor: 2.7,
    hole: [0.33, 0.67, 0.34, 0.8], recess: 0.24, frame: rgb(0xe8e4da), mirror: 0, glass: CLEAR, lit: 0.55, ...rest,
  };
}

interface Roofed {
  /** Along the ridge, and across it. */
  w: number;
  d: number;
  /** Where the walls stop and the roof starts, and how much it climbs. */
  eaves: number;
  rise: number;
  /** How far it hangs over, at the eaves and past the gables. */
  over: number;
  verge: number;
  roof: Paint;
  trim: Paint;
  walls: WallStyle;
  /** The gable ends, if they are different. */
  gable?: WallStyle;
  /** Ridge running toward the road instead of along it. */
  endOn?: boolean;
  /** Walls below this are something else: a stone or plastered ground floor. */
  base?: { tall: number; walls: WallStyle };
  thick?: number;
}

/**
 * Four walls and a pitched roof. The middle of the front wall is at `x`, `z`;
 * the house goes back from there.
 */
function gabled(b: Builder, x: number, z: number, h: Roofed): void {
  const { eaves, rise, over, verge, walls, trim, roof, thick = 0.17 } = h;
  const gable = h.gable ?? walls;
  const across = h.endOn ? h.d : h.w;
  const back = h.endOn ? h.w : h.d;
  const x0 = x - across / 2;
  const x1 = x + across / 2;
  const z0 = z - back;
  const y0 = h.base?.tall ?? 0;
  const seed = b.rng();

  // Footings, down into whatever the ground does.
  b.paint(paint('rubble', 0x8a847a)).box(x, -2.4, z - back / 2, across + 0.1, 2.4 + 0.22, back + 0.1);
  if (h.base) b.volume(x0, x1, z0, z, 0, y0, { front: h.base.walls, side: h.base.walls }, { seed });

  /** One wall, with a point on it if it is under a gable. */
  const side = (sx: number, sz: number, turn: number, len: number, pointed: boolean, style: WallStyle): void => {
    const fit = { ...style, bay: len / Math.max(1, Math.round(len / style.bay)) };
    const tall = eaves - y0;
    b.wall(sx, y0, sz, turn, pointed
      ? [[0, 0], [len, 0], [len, tall], [len / 2, tall + rise], [0, tall]] : [[0, 0], [len, 0], [len, tall], [0, tall]], fit, { to: Math.max(0.1, Math.floor(tall / style.floor) * style.floor), seed });
  };
  const ends = Boolean(h.endOn);
  side(x0, z, 0, across, ends, ends ? gable : walls);
  side(x1, z0, Math.PI, across, ends, ends ? gable : walls);
  side(x1, z, Math.PI / 2, back, !ends, ends ? walls : gable);
  side(x0, z0, -Math.PI / 2, back, !ends, ends ? walls : gable);

  // The roof, as two slabs. Worked out with the ridge along `r` and then laid
  // whichever way the house faces.
  const half = (ends ? across : back) / 2;
  const len = (ends ? back : across) / 2 + verge;
  const slope = rise / half;
  const low = eaves - over * slope;
  const top = eaves + rise + thick * 0.6;
  const s = b.solid;
  const put = (r: number, y: number, o: number): [number, number, number] => (ends ? [x + o, y, z - back / 2 + r] : [x + r, y, z - back / 2 + o]);
  for (const e of [-1, 1] as const) {
    const out = e * (half + over);
    // Which way round depends on which side it is and which way the house is.
    const face = (...p: [number, number, number][]): void => s.sheet(...((e > 0) !== ends ? p : [...p].reverse()));
    b.paint(roof);
    const [a, c, d1, f] = [put(-len, low + thick, out), put(len, low + thick, out), put(len, top + thick * 0.4, 0), put(-len, top + thick * 0.4, 0)];
    // Starting along the eaves, so that courses of tiles run level.
    if ((e > 0) !== ends) s.sheet(a, c, d1, f);
    else s.sheet(c, a, f, d1);
    b.paint(trim);
    face(put(-len, low, out), put(-len, top - thick * 0.7, 0), put(len, top - thick * 0.7, 0), put(len, low, out));
    face(put(-len, low, out), put(len, low, out), put(len, low + thick, out), put(-len, low + thick, out));
    for (const r of [-len, len]) {
      const edge: [number, number, number][] = [put(r, low, out), put(r, low + thick, out), put(r, top + thick * 0.4, 0), put(r, top - thick * 0.7, 0)];
      s.sheet(...edge);
      s.sheet(...edge.reverse());
    }
  }
  b.paint(roof);
  const ridge = put(0, top + thick * 0.2, 0);
  s.box(ridge[0], ridge[1], ridge[2], ends ? 0.24 : len * 2, 0.16, ends ? len * 2 : 0.24, true);
}

/** Sills, a lamp by the door, the door itself, and the light it gives. */
function front(b: Builder, x: number, z: number, colour: number, stone: Paint, lamp = true): void {
  door(b, x, z + 0.02, colour, stone, 2.1, 0.98);
  if (!lamp) return;
  b.thing('walllamp', x + 0.95, 2.05, z + 0.02);
  b.glow(x + 0.95, 2, z + 0.7, 0xffb468, 26);
}

function stack(b: Builder, x: number, z: number, y: number, tall: number, p: Paint, smoking: boolean): void {
  b.paint(p).box(x, y - 2.2, z, 0.72, tall + 2.2, 0.62);
  b.paint(paint('concrete', 0xa49c8e)).box(x, y + tall, z, 0.86, 0.1, 0.76, true);
  b.paint(plain(0xa8603a, 1.3)).tube(x, y + tall + 0.1, z, 0.14, 0.11, 0.42, 8);
  if (smoking) b.smoke(x, y + tall + 0.6, z);
}

/** Beds of something along the foot of a wall. */
function flowers(b: Builder, x0: number, x1: number, z: number): void {
  for (let x = x0; x <= x1; x += 0.85) if (b.rng.chance(0.8)) b.plant('bush', x, -0.12, z + b.rng.range(-0.15, 0.15), b.rng.range(1.9, 3.4));
}

export interface HouseSpot {
  /** How wide the plot is. */
  room: number;
  night: number;
}

// ------------------------------------------------------------------- alpine

function chalet(b: Builder): void {
  const { rng } = b;
  const w = rng.range(9, 12);
  const d = rng.range(9.5, 12);
  const wood = rng.pick([0x6b4427, 0x5a3820, 0x7d5230, 0x4c3222]);
  const timber = wall('siding', wood, { hole: [0.3, 0.7, 0.3, 0.78], bay: 2.6, frame: rgb(0xefe8d8), shutters: rgb(rng.pick([0x2f5a3c, 0x8a2f24, 0x39506b, 0x4a3524])), recess: 0.14 });
  const lime = wall('plaster', 0xe6e0d2, { hole: [0.32, 0.68, 0.36, 0.78], recess: 0.3, shutters: timber.shutters });
  const floors = rng.int(1, 2);
  const base = 2.7;
  const eaves = base + floors * 2.6 - 0.35;
  timber.floor = (eaves - base) / floors;
  gabled(b, 0, 0, {
    w: d, d: w, eaves, rise: w * 0.24, over: 1.35, verge: 1.5, roof: paint('slate', rng.pick([0x6f6a62, 0x5b5650, 0x7b6a58])),
    trim: paint('planks', shade(rgb(wood), 0.75)), walls: timber, endOn: true, base: { tall: base, walls: lime }, thick: 0.24,
  });
  // A balcony right across the front, on carved ends, full of geraniums.
  const dark = paint('planks', shade(rgb(wood), 0.7));
  for (let f = 0; f < floors; f++) {
    const y = base + f * 2.6;
    b.paint(dark).box(0, y - 0.12, 0.62, w + 0.2, 0.12, 1.24, true);
    b.solid.box(0, y + 0.92, 1.18, w + 0.2, 0.09, 0.09, true);
    for (let x = -w / 2; x <= w / 2; x += 0.17) b.solid.box(x, y, 1.18, 0.115, 0.9, 0.03);
    for (const x of [-w / 2 - 0.05, 0, w / 2 + 0.05]) b.solid.box(x, y, 1.18, 0.13, 1.05, 0.13);
    for (let x = -w / 2 + 0.7; x < w / 2; x += 1.45) {
      b.paint(dark).box(x, y + 0.72, 1.33, 1.1, 0.19, 0.2, true);
      b.paint(plain(rng.pick([0xb8232a, 0xc4304a, 0xd8d2c8]), 1.4));
      for (let k = 0; k < 7; k++) b.solid.tube(x - 0.45 + k * 0.15, y + 0.88, 1.34 + (k % 2) * 0.07, 0.09, 0.05, 0.13, 5);
    }
    if (rng.chance(0.3)) b.person(rng.pick(['idle', 'drink', 'phone_talk']), rng.range(-w / 3, w / 3), y, 0.7, rng.range(-0.4, 0.4));
  }
  b.paint(dark);
  for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) b.solid.bar(x, base - 0.9, 0.05, x, base - 0.1, 0.95, 0.14);
  front(b, rng.pick([-1, 1]) * w * 0.2, 0, rng.pick([0x5b3a22, 0x2f4f3a, 0x6b2a20]), paint('concrete', 0xb8b0a2));
  stack(b, w * 0.18, -d * 0.55, eaves + w * 0.2, 1.3, paint('plaster', 0xd8d0c0), rng.chance(0.75));
  if (rng.chance(0.75)) b.thing('woodpile', w / 2 + 0.45, 0, -d * 0.4, Math.PI / 2);
  if (rng.chance(0.5)) b.thing('bench', -w * 0.3, 0, 0.5);
  flowers(b, -w / 2 + 0.6, w / 2 - 0.6, 0.55);
}

function alpineChurch(b: Builder): void {
  const lime = wall('plaster', 0xeae5d8, { windows: 'works', bay: 3.6, floor: 5.4, hole: [0.3, 0.7, 0.24, 0.84], recess: 0.4, frame: rgb(0x3a3f44), lit: 0.8 });
  const slate = paint('slate', 0x4e5358);
  gabled(b, 0, 0, { w: 17, d: 9, eaves: 6, rise: 5.6, over: 0.5, verge: 0.5, roof: slate, trim: paint('planks', 0x5a3d28), walls: lime, gable: { ...lime, windows: 'none' }, endOn: true });
  b.paint(paint('concrete', 0xb8b0a2)).box(0, 0, 0.2, 4.4, 0.2, 1.4);
  door(b, 0, 0.05, 0x4a2f1c, paint('concrete', 0xb0a795), 3, 1.7);
  // The tower, and a spire you can see from the next valley.
  const t = wall('plaster', 0xe4dece, { windows: 'works', bay: 4.4, floor: 4, hole: [0.36, 0.64, 0.4, 0.86], recess: 0.4, frame: rgb(0x2b2f33), lit: 0 });
  b.volume(-9.4, -5, -6.4, -2, 0, 15, { front: t, side: t }, { from: 10, to: 15 });
  const s = b.paint(slate);
  const p: [number, number][] = [[-9.7, -1.7], [-4.7, -1.7], [-4.7, -6.7], [-9.7, -6.7]];
  p.forEach(([x, z], i) => {
    const [nx, nz] = p[(i + 1) % 4]!;
    s.sheet([x, 15, z], [nx, 15, nz], [-7.2, 27, -4.2]);
  });
  b.paint(plain(0xc9a23c, 0.4, 0.9));
  s.box(-7.2, 27, -4.2, 0.08, 1.7, 0.08);
  s.box(-7.2, 27.9, -4.2, 0.75, 0.08, 0.08, true);
  b.paint(plain(0xf0ead8)).tube(-7.2, 12.4, -1.96, 0.9, 0.9, 0.02, 20);
  clock(b, -7.2, 13.4, -1.95);
}

function clock(b: Builder, x: number, y: number, z: number): void {
  const s = b.paint(plain(0x20242a, 0.6));
  const ring = (r: number, at: number): void => {
    const p: [number, number, number][] = Array.from({ length: 20 }, (_, i) => {
      const a = (i / 20) * Math.PI * 2;
      return [x + Math.cos(a) * r, y + Math.sin(a) * r, at];
    });
    s.sheet(...p);
  };
  ring(0.95, z);
  b.paint(plain(0xf3ecd8, 0.8, 0, 0.12));
  ring(0.84, z + 0.02);
  b.paint(plain(0x20242a, 0.6));
  s.bar(x, y, z + 0.04, x + 0.4, y + 0.2, z + 0.04, 0.05);
  s.bar(x, y, z + 0.04, x - 0.18, y + 0.62, z + 0.04, 0.04);
}

// -------------------------------------------------------------------- stone

function cottage(b: Builder): void {
  const { rng } = b;
  const w = rng.range(8, 13);
  const d = rng.range(5.8, 7.2);
  const thatched = rng.chance(0.38);
  const hue = rng.pick([0xa3947a, 0x959084, 0x9d9380, 0xb0a48c]);
  const stone = wall(rng.chance(0.82) ? 'rubble' : 'plaster', hue, { recess: 0.36, hole: [0.35, 0.65, 0.36, 0.78], bay: rng.range(2.5, 3), floor: 2.5 });
  const floors = rng.chance(0.6) ? 2 : 1;
  const eaves = floors * 2.5 + 0.35;
  const roof = thatched ? paint('thatch', rng.pick([0x9a7f4e, 0x7d6a48])) : paint('slate', rng.pick([0x5d6166, 0x6a645a, 0x54585c]));
  gabled(b, 0, 0, {
    w, d, eaves, rise: d * (thatched ? 0.62 : 0.5), over: thatched ? 0.55 : 0.3, verge: thatched ? 0.45 : 0.18,
    roof, trim: thatched ? paint('thatch', 0x7d6a42) : paint('planks', 0xe2ddd0), walls: stone, gable: { ...stone, windows: rng.chance(0.4) ? 'sash' : 'none' }, thick: thatched ? 0.42 : 0.14,
  });
  const brickwork = paint(rng.chance(0.6) ? 'rubble' : 'brick', rng.chance(0.6) ? hue : 0x9a5a44);
  const top = eaves + d * (thatched ? 0.62 : 0.5);
  stack(b, -w / 2 + 0.5, -d / 2, top, 0.95, brickwork, rng.chance(0.7));
  if (rng.chance(0.55)) stack(b, w / 2 - 0.5, -d / 2, top, 0.95, brickwork, false);
  const bays = Math.max(1, Math.round(w / stone.bay));
  // Under the wall between two windows, where a door has room.
  const x = -w / 2 + (w / bays) * Math.max(1, Math.floor(bays / 2));
  front(b, x, 0, rng.pick([0x2b4a5e, 0x5a2a26, 0x2f4a34, 0x7a8a72, 0xc9c2ae]), paint('concrete', 0xb3a98f));
  if (rng.chance(0.45)) {
    // A porch, tiled like the roof.
    const s = b.paint(roof);
    s.sheet([x - 1.05, 2.3, 1.15], [x, 3, 1.15], [x, 3, 0], [x - 1.05, 2.3, 0]);
    s.sheet([x, 3, 1.15], [x + 1.05, 2.3, 1.15], [x + 1.05, 2.3, 0], [x, 3, 0]);
    b.paint(paint('planks', 0x6a5038));
    s.sheet([x - 0.95, 2.28, 1.1], [x + 0.95, 2.28, 1.1], [x, 2.94, 1.1]);
    for (const e of [-0.92, 0.92]) s.box(x + e, 0, 1.05, 0.11, 2.32, 0.11);
  }
  flowers(b, -w / 2 + 0.5, x - 0.9, 0.5);
  flowers(b, x + 0.9, w / 2 - 0.5, 0.5);
  if (rng.chance(0.4)) {
    // A lower wing on one end.
    const e = rng.pick([-1, 1]);
    gabled(b, e * (w / 2 + 2.2), -0.9, { w: 4.6, d: d - 1.4, eaves: 2.4, rise: (d - 1.4) * 0.48, over: 0.25, verge: 0.15, roof, trim: paint('planks', 0xe2ddd0), walls: { ...stone, bay: 4.6 }, gable: { ...stone, windows: 'none' } });
  }
}

function stoneChurch(b: Builder): void {
  const hue = 0x9c9482;
  const stone = wall('rubble', hue, { windows: 'works', bay: 3.4, floor: 5, hole: [0.3, 0.7, 0.24, 0.86], recess: 0.45, frame: rgb(0x33383c), lit: 0.75 });
  const slate = paint('slate', 0x565b60);
  gabled(b, 1.5, -3, { w: 16, d: 8.4, eaves: 5.3, rise: 4.6, over: 0.25, verge: 0.2, roof: slate, trim: paint('concrete', 0xa79c86), walls: stone, gable: { ...stone, bay: 8.4, hole: [0.32, 0.68, 0.2, 0.92] } });
  const t = { ...stone, bay: 5.2, floor: 4.4, hole: [0.36, 0.64, 0.34, 0.86] as const, lit: 0 };
  b.volume(-11.7, -6.5, -9.8, -4.6, 0, 14.4, { front: t, side: t }, { from: 9, to: 13.6 });
  b.paint(paint('rubble', 0x6e6656)).box(-9.1, -2, -7.2, 5.6, 2.2, 5.6);
  b.paint(paint('concrete', 0xa79c86));
  b.solid.box(-9.1, 14.2, -7.2, 5.6, 0.3, 5.6, true);
  for (let i = 0; i < 4; i++) for (const e of [-1, 1]) {
    b.solid.box(-9.1 - 2.4 + i * 1.6, 14.5, -7.2 + e * 2.55, 0.8, 0.85, 0.42);
    b.solid.box(-9.1 + e * 2.55, 14.5, -7.2 - 2.4 + i * 1.6, 0.42, 0.85, 0.8);
  }
  for (const x of [-6, -1.5, 3, 7.5]) b.solid.box(x + 1.4, 0, -2.75, 0.6, 3.6, 0.9);
  clock(b, -9.1, 12.4, -4.56);
  b.at(b.point(-9.1, 0, -4.6).x, b.y, b.point(-9.1, 0, -4.6).z, b.yaw);
  door(b, 0, 0.03, 0x3f2a1c, paint('concrete', 0xa79c86), 2.7, 1.5);
  // Those who have stopped here for good.
  for (let i = 0; i < 16; i++) {
    const p = paint('concrete', b.rng.pick([0x9b978c, 0x86847a, 0xaaa598]));
    b.paint(p).box(4 + (i % 6) * 2 + b.rng.range(-0.3, 0.3), -0.3, 2.6 + Math.floor(i / 6) * 2.1, 0.6, 1 + b.rng.range(0, 0.4), 0.13);
  }
}

// ------------------------------------------------------------------ coastal

function whitewashed(b: Builder): void {
  const { rng } = b;
  const w = rng.range(7, 11);
  const d = rng.range(6.5, 9);
  const floors = rng.int(1, 2);
  const blue = rng.pick([0x2a6fa8, 0x3f86b4, 0x2f7f7a, 0x7a5a3a]);
  const lime = wall('plaster', rng.pick([0xf0ece2, 0xf3efe6, 0xe9dfc9]), { bay: rng.range(2.6, 3.2), floor: 2.8, hole: [0.35, 0.65, 0.3, 0.78], recess: 0.34, frame: rgb(blue), shutters: rgb(blue) });
  const eaves = floors * 2.8 + 0.25;
  const tiles = paint('clay', rng.pick([0xb8653a, 0xc4744a, 0xa85c38]));
  const white = paint('plaster', 0xefeade);
  if (rng.chance(0.62)) {
    gabled(b, 0, 0, { w, d, eaves, rise: d * 0.21, over: 0.35, verge: 0.18, roof: tiles, trim: white, walls: lime, gable: { ...lime, windows: 'none' }, thick: 0.13 });
  } else {
    // Flat, with somewhere to sit out on top.
    b.paint(paint('rubble', 0xb5ada0)).box(0, -2.4, -d / 2, w + 0.1, 2.6, d + 0.1);
    b.volume(-w / 2, w / 2, -d, 0, 0, eaves, { front: lime, side: lime });
    const s = b.paint(paint('concrete', 0xcfc8b8));
    s.sheet([-w / 2, eaves, 0], [w / 2, eaves, 0], [w / 2, eaves, -d], [-w / 2, eaves, -d]);
    b.paint(white);
    for (const [x, z, a, c] of [[0, -0.13, w, 0.26], [0, -d + 0.13, w, 0.26], [-w / 2 + 0.13, -d / 2, 0.26, d], [w / 2 - 0.13, -d / 2, 0.26, d]] as const) s.box(x, eaves, z, a, 0.8, c);
    if (rng.chance(0.6)) {
      // A roof of canes on four posts.
      b.paint(paint('planks', 0x8a6a48));
      for (const x of [-1.5, 1.5]) for (const z of [-1.2, -4]) s.box(x, eaves, z, 0.12, 2.3, 0.12);
      for (let i = 0; i < 12; i++) s.box(-1.8 + i * 0.33, eaves + 2.3, -2.6, 0.07, 0.06, 3.4, true);
      b.thing('plasticchair', -0.7, eaves, -2.4, 0.6);
      b.thing('plasticchair', 0.8, eaves, -2.6, -0.5);
    }
  }
  const x = rng.pick([-1, 1]) * w * 0.22;
  front(b, x, 0, blue, white);
  if (floors > 1 && rng.chance(0.5)) {
    for (let k = -1; k <= 1; k++) b.thing('balcony', -x + k * 0.9, 2.8, 0, 0, [0.9, 1, 0.8]);
  }
  if (rng.chance(0.55)) {
    // Steps up the side of the house.
    const e = -Math.sign(x);
    b.paint(white);
    for (let i = 0; i < 12; i++) b.solid.box(e * (w / 2 + 0.55), -0.6, -0.6 - i * 0.36, 1.05, 0.6 + (i + 1) * 0.2, 0.37);
  }
  if (rng.chance(0.7)) {
    // Vines over the door.
    b.paint(paint('planks', 0x7a5c3e));
    for (const px of [x - 1.5, x + 1.5]) b.solid.box(px, 0, 2.1, 0.1, 2.4, 0.1);
    for (let i = 0; i < 8; i++) b.solid.box(x - 1.6 + i * 0.46, 2.4, 1.1, 0.06, 0.06, 2.3, true);
    for (let i = 0; i < 5; i++) b.plant('bush', x - 1.5 + i * 0.75, 2.2, 1.7 + (i % 2) * 0.4, rng.range(2.4, 3.6));
    b.thing('cafetable', x + 2.4, 0, 1.5);
    b.thing('cafechair', x + 2.4, 0, 2.25, Math.PI);
    b.thing('cafechair', x + 3.1, 0, 1.4, -Math.PI / 2);
    if (rng.chance(0.6)) b.person('sit_table_idle', x + 2.4, 0, 2.25, Math.PI);
  }
  for (let i = 0; i < 4; i++) if (rng.chance(0.6)) b.thing(rng.pick(['potplant', 'potplant2']), rng.range(-w / 2, w / 2), 0, 0.5, rng() * 6, rng.range(0.8, 1.2));
}

function chapel(b: Builder): void {
  const lime = wall('plaster', 0xf4f0e6, { windows: 'works', bay: 4, floor: 5, hole: [0.36, 0.64, 0.4, 0.82], recess: 0.45, frame: rgb(0x2a6fa8), lit: 0.7 });
  const white = paint('plaster', 0xf2eee4);
  b.volume(-5, 5, -13, 0, 0, 6.6, { front: { ...lime, windows: 'none' }, side: lime });
  b.paint(paint('rubble', 0xb5ada0)).box(0, -2.4, -6.5, 10.1, 2.6, 13.1);
  const s = b.paint(white);
  s.box(0, 6.5, -6.5, 10.3, 0.3, 13.3, true);
  // A gable with bells in it, and a blue dome behind.
  b.volume(-2.6, 2.6, -1, 0, 6.6, 10.6, { front: { ...lime, windows: 'none' } });
  b.paint(plain(0x1b2a34));
  for (const x of [-1.1, 1.1]) s.box(x, 7.4, -0.5, 0.95, 1.9, 1.04);
  b.paint(plain(0xb08a3e, 0.4, 0.9));
  for (const x of [-1.1, 1.1]) s.tube(x, 7.7, 0, 0.36, 0.16, 0.6, 10);
  const blue = plain(0x2c6ea6, 0.7);
  b.paint(white).tube(0, 6.6, -8, 3.4, 3.4, 1.7, 20, false);
  b.paint(blue);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    const c = ((i + 1) / 6) * (Math.PI / 2);
    s.tube(0, 8.3 + Math.sin(a) * 3.3, -8, Math.cos(a) * 3.5, Math.max(0.02, Math.cos(c) * 3.5), (Math.sin(c) - Math.sin(a)) * 3.3, 20, false);
  }
  b.paint(white).box(0, 11.5, -8, 0.12, 1.3, 0.12);
  s.box(0, 12.2, -8, 0.7, 0.12, 0.12, true);
  door(b, 0, 0.03, 0x2a6fa8, white, 3, 1.7);
  b.paint(paint('slabs', 0xcdc6b6)).box(0, -0.3, 1.2, 6, 0.45, 2.4);
}

// --------------------------------------------------------------------- farm

function farmhouse(b: Builder): void {
  const { rng } = b;
  const w = rng.range(10, 13);
  const d = rng.range(7, 8.5);
  const boards = wall(rng.chance(0.65) ? 'siding' : 'brick', rng.chance(0.65) ? rng.pick([0xe4e0d4, 0xc9d0cc, 0xd8cda8]) : 0x95543e, { bay: 2.7, floor: 2.8, hole: [0.33, 0.67, 0.3, 0.82], recess: 0.13, shutters: rng.chance(0.5) ? rgb(rng.pick([0x2f4a3a, 0x26394a, 0x5a2a24])) : undefined });
  const eaves = 5.7;
  const roof = paint(rng.chance(0.6) ? 'slate' : 'sheet', rng.pick([0x5b5a58, 0x6b3a30, 0x4c5a5c]));
  const white = paint('planks', 0xe6e2d8);
  gabled(b, 0, 0, { w, d, eaves, rise: d * 0.42, over: 0.4, verge: 0.35, roof, trim: white, walls: boards });
  // A porch along the front, with a chair on it.
  const s = b.paint(paint('planks', 0x8d8478));
  s.box(0, -0.6, 1.2, w - 0.4, 0.95, 2.4);
  b.paint(roof);
  s.sheet([-w / 2, 2.75, 2.6], [w / 2, 2.75, 2.6], [w / 2, 3.35, 0], [-w / 2, 3.35, 0]);
  b.paint(white);
  s.sheet([w / 2, 2.73, 2.6], [-w / 2, 2.73, 2.6], [-w / 2, 3.33, 0], [w / 2, 3.33, 0]);
  s.box(0, 2.58, 2.5, w, 0.18, 0.12, true);
  for (let i = 0; i <= 4; i++) s.box(-w / 2 + 0.3 + ((w - 0.6) * i) / 4, 0.35, 2.42, 0.14, 2.25, 0.14);
  for (const e of [-1, 1]) {
    const cx = e * (w / 4 + 0.35);
    s.box(cx, 1.15, 2.42, w / 2 - 1.2, 0.06, 0.06, true);
    for (let i = 0; i < 14; i++) s.box(cx - (w / 2 - 1.3) / 2 + ((w / 2 - 1.3) * i) / 13, 0.4, 2.42, 0.04, 0.78, 0.04);
  }
  for (let i = 0; i < 3; i++) s.box(0, -0.6, 2.6 + i * 0.3, 1.5, 0.95 - i * 0.28, 0.3);
  b.thing('plasticchair', -w * 0.28, 0.35, 1.3, 0.3);
  if (rng.chance(0.65)) b.person('sit_chair_idle', -w * 0.28, 0.35, 1.3, 0.3);
  const y = b.y;
  b.at(b.x, y + 0.35, b.z, b.yaw);
  front(b, 0, 0, rng.pick([0x6a2a22, 0x2f4a3a]), white);
  b.at(b.x, y, b.z, b.yaw);
  stack(b, w / 2 - 0.9, -d / 2, eaves + d * 0.42, 1, paint('brick', 0x8a4a38), rng.chance(0.7));
}

export function barn(b: Builder): void {
  const { rng } = b;
  const w = rng.range(10, 13);
  const d = rng.range(15, 20);
  const red = rng.pick([0x7d2a20, 0x6b2820, 0x5c4a3a, 0x8a8a84]);
  const boards = wall('planks', red, { windows: 'none' });
  const eaves = 4.6;
  const roof = paint('sheet', rng.pick([0x7c8184, 0x6a4034, 0x8f9290]), { rough: 1.1 });
  const white = paint('planks', 0xe4e0d6);
  // Two pitches, the lower one steep: that is a hay loft.
  const knee = eaves + 2.7;
  const top = eaves + 4.4;
  const kx = w * 0.32;
  b.paint(paint('rubble', 0x8a847a)).box(0, -2.4, -d / 2, w + 0.1, 2.7, d + 0.1);
  for (const [z, turn] of [[0, 0], [-d, Math.PI]] as const) {
    b.wall(turn ? w / 2 : -w / 2, 0, z, turn, [[0, 0], [w, 0], [w, eaves], [w / 2 + kx, knee], [w / 2, top], [w / 2 - kx, knee], [0, eaves]], boards);
  }
  b.wall(w / 2, 0, 0, Math.PI / 2, [[0, 0], [d, 0], [d, eaves], [0, eaves]], boards);
  b.wall(-w / 2, 0, -d, -Math.PI / 2, [[0, 0], [d, 0], [d, eaves], [0, eaves]], boards);
  const s = b.paint(roof);
  const o = 0.5;
  for (const e of [-1, 1]) {
    const lay = (x0: number, y0: number, x1: number, y1: number): void => {
      const p: [number, number, number][] = [[e * x0, y0, o], [e * x0, y0, -d - o], [e * x1, y1, -d - o], [e * x1, y1, o]];
      s.sheet(...(e > 0 ? p : [p[1]!, p[0]!, p[3]!, p[2]!]));
      s.sheet(...(e > 0 ? [p[1]!, p[0]!, p[3]!, p[2]!] : p));
    };
    lay(w / 2 + 0.45, eaves - 0.5, kx, knee + 0.08);
    lay(kx, knee + 0.08, 0, top + 0.1);
  }
  b.paint(white);
  s.box(-1.75, 0, 0.05, 0.18, 3.8, 0.1);
  s.box(1.75, 0, 0.05, 0.18, 3.8, 0.1);
  s.box(0, 3.7, 0.05, 3.7, 0.18, 0.1, true);
  for (const e of [-1, 1]) {
    s.bar(e * 0.05, 0.1, 0.06, e * 1.65, 3.65, 0.06, 0.12, 0.05);
    s.bar(e * 1.65, 0.1, 0.06, e * 0.05, 3.65, 0.06, 0.12, 0.05);
  }
  s.box(0, 0, 0.05, 0.12, 3.7, 0.08);
  b.paint(plain(0x17120e)).box(0, eaves + 0.9, 0.03, 1.5, 1.5, 0.05);
  b.paint(white).box(0, eaves + 0.75, 0.06, 1.8, 0.15, 0.08, true);
  s.box(0, eaves + 2.4, 0.06, 1.8, 0.15, 0.08, true);
  s.bar(0, top - 0.2, -0.3, 0, top - 0.35, 1.3, 0.14);
}

export function farmyard(b: Builder): void {
  const { rng } = b;
  b.thing('silo', 0, 0, -6, 0, 0.72);
  if (rng.chance(0.6)) b.thing('silo', 5.2, 0, -7, 0, 0.6);
  for (let i = 0; i < 9; i++) b.thing('bale', -9 + (i % 5) * 1.3, i > 4 ? 1.15 : 0, -3 - (i > 4 ? 0 : 0), rng() * 0.3);
  b.thing('trough', -4, 0, 1);
  tractor(b, 4.5, 0.4, rng.pick([0xa8301f, 0x2f6b34, 0x2a5a86]));
}

function tractor(b: Builder, x: number, z: number, hue: number): void {
  const s = b.paint(plain(hue, 0.5, 0.1));
  s.box(x, 0.85, z + 0.9, 0.75, 0.75, 1.9, true);
  s.box(x, 1, z - 0.6, 1, 0.5, 1.1, true);
  for (const e of [-1, 1]) s.box(x + e * 0.78, 1.55, z - 0.7, 0.45, 0.07, 1.5, true);
  b.paint(plain(0x1c1e20, 1));
  for (const e of [-1, 1]) for (const c of [-0.05, -1.25]) s.box(x + e * 0.55, 1.5, z + c, 0.06, 1.3, 0.06);
  s.box(x, 2.8, z - 0.65, 1.35, 0.08, 1.5, true);
  s.box(x, 1.25, z - 0.75, 0.5, 0.12, 0.5, true);
  s.bar(x + 0.28, 1.6, z + 1.3, x + 0.28, 2.6, z + 1.3, 0.07);
  s.box(x, 0.95, z + 1.86, 0.6, 0.55, 0.03);
  const wheel = (cx: number, cz: number, r: number, wide: number): void => {
    b.paint(plain(0x151515, 1.7));
    const first: number[] = [];
    for (let i = 0; i < 16; i++) first.push((i / 16) * Math.PI * 2);
    first.forEach((a, i) => {
      const c = first[(i + 1) % 16]!;
      const p = (t: number, q: number, xx: number): [number, number, number] => [cx + xx, r + Math.sin(t) * q, cz + Math.cos(t) * q];
      s.sheet(p(a, r, -wide / 2), p(c, r, -wide / 2), p(c, r, wide / 2), p(a, r, wide / 2));
      s.sheet(p(a, r, wide / 2), p(c, r, wide / 2), p(c, r * 0.55, wide / 2), p(a, r * 0.55, wide / 2));
      s.sheet(p(c, r, -wide / 2), p(a, r, -wide / 2), p(a, r * 0.55, -wide / 2), p(c, r * 0.55, -wide / 2));
    });
    b.paint(plain(0xd2b23c, 0.7, 0.1)).box(cx, r - r * 0.4, cz, wide * 0.7, r * 0.8, r * 0.8, true);
  };
  for (const e of [-1, 1]) {
    wheel(x + e * 0.85, z - 0.75, 0.82, 0.42);
    wheel(x + e * 0.68, z + 1.35, 0.45, 0.26);
  }
}

// -------------------------------------------------------------------- paddy

/** A tiled roof with a hip all round and a gable on top, turned up at the corners. */
function swept(b: Builder, x: number, z: number, y: number, w: number, d: number, rise: number, over: number, roof: Paint, trim: Paint): void {
  const s = b.solid;
  const ox = w / 2 + over;
  const oz = d / 2 + over;
  const lift = 0.42;
  const ky = y + rise * 0.42;
  const kx = w * 0.32;
  const kz = d * 0.24;
  const cz = z - d / 2;
  // The eaves, from corner to corner, lowest in the middle.
  const N = 6;
  const run = (ax: number, az: number, bx: number, bz: number): [number, number, number][] => Array.from({ length: N + 1 }, (_, i) => {
    const t = i / N;
    const c = Math.abs(t * 2 - 1);
    return [x + ax + (bx - ax) * t, y - over * 0.32 + lift * c * c * c, cz + az + (bz - az) * t];
  });
  const sides: [[number, number, number][], [number, number, number], [number, number, number]][] = [
    [run(-ox, oz, ox, oz), [x - kx, ky, cz + kz], [x + kx, ky, cz + kz]],
    [run(ox, oz, ox, -oz), [x + kx, ky, cz + kz], [x + kx, ky, cz - kz]],
    [run(ox, -oz, -ox, -oz), [x + kx, ky, cz - kz], [x - kx, ky, cz - kz]],
    [run(-ox, -oz, -ox, oz), [x - kx, ky, cz - kz], [x - kx, ky, cz + kz]],
  ];
  for (const [low, a, c] of sides) {
    for (let i = 0; i < N; i++) {
      const mix = (t: number): [number, number, number] => [a[0] + (c[0] - a[0]) * t, ky, a[2] + (c[2] - a[2]) * t];
      const p = low[i]!;
      const q = low[i + 1]!;
      b.paint(roof);
      s.sheet(p, q, mix((i + 1) / N), mix(i / N));
      b.paint(trim);
      const under = (v: [number, number, number]): [number, number, number] => [v[0], v[1] - 0.14, v[2]];
      s.sheet(under(q), under(p), under(mix(i / N)), under(mix((i + 1) / N)));
      s.sheet(under(p), under(q), q, p);
    }
  }
  b.paint(roof);
  const ty = y + rise;
  s.sheet([x - kx - 0.4, ky - 0.05, cz + kz + 0.15], [x + kx + 0.4, ky - 0.05, cz + kz + 0.15], [x + kx + 0.4, ty, cz], [x - kx - 0.4, ty, cz]);
  s.sheet([x + kx + 0.4, ky - 0.05, cz - kz - 0.15], [x - kx - 0.4, ky - 0.05, cz - kz - 0.15], [x - kx - 0.4, ty, cz], [x + kx + 0.4, ty, cz]);
  b.paint(paint('plaster', 0xe6dfcd));
  s.sheet([x + kx, ky, cz + kz], [x + kx, ky, cz - kz], [x + kx, ty - 0.1, cz]);
  s.sheet([x - kx, ky, cz - kz], [x - kx, ky, cz + kz], [x - kx, ty - 0.1, cz]);
  b.paint(roof).box(x, ty - 0.05, cz, kx * 2 + 1, 0.26, 0.3, true);
  for (const e of [-1, 1]) s.box(x + e * (kx + 0.45), ty, cz, 0.2, 0.55, 0.34, true);
}

function minka(b: Builder): void {
  const { rng } = b;
  const w = rng.range(9, 13);
  const d = rng.range(6.5, 8);
  const wood = rng.pick([0x4a3626, 0x3a2b20, 0x5e4632]);
  const paper = wall('plaster', rng.pick([0xe2d8c2, 0xd8cbb0, 0xcfc4ae]), { windows: 'lattice', bay: 2.2, floor: 2.7, hole: [0.06, 0.94, 0.04, 0.82], recess: 0.12, frame: rgb(wood), lit: 0.7 });
  const beam = paint('planks', wood);
  const deck = 0.5;
  const s = b.paint(paint('rubble', 0x86827a));
  for (let x = -w / 2; x <= w / 2; x += w / 4) for (const z of [1.1, -d]) s.box(x, -1.6, z, 0.4, 1.9, 0.4);
  b.paint(beam).box(0, deck - 0.14, -d / 2 + 0.6, w + 0.3, 0.14, d + 1.5, true);
  b.volume(-w / 2, w / 2, -d, 0, deck, deck + 2.95, { front: paper, side: { ...paper, windows: rng.chance(0.5) ? 'lattice' : 'none' } }, { to: 2.75 });
  b.paint(beam);
  const posts = Math.round(w / 2.2);
  for (let i = 0; i <= posts; i++) {
    const x = -w / 2 + (w * i) / posts;
    s.box(x, deck, 0.03, 0.15, 2.95, 0.15);
    s.box(x, deck, 1.12, 0.13, 2.8, 0.13);
  }
  s.box(0, deck + 2.3, 0.05, w, 0.12, 0.12, true);
  s.box(0, deck + 2.72, 1.12, w + 0.2, 0.16, 0.14, true);
  const roof = rng.chance(0.4) ? paint('thatch', 0x7d6a48) : paint('slate', rng.pick([0x3f454b, 0x4a4844, 0x5b3f34]));
  swept(b, 0, 0.35, deck + 2.95, w, d + 0.7, 3, 1.25, roof, beam);
  b.paint(paint('rubble', 0x8d887e)).box(0, 0, 1.75, 1.4, 0.26, 0.55);
  // Paper lanterns under the eaves.
  for (const x of [-w * 0.3, w * 0.3]) {
    b.paint(plain(rng.pick([0xe8482a, 0xf2e2bd]), 1.2, 0, 0.5)).tube(x, deck + 1.75, 1.35, 0.13, 0.2, 0.18, 8);
    s.tube(x, deck + 1.93, 1.35, 0.2, 0.13, 0.18, 8);
    b.glow(x, deck + 1.8, 1.9, 0xff9a50, 20);
  }
  if (rng.chance(0.6)) b.person(rng.pick(['idle', 'work_table', 'drink']), rng.range(-w / 3, w / 3), deck, 0.6, rng.range(-0.6, 0.6));
}

function temple(b: Builder): void {
  const red = plain(0x9c2f20, 0.9);
  const beam = paint('planks', 0x5a3524);
  const tiles = paint('slate', 0x3c4348);
  // A gateway to walk under, down by the road.
  const s = b.paint(red);
  for (const x of [-2.2, 2.2]) s.tube(x, -0.6, 7, 0.24, 0.2, 5.1, 10);
  s.box(0, 3.5, 7, 5.2, 0.26, 0.2, true);
  s.box(0, 4.35, 7, 6.6, 0.3, 0.34, true);
  b.paint(plain(0x1c1a1a)).box(0, 4.65, 7, 7.1, 0.16, 0.48, true);
  // The hall, up some steps on a stone floor.
  b.paint(paint('rubble', 0x8f8b82)).box(0, -2, -5, 13.5, 3, 11);
  for (let i = 0; i < 5; i++) s.box(0, -1, 0.7 + i * 0.36, 3.6, 1.85 - i * 0.2, 0.36);
  const hall = wall('plaster', 0xe4d9c2, { windows: 'lattice', bay: 2, floor: 3.2, hole: [0.06, 0.94, 0.03, 0.86], recess: 0.16, frame: rgb(0x7a2a1e), lit: 0.95 });
  b.volume(-4.6, 4.6, -9, -2, 1, 4.6, { front: hall, side: hall }, { to: 3.3 });
  b.paint(red);
  for (let i = 0; i <= 5; i++) for (const z of [-0.8, -10.2]) s.tube(-5.6 + i * 2.24, 1, z, 0.19, 0.19, 3.7, 10);
  s.box(0, 4.45, -0.8, 12, 0.3, 0.26, true);
  swept(b, 0, -0.3, 4.75, 11.8, 10.4, 3.6, 1.5, tiles, beam);
  // And a pagoda behind, a floor at a time.
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const w = 5 - i * 0.7;
    b.volume(11 - w / 2, 11 + w / 2, -10 - w / 2, -10 + w / 2, y, y + 2.8, { front: { ...hall, bay: w / 3, floor: 2.8 }, side: { ...hall, bay: w / 3, floor: 2.8 } });
    swept(b, 11, -10 + w / 2, y + 2.8, w, w, i === 3 ? 2.6 : 1.5, 1.3, tiles, beam);
    y += 3.5;
  }
  b.paint(plain(0xb08a3e, 0.4, 0.9)).tube(11, y + 1.6, -10, 0.12, 0.03, 2.8, 8);
  for (const x of [-3.4, 3.4]) {
    b.paint(paint('concrete', 0x9a958a)).box(x, 0, 4.6, 0.3, 1.1, 0.3);
    s.box(x, 1.1, 4.6, 0.62, 0.1, 0.62, true);
    b.paint(plain(0xffcf8a, 1, 0, 0.7)).box(x, 1.2, 4.6, 0.36, 0.36, 0.36);
    b.paint(paint('concrete', 0x9a958a)).tube(x, 1.56, 4.6, 0.52, 0.06, 0.34, 6);
    b.glow(x, 1.5, 5, 0xffb060, 18);
  }
}

// -------------------------------------------------------------------- shops

/** The one shop, or the one pub, with its name up. */
export function villageShop(b: Builder, kind: Village): void {
  const { rng } = b;
  HOUSES[kind](b);
  const n = rng.pick(TRADES.village.slice(0, 4));
  b.paint(plain(0x2a2622)).box(0, 2.62, 0.12, 3.3, 0.86, 0.1, true);
  b.sign(SIGNS.painted[n]!, 0, 3.05, 0.18, 3.1, 0.78, 0, 0.5);
  b.paint(plain(0x1b1d20, 0.8, 0.5)).box(2.6, 3.7, 0.5, 0.05, 0.05, 1, true);
  for (const t of [1, -1]) b.sign(SIGNS.painted[n]!, 2.6 + t * 0.03, 3.3, 0.6, 0.95, 0.7, (t * Math.PI) / 2, 0.4);
  for (const x of [-2.4, 2.6]) {
    b.thing('picnic', x, 0, 3.1, rng.range(-0.2, 0.2), 0.8);
    for (const [dx, dz, turn] of [[-0.45, 1.0, Math.PI], [0.5, 1.0, Math.PI], [0.1, -1.0, 0]] as const) if (rng.chance(0.6)) b.person(rng.pick(['sit_table_idle', 'sit_chair_idle']), x + dx, -0.03, 3.1 + dz * 0.85, turn);
    b.thing(`parasol:${rng.pick(['8e2f24', '2c5b41', 'd8cba8'])}`, x + 1.5, 0, 3.1);
  }
  b.thing('chalkboard', -0.9, 0, 2, 0.2, 0.7);
  b.thing('cask', 1.5, 0, 0.7);
  b.thing('bulbs', 0, 3.2, 2.6);
  b.glow(0, 2.7, 2.8, 0xffb566, 44);
  b.yard.murmur.push(b.point(0, 1.3, 3));
}

export const HOUSES: Record<Village, (b: Builder) => void> = {
  alpine: chalet, stone: cottage, coastal: whitewashed, farm: farmhouse, paddy: minka,
};
export const LANDMARKS: Record<Village, (b: Builder) => void> = {
  alpine: alpineChurch, stone: stoneChurch, coastal: chapel, farm: barn, paddy: temple,
};
