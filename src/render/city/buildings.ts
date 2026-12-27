// How each sort of city building is put together.
//
// Every recipe is given a plot, a ground line and some dice. The dice choose
// heights, widths, colours and what is on the roof, so no two neighbours come
// out alike; the recipe only knows what belongs on such a building.

import type { Rng } from '../../sim/types';
import type { Builder } from './builder';
import type { District } from './districts';
import type { WallStyle, WindowKind } from './facade';
import type { Paint } from './shape';
import { BLADE_LIGHT, ICON, NEON_LIGHT, SIGNS, TRADES } from './signs';
import { paint, plain, rgb, shade, type Rgb, type SkinName } from './skins';

export type Trade = 'cafe' | 'dinner' | 'shop' | 'works' | 'bar' | 'none';

export interface Lot {
  w: number;
  d: number;
  /** A side street runs along this end: -1 left, 1 right. */
  corner: -1 | 0 | 1;
  trade: Trade;
  /** How far the building stands back from the pavement. */
  forecourt: number;
}

const CLEAR: Rgb = [0.02, 0.024, 0.028];

function style(skin: SkinName, tint: number | Rgb, windows: WindowKind, rest: Partial<WallStyle> = {}): WallStyle {
  return {
    skin, tint: typeof tint === 'number' ? rgb(tint) : tint, windows,
    bay: 3, floor: 3.2, hole: [0.28, 0.72, 0.26, 0.86], recess: 0.2,
    frame: rgb(0xe4e0d6), mirror: 0, glass: CLEAR, lit: 0.34, ...rest,
  };
}

const trim = (hex: number): Paint => paint('plaster', hex);

/** A string course or cornice round the front, and a little way round the sides. */
function ledge(b: Builder, w: number, y: number, out: number, tall: number, p: Paint, z = 0, d = 0): void {
  b.paint(p).box(0, y, z + out / 2 - 0.02 - d / 2, w + out * 2 - (d ? 0 : out), tall, out + 0.04 + d, true);
}

/** Blocks under a cornice. */
function brackets(b: Builder, w: number, y: number, p: Paint, every = 0.9, out = 0.34, tall = 0.34, z = 0): void {
  b.paint(p);
  const n = Math.max(2, Math.round(w / every));
  for (let i = 0; i < n; i++) b.solid.box(-w / 2 + ((i + 0.5) * w) / n, y, z + out / 2, 0.16, tall, out, true);
}

/** A flat roof behind a parapet, and what there is up on it. */
function roof(
  b: Builder, x0: number, x1: number, z0: number, z1: number, y: number, parapet: number, wall: Paint,
  gear: 'house' | 'office' | 'loft' | 'bare',
): void {
  const { rng } = b;
  const w = x1 - x0;
  const d = z1 - z0;
  const s = b.paint(paint('metal', 0x4d4a47));
  s.sheet([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]);
  if (parapet > 0) {
    b.paint(wall);
    const t = 0.28;
    s.box((x0 + x1) / 2, y, z1 - t / 2, w, parapet, t);
    s.box((x0 + x1) / 2, y, z0 + t / 2, w, parapet, t);
    s.box(x0 + t / 2, y, (z0 + z1) / 2, t, parapet, d);
    s.box(x1 - t / 2, y, (z0 + z1) / 2, t, parapet, d);
  }
  const cx = (): number => rng.range(x0 + w * 0.2, x1 - w * 0.2);
  const cz = (): number => rng.range(z0 + d * 0.2, z1 - d * 0.3);
  if (gear === 'bare' || w < 7 || d < 7) return;
  if (rng.chance(0.75)) b.thing('hut', cx(), y, cz(), rng.pick([0, Math.PI / 2, Math.PI]));
  if (gear === 'loft') {
    if (rng.chance(0.62)) b.thing('tank', cx(), y, cz(), rng() * 3);
    for (let i = rng.int(1, 4); i > 0; i--) b.thing('vent', cx(), y, cz());
    if (rng.chance(0.4)) b.thing('aerial', cx(), y, cz(), rng() * 3);
  } else if (gear === 'office') {
    for (let i = rng.int(1, 3); i > 0; i--) b.thing('chiller', cx(), y, cz(), rng.pick([0, Math.PI / 2]));
    if (rng.chance(0.4)) b.thing('aerial', cx(), y, cz());
  } else {
    if (rng.chance(0.6)) b.thing('chimney', x0 + 1, y, cz(), Math.PI / 2);
    if (rng.chance(0.6)) b.thing('chimney', x1 - 1, y, cz(), Math.PI / 2);
    if (rng.chance(0.7)) b.thing('aerial', cx(), y, cz(), rng() * 3);
    if (rng.chance(0.5)) b.thing('dish', cx(), y + 0.4, z1 - 0.3);
  }
}

const AWNINGS = [0x8e2f24, 0x2c5b41, 0x24405f, 0xc99a3b, 0x5d2a42, 0x37474b, 0xb5532c, 0x1f5a5f];

/**
 * The bottom of a building: shops, with their signs and blinds, and whatever
 * they have put outside. Returns how high it comes.
 */
