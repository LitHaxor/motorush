// What a street hangs out to be looked at: neon, blade signs, billboards,
// screens, banners and the names of the streets. The buildings say where there is
// room for it. This says what suits the district, and puts it up.
//
// None of it is a light. A sign burns in its own shader, a glow is lent to the
// list in glow.ts, and the wet road finds the rest by itself.

import type { Builder } from './builder';
import type { District } from './districts';
import { PENNANT } from './hoardings';
import { BLADE_LIGHT, NEON_LIGHT, SIGNS, type Cell } from './signs';
import { plain } from './skins';

interface House {
  /** Which of the tubes would hang here, and how many shops out of a hundred have one. */
  neon: readonly number[];
  shops: number;
  /** The same for signs that stand out over the pavement. */
  blades: readonly number[];
  fronts: number;
  /** Fronts in a hundred with a tube run round the edge of them, and roofs with a hoarding. */
  edged: number;
  roofs: number;
  tubes: readonly number[];
}

const ANY = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

const HOUSE: Record<District, House> = {
  downtown: { neon: [2, 4, 9, 11, 14, 17], shops: 26, blades: [0, 13, 8], fronts: 26, edged: 5, roofs: 16, tubes: [0xffb03a, 0x2f8cff] },
  brick: { neon: [2, 5, 12, 13, 15, 16], shops: 34, blades: [1, 0, 7, 14], fronts: 34, edged: 6, roofs: 26, tubes: [0xff3020, 0xffa826] },
  terrace: { neon: [2, 13, 15, 16], shops: 17, blades: [0, 14, 1], fronts: 15, edged: 0, roofs: 0, tubes: [0xffa826] },
  neon: { neon: ANY(20), shops: 78, blades: ANY(16), fronts: 100, edged: 62, roofs: 30, tubes: [0xff2338, 0x12b4ff, 0xffa01e, 0x18d884, 0x3f55ff, 0xff1f86] },
  port: { neon: [2, 13, 16], shops: 34, blades: [6, 1], fronts: 20, edged: 0, roofs: 24, tubes: [0xff3020] },
  modern: { neon: [2, 8, 14, 16], shops: 20, blades: [14, 8, 15], fronts: 12, edged: 5, roofs: 7, tubes: [0x18c8c0, 0xffb03a] },
};

const IRON = plain(0x141416, 0.9, 0.3);
const FRAME = plain(0x3a3d42, 0.9, 0.4);

/** The name of a shop in tubes over the door, if it is that sort of shop. */
export function tubeSign(b: Builder, kind: District, cx: number, head: number, each: number): boolean {
  const { rng } = b;
  const house = HOUSE[kind];
  if (!rng.chance(house.shops / 100)) return false;
  const n = b.fresh('neon', house.neon, 90);
  const w = Math.min(each - 0.5, 4.6);
  b.sign(SIGNS.neon[n]!, cx, head + 0.36 + rng.range(0, kind === 'neon' ? 0.5 : 0.1), 0.26, w, w / 4, 0, 3);
  b.glow(cx, head - 0.2, 2.2, NEON_LIGHT[n]!, kind === 'neon' ? 52 : 30);
  return true;
}

/**
 * Tubes round the edges of a front, and signs standing out from it over the
 * pavement, unless there is something on the front they would be in the way of.
 */
export function tubes(b: Builder, kind: District, w: number, ground: number, top: number, bare = true): void {
  const { rng } = b;
  const house = HOUSE[kind];
  if (rng.chance(house.edged / 100)) {
    const hue = rng.pick(house.tubes);
    b.paint(plain(hue, 1, 0, 0.75));
    for (const y of rng.chance(0.5) ? [top - 0.2] : [ground + 0.1, top - 0.2]) b.solid.box(0, y, 0.12, w - 0.3, 0.07, 0.07, true);
    if (rng.chance(0.6)) for (const x of [-w / 2 + 0.16, w / 2 - 0.16]) b.solid.box(x, ground + 0.1, 0.12, 0.07, top - ground - 0.3, 0.07);
    b.glow(0, ground + 1, 2.4, hue, 50);
  }
  if (!bare || !rng.chance(house.fronts / 100) || top - ground < 3) return;
  const many = kind === 'neon' ? rng.int(1, 3) : 1;
  for (let i = 0; i < many; i++) {
    const n = b.fresh('blades', house.blades, 60);
    const h = Math.min(top - ground + 0.6, kind === 'neon' ? rng.range(3.2, 6.5) : rng.range(2.6, 4));
    const x = -w / 2 + 0.5 + ((w - 1) * (i + rng.range(0.1, 0.9))) / many;
    const y = ground + h / 2 + rng.range(0, Math.max(0, Math.min(6, top - ground - h)));
    const out = 0.35 + h / 8;
    b.paint(IRON).box(x, y - h / 2 - 0.05, out, 0.22, h + 0.1, h / 4 + 0.1, true);
    for (const turn of [Math.PI / 2, -Math.PI / 2]) b.sign(SIGNS.neonBlade[n]!, x + (turn > 0 ? 0.12 : -0.12), y, out, h / 4, h, turn, 3);
    b.glow(x, y - h * 0.3, out + 1.4, BLADE_LIGHT[n]!, kind === 'neon' ? 60 : 34);
  }
}

/** Do something with the builder turned to face whoever is coming, and put it back. */
function turned(b: Builder, x: number, y: number, z: number, by: number, build: () => void): void {
  const was = { x: b.x, y: b.y, z: b.z, yaw: b.yaw };
  const p = b.point(x, y, z);
  b.at(p.x, p.y, p.z, was.yaw + b.oncoming * by);
  build();
  b.at(was.x, was.y, was.z, was.yaw);
}