function shopfront(
  b: Builder, w: number, tall: number, trade: Trade, dressed: { stone: Paint; wood: Rgb; neon?: boolean },
): void {
  const { rng } = b;
  const units = Math.max(1, Math.round(w / rng.range(5.4, 7.6)));
  const each = w / units;
  const head = tall - 0.95;
  for (let i = 0; i < units; i++) {
    const x0 = -w / 2 + i * each;
    const cx = x0 + each / 2;
    const own: Trade = i === 0 || trade === 'none' ? trade : rng.pick([trade, 'shop', 'shop', 'cafe', 'bar']);
    const wood = i === 0 ? dressed.wood : shade(rng.pick([dressed.wood, rgb(0x23302c), rgb(0x2b2622), rgb(0x3d2a22), rgb(0x20303f)]), rng.range(0.8, 1.2));
    const shut = own !== 'cafe' && own !== 'dinner' && rng.chance(0.09);
    if (shut) {
      b.paint(paint('shutter', rng.pick([0x8f9496, 0x6b7f86, 0x9c8f7c]))).sheet([x0, 0, 0.02], [x0 + each, 0, 0.02], [x0 + each, head, 0.02], [x0, head, 0.02]);
    } else {
      b.wall(x0, 0, 0.02, 0, [[0, 0], [each, 0], [each, head], [0, head]], {
        skin: 'metal', tint: wood, windows: 'shop', bay: each, floor: head,
        hole: [0.05, 0.95, 0.14, 0.97], recess: 0.28, frame: wood, mirror: 0, glass: CLEAR, lit: 0.95,
      });
    }
    // The board over it.
    const board = plain([wood[0] * 0.8, wood[1] * 0.8, wood[2] * 0.8], 0.8);
    b.paint(board).box(cx, head, 0.1, each - 0.1, 0.72, 0.2, true);
    b.paint(dressed.stone).box(cx, head + 0.72, 0.16, each + 0.04, 0.12, 0.4, true);
    b.solid.box(x0 + 0.1, 0, 0.09, 0.24, head + 0.72, 0.2);
    if (i === units - 1) b.solid.box(x0 + each - 0.1, 0, 0.09, 0.24, head + 0.72, 0.2);

    const lit = dressed.neon && rng.chance(0.75);
    if (lit) {
      const n = rng.int(0, SIGNS.neon.length - 1);
      const sw = Math.min(each - 0.5, 4.6);
      b.sign(SIGNS.neon[n]!, cx, head + 0.36 + rng.range(0, 0.5), 0.26, sw, sw / 4, 0, 3);
      b.glow(cx, head - 0.2, 2.2, NEON_LIGHT[n]!, 60);
    } else {
      const list = own === 'cafe' ? TRADES.cafe : own === 'dinner' || own === 'bar' ? TRADES.dinner : own === 'works' ? TRADES.works : TRADES.shop;
      const sw = Math.min(each - 0.5, 2.6);
      b.sign(SIGNS.painted[rng.pick(list)]!, cx, head + 0.36, 0.215, sw, sw / 4, 0, 0.55);
    }
    if (rng.chance(own === 'cafe' || own === 'dinner' ? 0.95 : 0.5) && !shut) {
      const name = `${rng.chance(0.5) ? 'stripes' : 'awning'}:${rng.pick(AWNINGS).toString(16).padStart(6, '0')}`;
      const deep = rng.range(0.85, 1.1);
      const across = Math.max(1, Math.floor(each - 0.5));
      // Stripes have to stay the width they are, so a wide one is several.
      if (name.startsWith('stripes')) for (let k = 0; k < across; k++) b.thing(name, x0 + (each - across) / 2 + k + 0.5, head - 0.62, 0.16, 0, [1, 0.82, deep]);
      else b.thing(name, cx, head - 0.62, 0.16, 0, [each - 0.5, 0.82, deep]);
    }
    if (rng.chance(0.3)) {
      const neon = dressed.neon && rng.chance(0.7);
      if (!neon) {
        const n = rng.int(0, SIGNS.blade.length - 1);
        const at = x0 + 0.35;
        b.paint(plain(0x1b1d20, 0.8, 0.5)).box(at, tall + 1.62, 0.4, 0.05, 0.05, 0.8, true);
        for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.blade[n]!, at + (turn > 0 ? 0.03 : -0.03), tall + 0.75, 0.45, 0.42, 1.68, turn, 0.7);
      }
    }
    // Somebody is always in a doorway.
    if (rng.chance(0.34)) {
      const pose = rng.pick(['phone_text', 'phone_talk', 'idle', 'idle_look_around', 'drink'] as const);
      b.person(pose, x0 + rng.range(0.8, each - 0.8), 0, 0.42, rng.range(-0.5, 0.5));
    }
  }
}

// ------------------------------------------------------------------ terrace

const STUCCO = [0xd8ccb0, 0xe3d9c6, 0xc9b28b, 0xd5b9a0, 0xb9bfae, 0xc4cbd0, 0xdccfa6, 0xcfa98a, 0xe6e1d5, 0xb8a88f, 0xd9c3bd];
const SHUTTERS = [0x3f5a4a, 0x5c6f7a, 0x6b4636, 0x2d4152, 0x7c8a78, 0x8a5a44];

function terrace(b: Builder, { w, d, trade, corner }: Lot): void {
  const { rng } = b;
  const floors = rng.int(3, 5);
  const tall = rng.range(3.1, 3.5);
  const ground = trade === 'none' ? 3.4 : 4.2;
  const stoneFront = rng.chance(0.35);
  const wall = rng.pick(STUCCO);
  const tint = rgb(stoneFront ? rng.pick([0xc8b88f, 0xb9ab90, 0xcabda4]) : wall);
  const french = rng.chance(0.55);
  const body = style(stoneFront ? 'ashlar' : 'plaster', tint, french ? 'french' : 'sash', {
    bay: rng.range(2.5, 3.1), floor: tall, recess: 0.22, lit: 0.4,
    hole: french ? [0.3, 0.7, 0.05, 0.84] : [0.31, 0.69, 0.24, 0.84],
    frame: rgb(rng.pick([0xe9e6dc, 0xe9e6dc, 0x40372e, 0x59675f])),
    shutters: rng.chance(0.5) ? rgb(rng.pick(SHUTTERS)) : undefined,
  });
  const stone = trim(rng.pick([0xe2dccd, 0xcdc3ae, 0xd9d2c2]));
  const top = ground + floors * tall;
  const wood = rgb(rng.pick([0x1f3b33, 0x27364a, 0x4a231e, 0x2a2622, 0x6b5a3c, 0x3b4a50]));
  if (trade === 'none') {
    b.volume(-w / 2, w / 2, -d, 0, 0, ground, { front: { ...body, windows: 'sash', hole: [0.31, 0.69, 0.3, 0.82], floor: ground, shutters: undefined }, side: { ...body, windows: 'none' } });
    door(b, -w / 2 + w / Math.max(1, Math.round(w / body.bay)) / 2, 0.02, rng.pick([0x20413a, 0x5a1f1f, 0x23344a, 0x2a2622]), stone);
  } else {
    shopfront(b, w, ground, trade, { stone, wood });
    b.volume(-w / 2, w / 2, -d, -0.02, 0, ground, { front: { ...body, windows: 'none' }, side: corner ? { ...body, windows: 'sash', hole: [0.32, 0.68, 0.32, 0.8], floor: ground } : undefined });
  }
  b.volume(-w / 2, w / 2, -d, 0, ground, top, { front: body, side: corner ? body : { ...body, windows: 'none' }, back: { ...body, windows: 'sash', shutters: undefined, hole: [0.33, 0.67, 0.3, 0.8] } });
  ledge(b, w, ground - 0.1, 0.24, 0.24, stone);
  if (rng.chance(0.5)) ledge(b, w, ground + tall, 0.1, 0.14, stone);
  if (stoneFront || rng.chance(0.4)) {
    b.paint(stone);
    for (const x of [-w / 2 + 0.24, w / 2 - 0.24]) for (let y = ground + 0.2; y < top - 0.6; y += 0.72) b.solid.box(x, y, 0.02, 0.5, 0.42, 0.09, true);
  }
  brackets(b, w, top - 0.42, stone, 0.7, 0.36, 0.3);
  ledge(b, w, top - 0.12, 0.55, 0.2, stone);
  b.solid.box(0, top + 0.08, 0.14, w + 0.5, 0.14, 0.66, true);

  const n = Math.max(1, Math.round(w / body.bay));
  const each = w / n;
  if (french) {
    const full = rng.int(1, floors - 1);
    for (let f = 0; f < floors; f++) {
      if (f === full || f === 0) {
        for (let k = 0; k < Math.round(w - 0.6); k++) b.thing('balcony', -w / 2 + 0.3 + ((k + 0.5) * (w - 0.6)) / Math.round(w - 0.6), ground + f * tall, 0, 0, [(w - 0.6) / Math.round(w - 0.6), 1, 0.85]);
        for (let i = 0; i < n; i++) if (rng.chance(0.3)) b.thing(rng.pick(['potplant', 'potplant2']), -w / 2 + (i + 0.5) * each + 0.5, ground + f * tall, 0.45, rng() * 6, 0.62);
        if (rng.chance(0.3)) b.person(rng.pick(['phone_talk', 'idle', 'drink']), rng.range(-w / 3, w / 3), ground + f * tall, 0.42, rng.range(-0.6, 0.6));
      } else for (let i = 0; i < n; i++) b.thing('juliet', -w / 2 + (i + 0.5) * each, ground + f * tall, 0, 0, [each * 0.46, 1, 1]);
    }
  } else {
    b.paint(stone);
    for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * each;
      const y = ground + f * tall;
      b.solid.box(x, y + tall * body.hole[2] - 0.1, 0.09, each * 0.46, 0.09, 0.2, true);
      if (f < 2) b.solid.box(x, y + tall * body.hole[3] + 0.14, 0.1, each * 0.5, 0.1, 0.22, true);
      if (rng.chance(0.16)) b.thing('box:6b3b28', x, y + tall * body.hole[2] - 0.02, 0.24, 0, [0.85, 0.42, 0.45]);
    }
  }

  // Up into the roof: slate leaning back, with windows standing out of it.
  const slate = paint('slate', rng.pick([0x5b6068, 0x4d5054, 0x6b6660]));
  if (rng.chance(0.72)) {
    const rise = rng.range(2.5, 3);
    const back = 1.15;
    const y0 = top + 0.22;
    const s = b.paint(slate);
    s.sheet([-w / 2, y0, -0.1], [w / 2, y0, -0.1], [w / 2, y0 + rise, -back], [-w / 2, y0 + rise, -back]);
    s.sheet([w / 2, y0, -d], [-w / 2, y0, -d], [-w / 2, y0 + rise, -d + back], [w / 2, y0 + rise, -d + back]);
    for (const e of [-1, 1]) {
      const p: [number, number][] = [[0, 0], [d - 0.1, 0], [d - back, rise], [back - 0.1, rise]];
      b.wall(e < 0 ? -w / 2 : w / 2, y0, e < 0 ? -d : -0.1, e < 0 ? -Math.PI / 2 : Math.PI / 2, p, { ...body, windows: 'none' });
    }
    for (let i = 0; i < n; i++) {
      if (n > 3 && rng.chance(0.15)) continue;
      dormer(b, -w / 2 + (i + 0.5) * each, y0 + 0.35, -0.22, 1.25, 1.75, slate, stone);
    }
    roof(b, -w / 2, w / 2, -d + back, -back, y0 + rise, 0, stone, 'house');
    b.paint(trim(0x8f9296)).box(0, y0 + rise - 0.05, -back, w, 0.12, 0.2);
  } else roof(b, -w / 2, w / 2, -d, 0, top + 0.1, 0.75, stone, 'house');
}

function dormer(b: Builder, x: number, y: number, z: number, w: number, h: number, slate: Paint, stone: Paint): void {
  const deep = 1.5;
  b.wall(x - w / 2, y, z, 0, [[0, 0], [w, 0], [w, h], [0, h]], style('plaster', stone.tint, 'sash', { bay: w, floor: h, hole: [0.2, 0.8, 0.1, 0.88], recess: 0.12, lit: 0.4 }));
  const s = b.paint(slate);
  s.sheet([x + w / 2, y, z], [x + w / 2, y, z - deep], [x + w / 2, y + h, z - deep], [x + w / 2, y + h, z]);
  s.sheet([x - w / 2, y, z - deep], [x - w / 2, y, z], [x - w / 2, y + h, z], [x - w / 2, y + h, z - deep]);
  s.sheet([x - w / 2 - 0.12, y + h, z + 0.14], [x, y + h + 0.42, z + 0.14], [x, y + h + 0.42, z - deep], [x - w / 2 - 0.12, y + h, z - deep]);
  s.sheet([x, y + h + 0.42, z + 0.14], [x + w / 2 + 0.12, y + h, z + 0.14], [x + w / 2 + 0.12, y + h, z - deep], [x, y + h + 0.42, z - deep]);
  b.paint(stone).sheet([x - w / 2 - 0.1, y + h, z + 0.06], [x + w / 2 + 0.1, y + h, z + 0.06], [x, y + h + 0.4, z + 0.06]);
}

/** A front door in a stone surround, with a step. */
export function door(b: Builder, x: number, z: number, colour: number, stone: Paint, tall = 2.25, wide = 1.05): void {
  b.paint(stone);
  b.solid.box(x - wide / 2 - 0.1, 0, z + 0.05, 0.2, tall + 0.1, 0.16);
  b.solid.box(x + wide / 2 + 0.1, 0, z + 0.05, 0.2, tall + 0.1, 0.16);
  b.solid.box(x, tall + 0.1, z + 0.08, wide + 0.55, 0.2, 0.24, true);
  b.solid.box(x, 0, z + 0.22, wide + 0.4, 0.13, 0.44);
  b.paint(plain(colour, 0.5)).box(x, 0.13, z + 0.01, wide, tall - 0.1, 0.06);
  const inset = plain(shade(rgb(colour), 0.6), 0.5);
  b.paint(inset);
  for (const dx of [-0.24, 0.24]) for (const y of [0.35, 1.2]) b.solid.box(x + dx, y, z + 0.045, wide * 0.32, 0.62, 0.02);
  b.paint(plain(0xb08b3e, 0.4, 0.9)).box(x + wide * 0.36, 1.08, z + 0.08, 0.05, 0.05, 0.06, true);
}

// -------------------------------------------------------------------- brick