const ADS = ANY(SIGNS.hoarding.length);
/** Something to look at that is not already up next door. */
export const hoarding = (b: Builder): Cell => SIGNS.hoarding[b.fresh('ads', ADS, 190)]!;

/** A hoarding on legs on the roof, turned toward the riders. */
export function roofHoarding(b: Builder, kind: District, w: number, d: number, top: number): void {
  if (w < 9 || d < 9 || !b.rng.chance(HOUSE[kind].roofs / 100)) return;
  const sw = Math.min(w * 0.82, 12);
  const sh = sw / 2;
  turned(b, 0, top, -1.4 - sw * 0.24, 0.5, () => {
    b.paint(FRAME);
    for (const x of [-sw * 0.4, -sw * 0.13, sw * 0.13, sw * 0.4]) {
      b.solid.bar(x, 0, -0.1, x, 1.9 + sh, -0.1, 0.13);
      b.solid.bar(x, 0, -2.4, x, 1.9 + sh * 0.8, -0.16, 0.09);
      b.solid.bar(x, 0.9, -1.4, x, 1.2, -0.1, 0.07);
    }
    for (const y of [1.2, 1.7]) b.solid.bar(-sw * 0.48, y, -0.1, sw * 0.48, y, -0.1, 0.07);
    // Somewhere to stand to paste the next one up, and lamps along it.
    b.solid.box(0, 1.62, 0.55, sw, 0.06, 0.8, true);
    b.solid.box(0, 1.85, -0.02, sw + 0.3, sh + 0.3, 0.14, true);
    b.sign(hoarding(b), 0, 2 + sh / 2, 0.08, sw, sh, 0, 1.1);
    for (const x of [-sw * 0.33, 0, sw * 0.33]) {
      b.paint(FRAME).bar(x, 1.65, 0.9, x, 2.1, 1.15, 0.05);
      b.paint(plain(0xffe6c0, 1, 0, 0.9)).box(x, 2.08, 1.12, 0.42, 0.08, 0.16, true);
    }
  });
}

/** A big one painted or pasted on the end of a building, that faces up the road. */
export function gableHoarding(b: Builder, w: number, d: number, top: number): void {
  const e = b.oncoming || 1;
  const p = Math.min(d * 0.78, 11);
  b.paint(FRAME).box(e * (w / 2 + 0.05), top - 1 - p / 2 - 0.12, -d / 2, 0.1, p / 2 + 0.24, p + 0.24, true);
  b.sign(hoarding(b), e * (w / 2 + 0.12), top - 1 - p / 4, -d / 2, p, p / 2, (e * Math.PI) / 2, 0.75);
}

/** A wall of lamps that shows one advertisement after another. */
export function screen(b: Builder, x: number, y: number, z: number, w: number, by = 0): void {
  const h = w / 2;
  // Where in the round it starts, so that two in sight are not on the same one.
  const id = b.rng.int(1, 7);
  turned(b, x, y, z, by, () => {
    b.paint(plain(0x0a0b0d, 0.7, 0.4)).box(0, -0.2, -0.3, w + 0.4, h + 0.4, 0.5, true);
    b.sign(SIGNS.hoarding[0]!, 0, h / 2, 0, w, h, 0, 1, id);
    b.glow(0, h * 0.2, 5, 0xe8dcc8, 150);
  });
}

/** A pair of banners down a lamp post, across the way everybody is going. */
export function lampBanners(b: Builder, kind: District, tall: boolean): void {
  const { rng } = b;
  const cell = SIGNS.pennant[rng.chance(0.68) ? PENNANT[kind] : rng.chance(0.6) ? PENNANT.festival : PENNANT.race]!;
  const h = tall ? 2.25 : 1.6;
  const w = h / 3;
  const y = tall ? 5.5 : 4.15;
  for (const e of [1, -1]) {
    b.paint(IRON);
    for (const at of [y + h / 2 + 0.02, y - h / 2 - 0.02]) b.solid.bar(0, at, 0, 0, at, e * (w + 0.22), 0.032);
    b.cloth(cell, 0, y, e * (0.16 + w / 2), w, h, Math.PI / 2, 2, 5, (_, down) => 0.075 * Math.sin(down * Math.PI));
  }
}

/** A banner across the street, on wires between two poles `half` either side of the middle. */
export function slungBanner(b: Builder, cell: Cell, half: number, y: number): void {
  const w = 10.4;
  const h = w / 8;
  b.paint(IRON);
  for (const e of [-1, 1]) {
    b.solid.tube(e * half, 0, 0, 0.11, 0.07, y + 1.5, 8);
    for (const [near, far] of [[y + h / 2, y + 1.35], [y - h / 2, y - 0.5]] as const) b.solid.bar((e * w) / 2, near, 0, e * half, far, 0, 0.028);
  }
  // Tight along the top, and only the bottom of it free.
  b.cloth(cell, 0, y, 0, w, h, 0, 14, 3, (across, down) => 0.16 * down * Math.sin(across * Math.PI));
}

/** Which street this is and which that is, on the corner of the two. */
export function namePlates(b: Builder, own: number, other: number): void {
  b.thing('signpost', 0, 0, 0);
  const plate = (n: number, y: number, turn: number): void => {
    for (const side of [0, Math.PI]) {
      const a = turn + side;
      b.sign(SIGNS.street[n]!, Math.sin(a) * 0.035, y, Math.cos(a) * 0.035, 1.08, 0.27, a);
    }
  };
  plate(own, 3.02, 0);
  plate(other, 2.72, Math.PI / 2);
}