function brick(b: Builder, { w, d, trade, corner, forecourt }: Lot): void {
  const { rng } = b;
  const floors = rng.int(3, 7);
  const tall = rng.range(3.7, 4.2);
  const ground = 4.6;
  const kind = rng.pick(['brick', 'brick', 'oldbrick', 'palebrick'] as const);
  const colour = rng.pick(kind === 'brick' ? [0x86604f, 0x785245, 0x93705e, 0x6e5046]
    : kind === 'oldbrick' ? [0x644437, 0x553c33, 0x6f5042] : [0xc4b59f, 0xa9a296, 0x8c9296, 0xb58f7a]);
  const iron = rgb(rng.pick([0x20262a, 0x2f3a33, 0x4a2a20, 0xd9d4c6]));
  const works = rng.chance(0.68);
  const body = style(kind, colour, works ? 'works' : 'sash', {
    bay: works ? rng.range(3.6, 4.4) : 2.9, floor: tall, recess: 0.3, frame: iron, lit: 0.36,
    hole: works ? [0.16, 0.84, 0.2, 0.86] : [0.32, 0.68, 0.24, 0.8],
  });
  const stone = trim(rng.pick([0xb8ad9a, 0x9b9284, 0x8a5a44]));
  const top = ground + floors * tall;
  const n = Math.max(1, Math.round(w / body.bay));
  const each = w / n;
  if (trade === 'none' || (trade === 'works' && rng.chance(0.6))) {
    // Loading doors, up two steps from the street.
    b.volume(-w / 2, w / 2, -d, 0, 0, ground, { front: { ...body, windows: 'none' }, side: corner ? { ...body, windows: 'works', floor: ground, hole: [0.2, 0.8, 0.4, 0.85] } : undefined });
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * each;
      if (rng.chance(0.7)) {
        b.paint(paint('shutter', rng.pick([0x7c8a86, 0x8f6a3c, 0x5d6b73, 0x7a3d2c]))).box(x, 0.15, 0.02, each * 0.7, 3.1, 0.06);
        b.paint(paint('concrete', 0x9c978c)).box(x, 0, 0.3, each * 0.78, 0.15, 0.6);
        b.paint(plain(0x2a2a2a, 0.8, 0.4)).box(x, 3.25, 0.5, each * 0.8, 0.1, 1.1, true);
        if (rng.chance(0.5)) b.thing('walllamp', x, 3.9, 0.02);
      } else door(b, x, 0.02, rng.pick([0x2f4a40, 0x6a2a20, 0x2b2b2b]), stone);
    }
    if (rng.chance(0.6)) {
      const sw = Math.min(w * 0.7, 7);
      b.sign(SIGNS.painted[rng.pick(TRADES.works)]!, 0, 3.98, 0.05, sw, sw / 5.2, 0, 0.12);
    }
    if (forecourt > 1.3) b.thing('pallets', rng.range(-w / 3, w / 3), 0, 0.75, rng() * 3);
    if (rng.chance(0.6)) for (let i = 0; i < 3; i++) b.thing('trashbag', w / 2 - 1 - i * 0.55, 0, 0.45, rng() * 6);
  } else {
    shopfront(b, w, ground, trade, { stone, wood: rgb(rng.pick([0x1f2422, 0x2b3a34, 0x3a2820, 0x22303a])) });
    b.volume(-w / 2, w / 2, -d, -0.02, 0, ground, { front: { ...body, windows: 'none' }, side: corner ? { ...body, windows: 'none' } : undefined });
  }
  b.volume(-w / 2, w / 2, -d, 0, ground, top, { front: body, side: corner ? body : { ...body, windows: 'none' }, back: body });
  ledge(b, w, ground - 0.05, 0.2, 0.26, stone);
  // Brick piers between the bays, which is what makes such a front cast shadows.
  if (rng.chance(0.55)) {
    b.paint(paint(kind, colour));
    for (let i = 0; i <= n; i++) b.solid.box(Math.max(-w / 2 + 0.2, Math.min(w / 2 - 0.2, -w / 2 + i * each)), ground + 0.2, 0.07, 0.4, top - ground - 0.9, 0.18);
  }
  b.paint(stone);
  for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
    b.solid.box(-w / 2 + (i + 0.5) * each, ground + f * tall + tall * body.hole[2] - 0.13, 0.08, each * (body.hole[1] - body.hole[0]) + 0.16, 0.12, 0.22, true);
  }
  const cap = rng.chance(0.6) ? trim(rng.pick([0x3c4a43, 0x5b3a2c, 0x7d7668, 0xa59a86])) : stone;
  brackets(b, w, top - 0.75, cap, 0.95, 0.5, 0.5);
  ledge(b, w, top - 0.25, 0.75, 0.32, cap);
  if (w > 9 && rng.chance(0.6)) {
    // A fire escape, down to a ladder that stops above anybody's reach.
    const x = rng.range(-w / 2 + 3, w / 2 - 3);
    for (let f = 0; f < floors; f++) b.thing('escape', x, ground + f * tall + 0.25, 0.02, 0, [1, tall / 3.6, 1]);
    b.paint(plain(0x2a2320, 1.1, 0.4));
    for (const dx of [1.5, 1.95]) b.solid.box(x + dx, ground - 2.1, 0.9, 0.05, 2.6, 0.05, true);
    for (let i = 0; i < 7; i++) b.solid.box(x + 1.72, ground - 2 + i * 0.35, 0.9, 0.4, 0.03, 0.03, true);
  }
  for (let i = rng.int(0, 5); i > 0; i--) {
    b.thing('aircon', -w / 2 + (rng.int(0, n - 1) + 0.5) * each, ground + rng.int(0, floors - 1) * tall + tall * 0.24, 0.02);
  }
  // Somebody's soap, painted on the end wall eighty years ago.
  if (!corner && top > 16 && rng.chance(0.5)) {
    const p = Math.min(d * 0.7, 8);
    b.sign(rng.pick([SIGNS.wide[0], SIGNS.square[2], SIGNS.painted[11]!]), w / 2 + 0.03, top - 4.4, -d / 2, p, p / 2, Math.PI / 2, 0);
  }
  roof(b, -w / 2, w / 2, -d, 0, top, 0.9, paint(kind, colour), 'loft');
}

// ----------------------------------------------------------------- downtown

const COATINGS: Rgb[] = [
  [0.1, 0.2, 0.25], [0.16, 0.2, 0.23], [0.22, 0.17, 0.11], [0.08, 0.13, 0.17], [0.13, 0.22, 0.2], [0.26, 0.28, 0.3],
];

function downtown(b: Builder, { w, d, trade, corner }: Lot): void {
  const { rng } = b;
  if (w < 21) {
    midrise(b, { w, d, trade, corner, forecourt: 0 });
    return;
  }
  const glass = rng.pick(COATINGS);
  const metal = rgb(rng.pick([0x2c3136, 0x8d9296, 0x15181b, 0xb9bcbd, 0x5a4a3a]));
  const floor = 3.9;
  const podium = rng.int(2, 3) * 4.4;
  const cladding = rng.pick(['granite', 'concrete', 'ashlar'] as const);
  const stoneHue = rng.pick(cladding === 'granite' ? [0x4b4d50, 0x2f3236, 0x6e6a64] : [0xb7b0a2, 0x9f9c96, 0xc9c2b2]);
  const stone = paint(cladding, stoneHue);
  const lobby = style(cladding, stoneHue, 'curtain', { bay: 2.4, floor: podium - 0.9, hole: [0.06, 0.94, 0.01, 0.97], recess: 0.5, frame: metal, mirror: 0.35, glass, lit: 0.95 });
  if (trade !== 'none' && rng.chance(0.62)) {
    shopfront(b, w, 4.4, trade, { stone, wood: rgb(rng.pick([0x1b1e21, 0x2f3437, 0x3b342c])) });
    b.volume(-w / 2, w / 2, -d, -0.02, 0, 4.4, { front: { ...lobby, windows: 'none' }, side: { ...lobby, windows: corner ? 'curtain' : 'none', floor: 4.3 } });
    b.volume(-w / 2, w / 2, -d, 0, 4.4, podium, { front: { ...lobby, floor: podium - 4.4 }, side: { ...lobby, floor: podium - 4.4 } });
  } else {
    b.volume(-w / 2, w / 2, -d, 0, 0, podium, { front: lobby, side: lobby }, { to: podium - 0.9 });
    // A canopy over the way in, and somebody on the door.
    b.paint(plain(metal, 0.5, 0.7)).box(0, 3.5, 1.3, 9, 0.22, 2.7, true);
    b.paint(plain(0xfff1dc, 1, 0, 0.8)).box(0, 3.48, 1.4, 7.6, 0.02, 0.12, true);
    b.sign(SIGNS.painted[rng.pick([3, 9, 15, 24])]!, 0, 4.15, 0.06, 4.4, 1.1, 0, 0.7);
    b.person('idle_look_around', 2.6, 0, 0.6, 0);
    if (rng.chance(0.6)) b.person('phone_talk', -3, 0, 1.1, 0.4);
  }
  ledge(b, w, podium - 0.35, 0.35, 0.45, stone);
  roof(b, -w / 2, w / 2, -d, 0, podium, 1, stone, 'bare');

  const inset = rng.range(1.2, 4.5);
  const floors = rng.int(11, 34);
  let x0 = -w / 2 + rng.range(0.5, 3);
  let x1 = w / 2 - rng.range(0.5, 3);
  let z0 = -d + 1.5;
  let z1 = -inset;
  const curtain = rng.pick(['curtain', 'curtain', 'ribbon', 'grid'] as const);
  const tower: WallStyle = curtain === 'curtain'
    ? style('metal', metal, 'curtain', { bay: rng.pick([1.5, 1.8, 3]), floor, hole: [0.02, 0.98, 0.005, 0.995], recess: 0.07, frame: metal, mirror: rng.range(0.7, 1), glass, lit: 0.42 })
    : curtain === 'ribbon'
      ? style(rng.pick(['concrete', 'granite'] as const), rng.pick([0xa7a39a, 0x8b8a86, 0xc9c5ba, 0x5d6063]), 'ribbon', { bay: 6, floor, hole: [0, 1, 0.3, 0.82], recess: 0.24, frame: metal, mirror: 0.75, glass, lit: 0.42 })
      : style('concrete', rng.pick([0xc3beb2, 0xa39d92, 0xd6d1c5, 0x7c7a76]), 'curtain', { bay: 3.4, floor, hole: [0.13, 0.87, 0.1, 0.9], recess: 0.62, frame: metal, mirror: 0.6, glass, lit: 0.4 });
  let y = podium;
  let left = floors;
  const steps = floors > 20 ? rng.int(1, 3) : 1;
  for (let k = 0; k < steps; k++) {
    const some = k === steps - 1 ? left : Math.round(left * rng.range(0.4, 0.62));
    left -= some;
    const next = y + some * floor;
    b.volume(x0, x1, z0, z1, y, next, { front: tower, side: tower }, { seed: 0.3 + k * 0.1 });
    // Fins and floor edges stand proud, so the outline is not a ruler's.
    if (curtain === 'curtain' && rng.chance(0.7)) {
      const fins = Math.max(3, Math.round((x1 - x0) / rng.pick([3, 4.5, 6])));
      const p = b.paint(plain(metal, 0.5, 0.7));
      for (let i = 0; i <= fins; i++) p.box(x0 + ((x1 - x0) * i) / fins, y, z1 + 0.16, 0.09, next - y, 0.34);
      const flank = Math.max(2, Math.round((z1 - z0) / 6));
      for (const x of [x0 - 0.16, x1 + 0.16]) for (let i = 0; i <= flank; i++) p.box(x, y, z0 + ((z1 - z0) * i) / flank, 0.34, next - y, 0.09);
    } else if (curtain === 'grid') {
      const p = b.paint(paint('concrete', tower.tint));
      for (let f = 3; f < some; f += 4) p.box((x0 + x1) / 2, y + f * floor - 0.2, (z0 + z1) / 2, x1 - x0 + 0.5, 0.4, z1 - z0 + 0.5, true);
    }
    y = next;
    if (k < steps - 1) {
      roof(b, x0, x1, z0, z1, y, 1.1, plain(metal, 0.6, 0.6), 'bare');
      const cut = rng.range(1.5, 4);
      x0 += rng.chance(0.6) ? cut : 0;
      x1 -= rng.chance(0.6) ? cut : 0;
      z1 -= rng.chance(0.7) ? cut : 0;
      z0 += rng.chance(0.4) ? cut : 0;
      if (x1 - x0 < 10 || z1 - z0 < 10) break;
    }
  }
  // The crown.
  const top = b.paint(plain(metal, 0.6, 0.6));
  roof(b, x0, x1, z0, z1, y, rng.range(1.2, 3.8), plain(metal, 0.6, 0.6), 'office');
  if (rng.chance(0.5)) top.box((x0 + x1) / 2, y, (z0 + z1) / 2, (x1 - x0) * 0.5, rng.range(4, 7), (z1 - z0) * 0.5);
  if (floors > 22 && rng.chance(0.65)) b.thing('mast', (x0 + x1) / 2, y + 4, (z0 + z1) / 2, 0, rng.range(1, 1.9));
  else if (rng.chance(0.4)) {
    const sw = Math.min(x1 - x0 - 2, 9);
    b.sign(SIGNS.painted[rng.pick([3, 7, 15, 24])]!, (x0 + x1) / 2, y - 1.6, z1 + 0.4, sw, sw / 4, 0, 1.2);
  }
}

/** Offices of an earlier day: stone and big windows, eight floors or so. */
function midrise(b: Builder, { w, d, trade, corner }: Lot): void {
  const { rng } = b;
  const floors = rng.int(5, 11);
  const floor = 3.6;
  const skin = rng.pick(['ashlar', 'concrete', 'brick', 'granite'] as const);
  const hue = rng.pick(skin === 'brick' ? [0x7f5e4f, 0x685046] : skin === 'granite' ? [0x55585c, 0x77736c] : [0xc7b999, 0xb3ada1, 0xd2cab8]);
  const frame = rgb(rng.pick([0x23282c, 0x3a3f42, 0x4b3a2a]));
  const body = style(skin, hue, rng.pick(['ribbon', 'curtain', 'sash', 'works'] as const), {
    bay: rng.range(2.6, 3.6), floor, recess: 0.34, frame, mirror: 0.45, glass: rng.pick(COATINGS), lit: 0.4,
    hole: [0.12, 0.88, 0.24, 0.86],
  });
  const stone = paint(skin, shade(rgb(hue), 0.85));
  const ground = 4.6;
  if (trade !== 'none') shopfront(b, w, ground, trade, { stone, wood: rgb(0x1d2124) });
  b.volume(-w / 2, w / 2, -d, trade === 'none' ? 0 : -0.02, 0, ground, {
    front: trade === 'none' ? { ...body, windows: 'curtain', floor: ground, hole: [0.1, 0.9, 0.02, 0.86], lit: 0.9 } : { ...body, windows: 'none' },
    side: corner ? { ...body, windows: 'curtain', floor: ground, hole: [0.1, 0.9, 0.1, 0.86] } : { ...body, windows: 'none' },
  });
  const top = ground + floors * floor;
  b.volume(-w / 2, w / 2, -d, 0, ground, top, { front: body, side: corner ? body : { ...body, windows: 'none' }, back: body });
  ledge(b, w, ground - 0.1, 0.3, 0.35, stone);
  if (skin !== 'concrete') {
    ledge(b, w, top - floor - 0.15, 0.2, 0.25, stone);
    brackets(b, w, top - 0.6, stone, 1.2, 0.4, 0.4);
    ledge(b, w, top - 0.2, 0.7, 0.35, stone);
  }
  const n = Math.max(1, Math.round(w / body.bay));
  if (rng.chance(0.6)) {
    b.paint(stone);
    for (let i = 0; i <= n; i++) b.solid.box(Math.max(-w / 2 + 0.22, Math.min(w / 2 - 0.22, -w / 2 + (i * w) / n)), ground + 0.25, 0.1, 0.42, top - ground - 0.7, 0.26);
  }
  roof(b, -w / 2, w / 2, -d, 0, top, 1, stone, 'office');
}

// --------------------------------------------------------------------- neon

function neon(b: Builder, lot: Lot): void {
  const { rng } = b;
  const { w, d, corner } = lot;
  const floors = rng.int(1, 6);
  const floor = 3.3;
  const ground = rng.range(4.2, 5.2);
  const hue = rng.pick([0x3b3440, 0x4a4648, 0x6e5a4e, 0x2e3a44, 0x8a7f76, 0x54343a, 0x77808a, 0xa89a8a]);
  const skin = rng.pick(['plaster', 'concrete', 'brick', 'metal'] as const);
  const body = style(skin, hue, rng.pick(['sash', 'ribbon', 'curtain', 'works'] as const), {
    bay: rng.range(2.4, 3.4), floor, recess: 0.18, frame: rgb(0x2a2c30), mirror: 0.25, glass: rng.pick(COATINGS), lit: 0.55,
    hole: [0.18, 0.82, 0.24, 0.84],
  });
  const stone = plain(shade(rgb(hue), 0.6), 0.9);
  const top = ground + floors * floor;
  shopfront(b, w, ground, rng.pick(['bar', 'dinner', 'shop', 'cafe']), { stone, wood: rgb(rng.pick([0x141318, 0x23141c, 0x101a20])), neon: true });
  b.volume(-w / 2, w / 2, -d, -0.02, 0, ground, { front: { ...body, windows: 'none' }, side: corner ? { ...body, windows: 'none' } : undefined });
  b.volume(-w / 2, w / 2, -d, 0, ground, top, { front: body, side: corner ? body : { ...body, windows: 'none' }, back: body });

  // Tubes round the edges of the front.
  const tube = rng.pick([0xff3d8a, 0x35d8ff, 0xffb43a, 0x7dff8a, 0xb46bff, 0xff4a35]);
  if (rng.chance(0.6)) {
    b.paint(plain(tube, 1, 0, 0.75));
    for (const y of rng.chance(0.5) ? [top - 0.2] : [ground + 0.1, top - 0.2]) b.solid.box(0, y, 0.12, w - 0.3, 0.07, 0.07, true);
    if (rng.chance(0.6)) for (const x of [-w / 2 + 0.16, w / 2 - 0.16]) b.solid.box(x, ground + 0.1, 0.12, 0.07, top - ground - 0.3, 0.07);
    b.glow(0, ground + 1, 2.4, tube, 50);
  }
  // Signs standing out over the pavement, one above another.
  const blades = rng.int(1, 3);
  for (let i = 0; i < blades; i++) {
    const n = rng.int(0, SIGNS.neonBlade.length - 1);
    const h = Math.min(top - ground + 0.6, rng.range(3.2, 6.5));
    const x = -w / 2 + 0.5 + ((w - 1) * (i + rng.range(0.1, 0.9))) / blades;
    const y = ground + h / 2 + rng.range(0, Math.max(0, top - ground - h));
    const out = 0.35 + h / 8;
    b.paint(plain(0x141416, 0.9, 0.3)).box(x, y - h / 2 - 0.05, out, 0.22, h + 0.1, h / 4 + 0.1, true);
    for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.neonBlade[n]!, x + (turn > 0 ? 0.12 : -0.12), y, out, h / 4, h, turn, 3);
    b.glow(x, y - h * 0.3, out + 1.4, BLADE_LIGHT[n]!, 70);
  }
  const wide = rng();
  if (wide < 0.24 && w > 10 && top > 11) {
    // A screen, over most of the front.
    const sw = w * 0.7;
    const c = rng.pick([...SIGNS.wide, ...SIGNS.wide, SIGNS.square[1]!]);
    const sh = c.w > c.h * 1.2 ? sw / 2 : sw;
    const y = Math.max(ground + sh / 2 + 0.4, top - sh / 2 - 0.4);
    b.paint(plain(0x0c0d0f, 0.8, 0.3)).box(0, y - sh / 2 - 0.15, 0.2, sw + 0.3, sh + 0.3, 0.4, true);
    b.sign(c, 0, y, 0.42, sw, sh, 0, 1.7);
    b.glow(0, y - sh / 3, 4, 0xbfd8ff, 130);
  } else if (wide < 0.5) {
    // Or a hoarding on legs on the roof.
    const sw = Math.min(w * 0.9, 12);
    b.paint(plain(0x3a3d42, 0.9, 0.4));
    for (const x of [-sw / 3, 0, sw / 3]) {
      b.solid.bar(x, top, -1.2, x, top + 2, -1.2, 0.14);
      b.solid.bar(x, top, -3.2, x, top + 2 + sw * 0.35, -1.4, 0.1);
    }
    b.solid.box(0, top + 1.9, -1.3, sw + 0.3, sw / 2 + 0.3, 0.18, true);
    b.sign(rng.pick(SIGNS.wide), 0, top + 2.05 + sw / 4, -1.18, sw, sw / 2, 0, 1.3);
  }
  if (rng.chance(0.3) && w > 12) {
    // A marquee, edged with bulbs.
    b.paint(plain(0x7a1420, 0.6)).box(0, ground - 0.7, 1.05, 7, 0.8, 2.1, true);
    b.sign(SIGNS.neon[rng.pick([17, 19, 9])]!, 0, ground - 0.3, 2.12, 3.2, 0.78, 0, 2.6);
    b.paint(plain(0xffc873, 1, 0, 1));
    for (let i = 0; i < 24; i++) {
      b.solid.box(-3.4 + i * 0.296, ground - 0.74, 2.11, 0.08, 0.08, 0.06, true);
      b.solid.box(-3.4 + i * 0.296, ground + 0.06, 2.11, 0.08, 0.08, 0.06, true);
    }
    b.glow(0, ground - 1, 2.6, 0xffc06a, 90);
    for (let i = 0; i < 4; i++) b.person(rng.pick(['talk', 'listen', 'phone_text', 'idle']), -2.4 + i * 1.5, 0, 0.7 + rng() * 0.5, rng.range(-1.4, 1.4));
  }
  for (let i = rng.int(1, 6); i > 0; i--) b.thing('aircon', rng.range(-w / 2 + 0.6, w / 2 - 0.6), ground + rng.int(0, Math.max(0, floors - 1)) * floor + 0.1, 0.02);
  roof(b, -w / 2, w / 2, -d, 0, top, 0.8, stone, 'loft');
}

// --------------------------------------------------------------------- port

function port(b: Builder, lot: Lot): void {
  const { rng } = b;
  const { w, d } = lot;
  const kind = w < 13 ? 'office' : rng.pick(['shed', 'shed', 'works', 'stack', 'works']);
  if (kind === 'office') {
    brick(b, { ...lot, trade: rng.pick(['works', 'none', 'cafe']) });
    return;
  }
  if (kind === 'stack') {
    // A yard of boxes behind a fence.
    const hues = ['8e3b2a', '2f5f7a', 'b0792c', '3f6b4c', '7b8286', '5a2f4a', '9c4a22', '274a63'];
    for (let x = -w / 2 + 3.3; x < w / 2 - 2; x += 6.4) {
      for (let z = -2.6; z > -d + 1; z -= 2.7) {
        const high = rng.int(1, 4);
        for (let k = 0; k < high; k++) b.thing(`container:${rng.pick(hues)}`, x + rng.range(-0.06, 0.06), k * 2.6, z, rng.chance(0.5) ? Math.PI : 0);
      }
    }
    for (let x = -w / 2 + 1.5; x < w / 2; x += 3) b.thing('fence', x, 0, 0.1);
    b.paint(paint('concrete', 0x8f8a80)).sheet([-w / 2, 0.03, 0], [w / 2, 0.03, 0], [w / 2, 0.03, -d], [-w / 2, 0.03, -d]);
    return;
  }
  const eaves = rng.range(6.5, 10);
  const steel = kind === 'shed';
  const hue = steel ? rng.pick([0x7f9099, 0x8c5a42, 0x5f7a6c, 0xb0aa9c, 0x45647c, 0x9b9fa1]) : rng.pick([0x7a5245, 0x644238, 0x8a6a58]);
  const skin = steel ? 'sheet' : 'oldbrick';
  const wall = style(skin, hue, steel ? 'none' : 'works', { bay: 4.2, floor: eaves - 1, hole: [0.16, 0.84, 0.34, 0.9], recess: 0.3, frame: rgb(0x2b3133), lit: 0.3 });
  b.volume(-w / 2, w / 2, -d, 0, 0, eaves, { front: wall, side: wall, back: wall }, { from: 0.4, to: eaves });
  const cap = paint('sheet', steel ? shade(rgb(hue), 0.8) : 0x6b6f70, { rough: 1.1 });
  if (rng.chance(0.5)) {
    // Sawtooth: a wall of glass to the north, a slope to the south, over and over.
    const teeth = Math.max(2, Math.round(w / 6.5));
    const each = w / teeth;
    for (let i = 0; i < teeth; i++) {
      const x0 = -w / 2 + i * each;
      const s = b.paint(cap);
      s.sheet([x0, eaves, 0], [x0 + each, eaves + 2.6, 0], [x0 + each, eaves + 2.6, -d], [x0, eaves, -d]);
      b.wall(x0 + each, eaves, 0, Math.PI / 2, [[0, 0], [d, 0], [d, 2.6], [0, 2.6]], { ...wall, windows: 'works', floor: 2.6, bay: 3, hole: [0.04, 0.96, 0.12, 0.92], lit: 0.8 });
      for (const [z, turn] of [[0, 0], [-d, Math.PI]] as const) {
        const tri: [number, number][] = turn ? [[0, 0], [each, 0], [0, 2.6]] : [[0, 0], [each, 0], [each, 2.6]];
        b.wall(turn ? x0 + each : x0, eaves, z, turn, tri, { ...wall, windows: 'none' });
      }
    }
  } else {
    const rise = w * 0.13;
    const s = b.paint(cap);
    s.sheet([-w / 2 - 0.3, eaves - 0.05, 0.4], [0, eaves + rise, 0.4], [0, eaves + rise, -d - 0.4], [-w / 2 - 0.3, eaves - 0.05, -d - 0.4]);
    s.sheet([0, eaves + rise, 0.4], [w / 2 + 0.3, eaves - 0.05, 0.4], [w / 2 + 0.3, eaves - 0.05, -d - 0.4], [0, eaves + rise, -d - 0.4]);
    b.wall(-w / 2, eaves, 0, 0, [[0, 0], [w, 0], [w / 2, rise]], { ...wall, windows: 'none' });
    b.wall(w / 2, eaves, -d, Math.PI, [[0, 0], [w, 0], [w / 2, rise]], { ...wall, windows: 'none' });
    for (let i = 0; i < 4; i++) b.thing('vent', 0, eaves + rise - 0.1, -d * (0.2 + i * 0.2), 0, 1.7);
  }
  const doors = Math.max(1, Math.round(w / 9));
  for (let i = 0; i < doors; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / doors;
    b.paint(paint('shutter', rng.pick([0x5c6f7a, 0xa0522c, 0x7d8486, 0x3c5a48]))).box(x, 0, 0.03, 4.6, 4.9, 0.08);
    b.paint(plain(0xd8b22a, 1)).box(x - 2.45, 0, 0.12, 0.16, 5, 0.16);
    b.solid.box(x + 2.45, 0, 0.12, 0.16, 5, 0.16);
    b.thing('walllamp', x, 5.6, 0.02, 0, 1.4);
    if (rng.chance(0.5)) b.sign(SIGNS.icon[ICON.parking]!, x + 3.3, 2.6, 0.06, 0.6, 0.6);
  }
  const sw = Math.min(w * 0.55, 9);
  b.sign(SIGNS.painted[rng.pick([28, 29, 30, 31])]!, 0, eaves - 0.75, 0.05, sw, sw / 5, 0, 0.35);
  for (let i = rng.int(1, 3); i > 0; i--) b.thing('pallets', rng.range(-w / 2 + 1, w / 2 - 1), 0, rng.range(0.7, 1), rng() * 3);
  for (let i = rng.int(1, 4); i > 0; i--) b.thing('drum', rng.range(-w / 2 + 1, w / 2 - 1), 0, 0.5, rng() * 6);
  if (rng.chance(0.4)) {
    // A stack, square at the foot.
    const x = rng.range(-w / 3, w / 3);
    b.paint(paint('oldbrick', 0x7a4a38)).tube(x, 0, -d * 0.6, 1.7, 1.05, eaves + rng.range(14, 22), 12);
  } else if (rng.chance(0.4)) for (let i = 0; i < 2; i++) b.thing('silo', w / 2 - 3.4 - i * 6.4, 0, -d - 4);
}

// ------------------------------------------------------------------- modern

function modern(b: Builder, { w, d, trade, corner }: Lot): void {
  const { rng } = b;
  const floors = rng.int(4, 11);
  const floor = 3.05;
  const ground = 3.8;
  const skin = rng.pick(['plaster', 'palebrick', 'concrete', 'planks', 'brick'] as const);
  const hue = rng.pick(skin === 'planks' ? [0x9b7650, 0x7d5f43] : skin === 'brick' ? [0x8a6858, 0x584a45] : [0xe4e1da, 0xd3cfc6, 0xb8b8b4, 0xc9bfae, 0x8f9698]);
  const frame = rgb(rng.pick([0x24282b, 0x3c4144, 0x24282b]));
  const body = style(skin, hue, 'french', {
    bay: rng.range(3.2, 3.8), floor, recess: 0.16, frame, lit: 0.46, hole: [0.14, 0.86, 0.02, 0.8],
  });
  const plainer = { ...body, windows: 'curtain' as const, hole: [0.28, 0.72, 0.28, 0.8] as const, mirror: 0.1 };
  const edge = paint('concrete', 0xd4d1c8);
  if (trade !== 'none') {
    shopfront(b, w, ground + 0.3, trade, { stone: edge, wood: rgb(0x24282b) });
    b.volume(-w / 2, w / 2, -d, -0.02, 0, ground, { front: { ...body, windows: 'none' }, side: { ...plainer, floor: ground } });
  } else {
    b.volume(-w / 2, w / 2, -d, 0, 0, ground, { front: { ...body, windows: 'curtain', floor: ground, hole: [0.06, 0.94, 0.02, 0.88], lit: 0.8, mirror: 0.15 }, side: plainer });
    b.paint(edge).box(0, ground - 0.7, 1, 4.4, 0.18, 2, true);
    for (const x of [-w / 2 + 1.6, w / 2 - 1.6]) {
      b.thing('bed', x, 0, 0.75);
      for (let i = 0; i < 3; i++) b.plant('bush', x - 0.8 + i * 0.8, 0.42, 0.75, rng.range(3.4, 5));
    }
  }
  const top = ground + floors * floor;
  b.volume(-w / 2, w / 2, -d, 0, ground, top, { front: body, side: corner ? plainer : { ...plainer, windows: rng.chance(0.4) ? 'curtain' : 'none' }, back: body });
  const n = Math.max(1, Math.round(w / body.bay));
  const each = w / n;
  // Balconies in stacks, or right across, or stepped from floor to floor.
  const how = rng.int(0, 2);
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < n; i++) {
      const on = how === 0 ? i % 2 === 0 : how === 1 ? true : (i + f) % 3 !== 0;
      if (!on) continue;
      const x = -w / 2 + (i + 0.5) * each;
      const y = ground + f * floor;
      b.thing('deck', x, y, 0, 0, [each * (how === 1 ? 1 : 0.92), 1, 0.92]);
      b.thing('deckglass', x, y, 0, 0, [each * (how === 1 ? 1 : 0.92), 1, 0.92]);
      if (f < 6 && rng.chance(0.3)) b.thing(rng.pick(['potplant', 'potplant2']), x - each * 0.3, y, 0.9, rng() * 6, 0.8);
      if (f < 4 && rng.chance(0.18)) b.thing('plasticchair', x + each * 0.2, y, 0.75, rng.range(-0.8, 0.8));
      if (f < 5 && rng.chance(0.08)) b.person(rng.pick(['phone_talk', 'idle', 'drink', 'talk']), x, y, 0.95, rng.range(-0.5, 0.5));
    }
  }
  b.paint(edge).box(0, top, -d / 2 + 0.2, w + 0.5, 0.35, d + 0.9, true);
  // The last floor stands back, with a garden in front of it.
  if (rng.chance(0.6) && w > 12) {
    b.volume(-w / 2 + 2, w / 2 - 2, -d + 1, -2.6, top + 0.35, top + 3.5, { front: { ...body, windows: 'curtain', hole: [0.04, 0.96, 0.02, 0.92], mirror: 0.2 }, side: plainer });
    roof(b, -w / 2 + 2, w / 2 - 2, -d + 1, -2.6, top + 3.5, 0.3, edge, 'office');
    for (let i = 0; i < 5; i++) b.plant('bush', rng.range(-w / 2 + 1, w / 2 - 1), top + 0.3, -1, rng.range(4, 6));
  } else roof(b, -w / 2, w / 2, -d, 0, top + 0.35, 0.5, edge, 'office');
}

export const RECIPES: Record<District, (b: Builder, lot: Lot) => void> = {
  downtown, brick, terrace, neon, port, modern,
};

/** How wide the plots are in each district, and how deep. */
export const PLOTS: Record<District, { wide: [number, number]; deep: [number, number]; trade: (rng: Rng) => Trade }> = {
  downtown: { wide: [17, 38], deep: [20, 27], trade: (r) => r.pick(['shop', 'cafe', 'none', 'shop', 'dinner']) },
  brick: { wide: [12, 24], deep: [14, 19], trade: (r) => r.pick(['shop', 'works', 'none', 'cafe', 'bar', 'shop']) },
  terrace: { wide: [8.5, 15], deep: [11, 14], trade: (r) => r.pick(['shop', 'cafe', 'dinner', 'shop', 'cafe', 'none']) },
  neon: { wide: [9, 20], deep: [13, 18], trade: (r) => r.pick(['bar', 'dinner', 'bar', 'shop']) },
  port: { wide: [10, 32], deep: [18, 27], trade: () => 'works' },
  modern: { wide: [15, 28], deep: [13, 16], trade: (r) => r.pick(['none', 'cafe', 'shop', 'none', 'cafe']) },
};

/**
 * A building nobody will ever stand in front of: the next street's backs, and
 * the skyline behind them. Walls and windows, and an outline worth having.
 */
export function backdrop(b: Builder, kind: District, w: number, d: number, tall: number): void {
  const { rng } = b;
  if (kind === 'port' && tall < 24) {
    if (rng.chance(0.4)) {
      port(b, { w, d, corner: 0, trade: 'none', forecourt: 0 });
      return;
    }
  }
  const glassy = tall > 34 && rng.chance(kind === 'downtown' ? 0.8 : 0.45);
  const hues: Record<District, number[]> = {
    downtown: [0x9c9890, 0x7a7d80, 0xc2bcae, 0x5b6066], brick: [0x7c5a4c, 0x664a3f, 0x937a6a, 0x7a7268],
    terrace: STUCCO, neon: [0x5a5258, 0x7a7276, 0x8d8780, 0x44505a], port: [0x8b5a48, 0x7f8788, 0x9b948a], modern: [0xd8d5cd, 0xc0bcb2, 0x9ea3a4, 0xb79c86],
  };
  const skin: SkinName = kind === 'brick' ? rng.pick(['brick', 'oldbrick', 'palebrick']) : kind === 'terrace' ? 'plaster' : rng.pick(['concrete', 'plaster', 'palebrick']);
  const body = glassy
    ? style('metal', 0x33393e, 'curtain', { bay: 3, floor: 3.9, hole: [0.02, 0.98, 0.005, 0.995], recess: 0.07, frame: rgb(0x33393e), mirror: 0.9, glass: rng.pick(COATINGS), lit: 0.42 })
    : style(skin, rng.pick(hues[kind]), rng.pick(['sash', 'sash', 'ribbon']), { bay: rng.range(2.8, 3.6), floor: rng.range(3.1, 3.7), lit: 0.4, hole: [0.27, 0.73, 0.28, 0.8] });
  const cap = paint(body.skin, shade(body.tint, 0.85));
  let y = 0;
  let [x0, x1, z0, z1] = [-w / 2, w / 2, -d, 0];
  const steps = tall > 45 ? rng.int(1, 3) : 1;
  for (let i = 0; i < steps; i++) {
    const next = i === steps - 1 ? tall : y + (tall - y) * rng.range(0.45, 0.7);
    b.volume(x0, x1, z0, z1, y, next, { front: body, side: body });
    y = next;
    if (i < steps - 1) {
      roof(b, x0, x1, z0, z1, y, 0.8, cap, 'bare');
      const cut = rng.range(1.5, w * 0.14);
      x0 += cut;
      x1 -= cut;
      z0 += cut * 0.7;
      z1 -= cut * 0.7;
    }
  }
  if (!glassy && tall < 20 && rng.chance(0.4)) {
    // Pitched, for a change of outline.
    const rise = (z1 - z0) * 0.28;
    const s = b.paint(paint(rng.pick(['slate', 'clay'] as const)));
    s.sheet([x0, y, z1 + 0.3], [x1, y, z1 + 0.3], [x1, y + rise, (z0 + z1) / 2], [x0, y + rise, (z0 + z1) / 2]);
    s.sheet([x1, y, z0 - 0.3], [x0, y, z0 - 0.3], [x0, y + rise, (z0 + z1) / 2], [x1, y + rise, (z0 + z1) / 2]);
    b.wall(x1, y, z1, Math.PI / 2, [[0, 0], [z1 - z0, 0], [(z1 - z0) / 2, rise]], { ...body, windows: 'none' });
    b.wall(x0, y, z0, -Math.PI / 2, [[0, 0], [z1 - z0, 0], [(z1 - z0) / 2, rise]], { ...body, windows: 'none' });
    return;
  }
  roof(b, x0, x1, z0, z1, y, 0.9, cap, kind === 'brick' ? 'loft' : 'office');
  if (tall > 70 && rng.chance(0.6)) b.thing('mast', (x0 + x1) / 2, y, (z0 + z1) / 2, 0, 1.5);
}
