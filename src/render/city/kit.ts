// The parts box: everything towns are furnished with, and the pictures it wears.
//
// Loaded once and kept for every race after. Nothing in here depends on the seed.

import * as THREE from 'three';
import type { ModelLibrary } from '../models';
import { coarser, simplifierReady } from './coarse';
import { loadCars, type CarKit } from './cars';
import { loadPeople, type PeopleKit } from './crowd';
import type { Thing } from './field';
import { download, HASTY } from '../download';
import { packPicture } from '../packing';
import { blankLayers, loadLayers, type LayerOptions, type Sheet } from './layers';
import { Shape } from './shape';
import { drawSigns } from './signs';
import { FIRST_PROP, paint, plain } from './skins';
import type { SkinTextures } from './solid';
import town from './town.json';

export interface TownKit {
  skins: SkinTextures;
  rooms: THREE.Texture;
  signs: THREE.Texture;
  people: PeopleKit | null;
  cars: CarKit;
  /** The shape of something by name, made the first time it is wanted. */
  shape(name: string): { geometry: THREE.BufferGeometry; coarse: THREE.BufferGeometry | null; glass: boolean; reach: number; shadow: boolean } | null;
  dispose(): void;
}

const BASE = '/town';

async function orBlank(
  renderer: THREE.WebGLRenderer, sheets: Sheet[], count: number, options: LayerOptions,
): Promise<THREE.Texture[]> {
  try {
    return await loadLayers(renderer, sheets, options);
  } catch (err) {
    console.warn('[motorush] town pictures unavailable, using flat colour', err);
    return blankLayers(count, options);
  }
}

/** The scanned furniture, as a shape each. */
async function loadProps(): Promise<Map<string, Shape>> {
  const props = new Map<string, Shape>();
  try {
    const got = await (await download(`${BASE}/props.bin`, HASTY)).arrayBuffer();
    const { table, items } = town.props;
    const read = <T>(Kind: { new(b: ArrayBuffer, at: number, n: number): T }, [at, n]: number[]): T => new Kind(got, at!, n!);
    const position = read(Float32Array, table.position);
    const normal = read(Float32Array, table.normal);
    const uv = read(Float32Array, table.uv);
    const layer = read(Uint8Array, table.layer);
    const index = read(Uint32Array, table.index);
    for (const { name, start, count } of items) {
      const s = new Shape();
      const seen = new Map<number, number>();
      for (let i = start; i < start + count; i++) {
        const v = index[i]!;
        let at = seen.get(v);
        if (at === undefined) {
          s.paint({ skin: FIRST_PROP + layer[v]!, tint: [1, 1, 1], rough: 1, metal: 0, glow: 0 });
          at = s.corner(
            position[v * 3]!, position[v * 3 + 1]!, position[v * 3 + 2]!,
            normal[v * 3]!, normal[v * 3 + 1]!, normal[v * 3 + 2]!, uv[v * 2]!, uv[v * 2 + 1]!,
          );
          seen.set(v, at);
        }
        s.index[s.indices++] = at;
        if (s.indices + 1 > s.index.length) {
          const more = new Uint32Array(s.index.length * 2);
          more.set(s.index);
          s.index = more;
        }
      }
      props.set(name, s);
    }
  } catch (err) {
    console.warn('[motorush] street furniture unavailable, drawing plainer things', err);
  }
  return props;
}

export async function loadTownKit(renderer: THREE.WebGLRenderer, models: Promise<ModelLibrary>): Promise<TownKit> {
  const names = town.skins.map((s) => s.name);
  const { layers, cols } = town.props;
  const sheet = { cols, rows: Math.ceil(layers / cols), count: layers };
  const facing = ['pair', 'cutout'] as const;
  const [[colour], [bumps, rough], [propColour], [propBumps, propRough], [rooms], people, cars, props] = await Promise.all([
    orBlank(renderer, names.map((n) => ({ url: `${BASE}/${n}_c.webp` })), names.length, { width: 1024, height: 1024, kinds: ['colour'], blank: [150, 150, 150, 255] }),
    orBlank(renderer, names.map((n) => ({ url: `${BASE}/${n}_n.jpg` })), names.length, { width: 512, height: 512, kinds: facing, blank: [128, 128, 200, 255] }),
    orBlank(renderer, [{ url: `${BASE}/props_c.webp`, ...sheet }], layers, { width: 512, height: 512, kinds: ['colour'], blank: [130, 110, 90, 255] }),
    orBlank(renderer, [{ url: `${BASE}/props_n.jpg`, ...sheet }], layers, { width: 512, height: 512, kinds: facing, blank: [128, 128, 160, 255] }),
    orBlank(renderer, town.rooms.map((_, i) => ({ url: `${BASE}/room_${String(i).padStart(2, '0')}.webp` })), town.rooms.length, { width: 1024, height: 512, kinds: ['colour'], blank: [120, 100, 80, 255] }),
    loadPeople(renderer),
    loadCars(models),
    loadProps(),
    simplifierReady(),
  ]);
  // Eight million pixels of it, so worth the same trouble as a photograph.
  const signs = await packPicture(drawSigns(), 'colour');
  const made = new Map<string, ReturnType<TownKit['shape']>>();
  return {
    skins: {
      colour: colour!, bumps: bumps!, rough: rough!, propColour: propColour!, propBumps: propBumps!, propRough: propRough!,
    },
    rooms: rooms!,
    signs,
    people,
    cars,
    shape(name) {
      let found = made.get(name);
      if (found === undefined) {
        found = make(name, props);
        made.set(name, found);
      }
      return found;
    },
    dispose() {
      for (const t of [colour, bumps, rough, propColour, propBumps, propRough, rooms, signs]) t!.dispose();
      people?.dispose();
      cars.dispose();
      for (const m of made.values()) {
        m?.geometry.dispose();
        m?.coarse?.dispose();
      }
    },
  };
}

/** Pairs what is in the box with the materials of the town being built. */
export const thingFrom = (kit: TownKit, solid: THREE.Material, glass: THREE.Material) => (name: string): Thing | null => {
  const found = kit.shape(name);
  return found && { geometry: found.geometry, coarse: found.coarse, material: found.glass ? glass : solid, reach: found.reach, shadow: found.shadow };
};

// ------------------------------------------------------------------ paints

const IRON = plain(0x1b1d20, 0.75, 0.6);
const STEEL = plain(0x8a9096, 0.55, 0.85);
const GREY = plain(0x5a6067, 0.8, 0.5);
const WHITE = plain(0xe6e4de, 0.8);
const BLACK = plain(0x0f1012, 1);
const WOOD = paint('planks', 0x8a6038, { rough: 0.9 });
const DARKWOOD = paint('planks', 0x4a3426, { rough: 0.9 });
const LAMP = plain(0xffd9a0, 1, 0, 1);
const COOL = plain(0xfff1dc, 1, 0, 1);
const BULB = plain(0xffc070, 1, 0, 0.7);
const STONE = paint('concrete', 0xb4aea2);
const RUBBER = plain(0x141414, 1.6);

type Making = (s: Shape, colour: number, props: Map<string, Shape>) => { glass?: boolean; reach?: number; shadow?: boolean } | void;

function hoop(s: Shape, x: number, y: number, z: number, r: number, thick: number, sides = 14): void {
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const b = ((i + 1) / sides) * Math.PI * 2;
    s.bar(x, y + Math.sin(a) * r, z + Math.cos(a) * r, x, y + Math.sin(b) * r, z + Math.cos(b) * r, thick);
  }
}

/** Everything that can be asked for. `name:rrggbb` gives it a colour. */
const THINGS: Record<string, Making> = {
  // ------------------------------------------------------------ lighting
  lamp(s) {
    s.paint(GREY).tube(0, 0, 0, 0.16, 0.13, 1.1, 10, false);
    s.tube(0, 1.1, 0, 0.09, 0.06, 7.6, 8, false);
    s.bar(0, 8.6, 0, 0, 9.05, 2.4, 0.08);
    s.bar(0, 9.05, 2.4, 0, 9.1, 4.3, 0.07);
    s.box(0, 9.02, 4.7, 0.34, 0.12, 0.95, true);
    s.paint(LAMP).sheet([-0.13, 9.0, 4.3], [-0.13, 9.0, 5.12], [0.13, 9.0, 5.12], [0.13, 9.0, 4.3]);
    s.sheet([0.13, 9.0, 4.3], [0.13, 9.0, 5.12], [-0.13, 9.0, 5.12], [-0.13, 9.0, 4.3]);
    return { reach: 620, shadow: true };
  },
  lampold(s, _c, props) {
    s.paint(IRON).tube(0, 0, 0, 0.2, 0.15, 0.55, 8);
    s.tube(0, 0.55, 0, 0.11, 0.07, 4.2, 8, false);
    s.bar(0, 4.75, 0, 0, 5.6, 0, 0.09);
    s.bar(0, 5.1, 0, 0, 6.15, 1.6, 0.06);
    s.bar(0, 6.15, 1.6, 0, 6.2, 3.4, 0.055);
    s.bar(0, 5.6, 0, 0, 6.2, 3.3, 0.03);
    for (const z of [3.4]) {
      s.paint(IRON).tube(0, 6.02, z, 0.24, 0.07, 0.18, 8);
      s.paint(COOL).tube(0, 5.62, z, 0.12, 0.2, 0.4, 8, false);
      s.paint(IRON).tube(0, 5.52, z, 0.03, 0.13, 0.1, 8, false);
    }
    void props;
    return { reach: 620, shadow: true };
  },
  walllamp(s, _c, props) {
    const own = props.get('walllamp');
    if (own) s.add(own, 0, -0.2, 0.08);
    s.paint(LAMP).box(0, -0.08, 0.1, 0.16, 0.2, 0.1, true);
    return { reach: 90, shadow: false };
  },
  bulbs(s) {
    // Eight metres of festoon, hanging in the middle, along x.
    const at = (t: number): number => -0.55 * (1 - (t * 2 - 1) ** 2);
    s.paint(BLACK);
    for (let i = 0; i < 10; i++) s.bar((i / 10) * 8 - 4, at(i / 10), 0, ((i + 1) / 10) * 8 - 4, at((i + 1) / 10), 0, 0.012);
    s.paint(BULB);
    for (let i = 0; i < 14; i++) {
      const t = (i + 0.5) / 14;
      s.tube(t * 8 - 4, at(t) - 0.12, 0, 0.022, 0.045, 0.07, 5, false);
      s.tube(t * 8 - 4, at(t) - 0.05, 0, 0.045, 0.012, 0.04, 5, false);
    }
    return { reach: 160, shadow: false };
  },

  // -------------------------------------------------------- the kerbside
  bollard(s) {
    s.paint(IRON).tube(0, 0, 0, 0.085, 0.075, 0.86, 8);
    s.paint(WHITE).tube(0, 0.68, 0, 0.081, 0.08, 0.07, 8, false);
    return { reach: 150 };
  },
  steelbollard(s) {
    s.paint(STEEL).tube(0, 0, 0, 0.09, 0.09, 0.95, 10);
    return { reach: 150 };
  },
  railing(s) {
    // Two metres of it, along x.
    s.paint(IRON);
    for (const x of [-0.98, 0.98]) s.box(x, 0, 0, 0.05, 1.02, 0.05);
    s.box(0, 0.98, 0, 2, 0.05, 0.05);
    s.box(0, 0.16, 0, 1.95, 0.035, 0.03);
    for (let i = -7; i <= 7; i++) s.box(i * 0.125, 0.18, 0, 0.016, 0.8, 0.016);
    return { reach: 130 };
  },
  bench(s) {
    s.paint(WOOD);
    for (let i = 0; i < 4; i++) s.box(0, 0.43, 0.19 - i * 0.12, 1.8, 0.035, 0.095, true);
    for (let i = 0; i < 3; i++) s.bar(-0.9, 0.58 + i * 0.13, -0.25 - i * 0.035, 0.9, 0.58 + i * 0.13, -0.25 - i * 0.035, 0.1, 0.03);
    s.paint(IRON);
    for (const x of [-0.72, 0.72]) {
      s.box(x, 0, 0.17, 0.05, 0.43, 0.05);
      s.bar(x, 0, -0.17, x, 0.95, -0.32, 0.05);
      s.box(x, 0.4, 0, 0.05, 0.035, 0.46);
      s.box(x, 0.62, 0, 0.05, 0.03, 0.42);
    }
    return { reach: 140 };
  },
  bin(s) {
    s.paint(plain(0x22322b, 0.9, 0.3)).tube(0, 0.05, 0, 0.24, 0.26, 0.82, 12);
    s.paint(IRON).tube(0, 0.92, 0, 0.29, 0.2, 0.14, 12);
    s.box(0, 0, 0, 0.3, 0.05, 0.3);
    return { reach: 130 };
  },
  meter(s) {
    s.paint(GREY).tube(0, 0, 0, 0.035, 0.035, 1.05, 6);
    s.box(0, 1.05, 0, 0.2, 0.32, 0.14);
    s.paint(BLACK).box(0, 1.18, 0.07, 0.12, 0.1, 0.02);
    return { reach: 90, shadow: false };
  },
  newsbox(s, colour) {
    s.paint(plain(colour, 0.6, 0.2)).box(0, 0.24, 0, 0.46, 0.78, 0.4);
    s.paint(IRON).box(0, 0, 0, 0.36, 0.24, 0.3);
    s.paint(plain(0xd8d4c6)).box(0, 0.52, 0.2, 0.36, 0.38, 0.015);
    s.paint(BLACK).box(0, 0.98, 0.17, 0.3, 0.05, 0.1);
    return { reach: 100, shadow: false };
  },
  signpost(s) {
    s.paint(STEEL).tube(0, 0, 0, 0.032, 0.032, 2.95, 6);
    return { reach: 160, shadow: true };
  },
  trafficlight(s) {
    s.paint(IRON).tube(0, 0, 0, 0.1, 0.07, 3.2, 8);
    s.box(0, 2.35, 0.13, 0.3, 0.86, 0.2, true);
    s.box(0, 3.22, 0.13, 0.34, 0.04, 0.26);
    s.paint(plain(0xff2a1a, 1, 0, 1)).tube(0, 2.98, 0.23, 0.001, 0.001, 0.001, 3, false);
    s.sheet([-0.09, 2.95, 0.235], [0.09, 2.95, 0.235], [0.09, 3.13, 0.235], [-0.09, 3.13, 0.235]);
    s.paint(plain(0x2a1d06));
    s.sheet([-0.09, 2.69, 0.235], [0.09, 2.69, 0.235], [0.09, 2.87, 0.235], [-0.09, 2.87, 0.235]);
    s.paint(plain(0x07260f));
    s.sheet([-0.09, 2.43, 0.235], [0.09, 2.43, 0.235], [0.09, 2.61, 0.235], [-0.09, 2.61, 0.235]);
    return { reach: 260 };
  },
  greenlight(s) {
    s.paint(IRON).tube(0, 0, 0, 0.12, 0.08, 6.1, 8);
    s.bar(0, 5.9, 0, 0, 6.1, 5.2, 0.09);
    for (const z of [5.1]) {
      s.paint(IRON).box(0, 5.2, z, 0.34, 0.98, 0.22, true);
      s.paint(plain(0x35ff8a, 1, 0, 0.9)).sheet([-0.1, 5.28, z + 0.115], [0.1, 5.28, z + 0.115], [0.1, 5.48, z + 0.115], [-0.1, 5.48, z + 0.115]);
      s.sheet([0.1, 5.28, z - 0.115], [-0.1, 5.28, z - 0.115], [-0.1, 5.48, z - 0.115], [0.1, 5.48, z - 0.115]);
    }
    return { reach: 380 };
  },
  shelter(s) {
    // A bus stop, open toward +z, four metres long.
    s.paint(GREY);
    for (const x of [-1.95, 1.95]) for (const z of [-0.65, 0.55]) s.box(x, 0, z, 0.07, 2.35, 0.07);
    s.paint(plain(0x33393f, 0.8, 0.4)).box(0, 2.35, 0, 4.2, 0.11, 1.6, true);
    s.paint(COOL).box(0, 2.32, 0, 3.6, 0.025, 0.08, true);
    s.paint(WOOD).box(-0.3, 0.45, -0.42, 2.6, 0.05, 0.34, true);
    s.paint(GREY);
    for (const x of [-1.4, 0.8]) s.box(x, 0, -0.42, 0.05, 0.45, 0.28);
    s.box(1.95, 0.3, -0.05, 0.12, 1.75, 1.05);
    return { reach: 240 };
  },
  shelterglass(s) {
    s.paint(WHITE);
    s.box(0, 0.25, -0.65, 3.8, 2, 0.02);
    s.box(-1.95, 0.25, -0.05, 0.02, 2, 1.1);
    return { glass: true, reach: 160, shadow: false };
  },
  treepit(s) {
    s.paint(IRON);
    for (let i = -4; i <= 4; i++) if (i !== 0) s.box(i * 0.14, 0.005, 0, 0.09, 0.025, 1.2);
    s.box(0, 0, 0.62, 1.32, 0.04, 0.06);
    s.box(0, 0, -0.62, 1.32, 0.04, 0.06);
    s.box(0.65, 0, 0, 0.06, 0.04, 1.3);
    s.box(-0.65, 0, 0, 0.06, 0.04, 1.3);
    return { reach: 90, shadow: false };
  },
  bed(s) {
    // A stone trough to plant things in, two and a half metres along x.
    s.paint(STONE);
    s.box(0, 0, 0.5, 2.5, 0.55, 0.12);
    s.box(0, 0, -0.5, 2.5, 0.55, 0.12);
    s.box(1.19, 0, 0, 0.12, 0.55, 1);
    s.box(-1.19, 0, 0, 0.12, 0.55, 1);
    s.paint(paint('gravel')).box(0, 0, 0, 2.3, 0.45, 0.9);
    return { reach: 200 };
  },
  box(s, colour) {
    // A lead-coloured or painted box for a hedge.
    s.paint(plain(colour, 1)).box(0, 0, 0, 1.2, 0.5, 0.45);
    s.box(0, 0.5, 0, 1.26, 0.05, 0.5);
    return { reach: 150 };
  },

  // --------------------------------------------------------- outdoor life
  parasol(s, colour) {
    s.paint(WOOD).tube(0, 0, 0, 0.026, 0.024, 2.45, 6);
    s.paint(STONE).box(0, 0, 0, 0.5, 0.08, 0.5);
    const cloth = plain(colour, 1.5);
    const dark = plain(colour, 1.5);
    const r = 1.35;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.39;
      const b = ((i + 1) / 8) * Math.PI * 2 + 0.39;
      const p = (t: number, d: number, y: number): [number, number, number] => [Math.sin(t) * d, y, Math.cos(t) * d];
      s.paint(cloth).sheet(p(a, r, 2.14), p(b, r, 2.14), [0, 2.62, 0]);
      s.sheet(p(a, r, 1.98), p(b, r, 1.98), p(b, r, 2.14), p(a, r, 2.14));
      s.paint(dark).sheet(p(b, r, 2.13), p(a, r, 2.13), [0, 2.6, 0]);
      s.sheet(p(b, r, 1.98), p(a, r, 1.98), p(a, r, 2.14), p(b, r, 2.14));
    }
    return { reach: 220 };
  },
  awning(s, colour) {
    // One metre wide, to be stretched; comes down and out from the wall.
    const cloth = plain(colour, 1.5);
    s.paint(cloth).sheet([-0.5, 0, 1.55], [0.5, 0, 1.55], [0.5, 0.75, 0], [-0.5, 0.75, 0]);
    s.sheet([0.5, -0.01, 1.55], [-0.5, -0.01, 1.55], [-0.5, 0.74, 0], [0.5, 0.74, 0]);
    s.sheet([-0.5, -0.22, 1.55], [0.5, -0.22, 1.55], [0.5, 0, 1.55], [-0.5, 0, 1.55]);
    s.sheet([0.5, -0.22, 1.54], [-0.5, -0.22, 1.54], [-0.5, 0, 1.54], [0.5, 0, 1.54]);
    s.sheet([0.5, 0, 1.55], [0.5, 0, 0], [0.5, 0.75, 0]);
    s.sheet([-0.5, 0, 0], [-0.5, 0, 1.55], [-0.5, 0.75, 0]);
    return { reach: 300 };
  },
  stripes(s, colour) {
    // The same in stripes: one metre, four of them.
    for (let i = 0; i < 4; i++) {
      s.paint(i % 2 ? plain(colour, 1.5) : plain(0xe9e2d2, 1.5));
      const a = -0.5 + i / 4;
      const b = a + 0.25;
      s.sheet([a, 0, 1.55], [b, 0, 1.55], [b, 0.75, 0], [a, 0.75, 0]);
      s.sheet([b, -0.01, 1.55], [a, -0.01, 1.55], [a, 0.74, 0], [b, 0.74, 0]);
      s.sheet([a, -0.22, 1.55], [b, -0.22, 1.55], [b, 0, 1.55], [a, 0, 1.55]);
    }
    return { reach: 300 };
  },
  stall(s, colour) {
    // A market stall, two and a half metres of it, serving toward +z.
    s.paint(WOOD);
    for (const x of [-1.2, 1.2]) {
      s.box(x, 0, 0.75, 0.05, 2.15, 0.05);
      s.box(x, 0, -0.75, 0.05, 2.5, 0.05);
    }
    s.box(0, 0.78, 0.35, 2.4, 0.05, 1, true);
    s.box(0, 0, 0.8, 2.4, 0.78, 0.03);
    for (let i = 0; i < 6; i++) {
      s.paint(i % 2 ? plain(colour, 1.5) : plain(0xece6d6, 1.5));
      const a = -1.35 + i * 0.45;
      const b = a + 0.45;
      s.sheet([a, 2.1, 1.05], [b, 2.1, 1.05], [b, 2.62, -0.9], [a, 2.62, -0.9]);
      s.sheet([b, 2.09, 1.05], [a, 2.09, 1.05], [a, 2.61, -0.9], [b, 2.61, -0.9]);
      s.sheet([a, 1.86, 1.05], [b, 1.86, 1.05], [b, 2.1, 1.05], [a, 2.1, 1.05]);
    }
    const heaps = [0xc8401f, 0xe08a1e, 0x5d8a2a, 0xd9b93a, 0x7a2d4a, 0x9bb24a];
    for (let i = 0; i < 6; i++) {
      const x = -1 + i * 0.4;
      s.paint(WOOD).box(x, 0.83, 0.42, 0.37, 0.14, 0.62);
      s.paint(plain(heaps[i]!, 1.3));
      for (let k = 0; k < 9; k++) {
        // Round, near enough, and no two rows quite in line.
        const [fx, fz] = [x - 0.115 + (k % 3) * 0.115, 0.2 + Math.floor(k / 3) * 0.19 + (k % 2) * 0.05];
        s.tube(fx, 0.95, fz, 0.034, 0.058, 0.045, 7, false);
        s.tube(fx, 0.995, fz, 0.058, 0.026, 0.05, 7);
      }
    }
    s.paint(BULB).box(0, 2.2, 0.2, 1.6, 0.03, 0.05, true);
    return { reach: 220 };
  },
  cart(s, colour) {
    // Somewhere to buy a thing on a stick.
    s.paint(plain(colour, 0.7)).box(0, 0.42, 0, 1.5, 0.55, 0.75);
    s.paint(STEEL).box(0, 0.97, 0, 1.56, 0.04, 0.8);
    s.box(-0.35, 1.01, -0.1, 0.5, 0.18, 0.4);
    s.paint(IRON);
    for (const x of [-0.5, 0.5]) hoop(s, x, 0.36, 0.42, 0.34, 0.035);
    for (const x of [-0.72, 0.72]) s.box(x, 1, -0.33, 0.04, 1.2, 0.04);
    for (let i = 0; i < 4; i++) {
      s.paint(i % 2 ? plain(colour, 1.5) : plain(0xf0ead8, 1.5));
      const a = -0.9 + i * 0.45;
      s.sheet([a, 2.05, 0.7], [a + 0.45, 2.05, 0.7], [a + 0.45, 2.35, -0.5], [a, 2.35, -0.5]);
      s.sheet([a + 0.45, 2.04, 0.7], [a, 2.04, 0.7], [a, 2.34, -0.5], [a + 0.45, 2.34, -0.5]);
    }
    s.paint(BULB).box(0, 2.08, 0.1, 0.9, 0.03, 0.05, true);
    return { reach: 220 };
  },
  bicycle(s, colour) {
    s.paint(RUBBER);
    hoop(s, 0, 0.34, -0.52, 0.33, 0.026, 16);
    hoop(s, 0, 0.34, 0.52, 0.33, 0.026, 16);
    s.paint(STEEL);
    for (const z of [-0.52, 0.52]) for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI;
      s.bar(0, 0.34 - Math.sin(a) * 0.31, z - Math.cos(a) * 0.31, 0, 0.34 + Math.sin(a) * 0.31, z + Math.cos(a) * 0.31, 0.004);
    }
    s.paint(plain(colour, 0.5, 0.3));
    s.bar(0, 0.34, 0.52, 0, 0.3, 0.06, 0.022);
    s.bar(0, 0.34, 0.52, 0, 0.82, 0.2, 0.02);
    s.bar(0, 0.3, 0.06, 0, 0.86, 0.22, 0.03);
    s.bar(0, 0.3, 0.06, 0, 0.76, -0.34, 0.03);
    s.bar(0, 0.8, 0.2, 0, 0.82, -0.33, 0.028);
    s.bar(0, 0.34, -0.52, 0, 0.94, -0.33, 0.028);
    s.paint(BLACK).box(0, 0.88, 0.24, 0.13, 0.05, 0.26);
    s.bar(-0.24, 0.98, -0.28, 0.24, 0.98, -0.28, 0.025);
    s.paint(STEEL).tube(0, 0.24, 0.06, 0.02, 0.02, 0.02, 5);
    return { reach: 90 };
  },
  scooter(s, colour) {
    const body = plain(colour, 0.35, 0.1);
    s.paint(RUBBER);
    for (const z of [-0.62, 0.58]) {
      hoop(s, 0, 0.24, z, 0.19, 0.1, 12);
      s.paint(STEEL).box(0, 0.16, z, 0.06, 0.16, 0.16);
      s.paint(RUBBER);
    }
    s.paint(body);
    s.box(0, 0.24, -0.02, 0.3, 0.08, 0.62, true);
    s.bar(0, 0.28, -0.34, 0, 0.98, -0.5, 0.12, 0.38);
    s.bar(0, 0.42, -0.62, 0, 0.5, -0.5, 0.2, 0.16);
    s.tube(0, 0.3, 0.48, 0.2, 0.19, 0.4, 10);
    s.box(0, 0.34, 0.55, 0.36, 0.34, 0.5, true);
    s.box(0, 0.52, 0.78, 0.26, 0.14, 0.16, true);
    s.paint(plain(0x20150f, 1.1)).box(0, 0.68, 0.42, 0.29, 0.09, 0.66, true);
    s.paint(IRON).bar(0, 0.95, -0.5, 0, 1.04, -0.46, 0.05);
    s.bar(-0.3, 1.04, -0.42, 0.3, 1.04, -0.42, 0.035);
    s.paint(STEEL).tube(0, 0.92, -0.58, 0.08, 0.07, 0.1, 8);
    s.bar(-0.28, 1.05, -0.42, -0.32, 1.26, -0.46, 0.012);
    s.bar(0.28, 1.05, -0.42, 0.32, 1.26, -0.46, 0.012);
    s.box(0.32, 1.24, -0.46, 0.13, 0.08, 0.02);
    s.box(-0.32, 1.24, -0.46, 0.13, 0.08, 0.02);
    return { reach: 130 };
  },
  hoops(s) {
    s.paint(STEEL);
    for (const x of [-0.8, 0, 0.8]) {
      s.box(x, 0, -0.35, 0.045, 0.8, 0.045);
      s.box(x, 0, 0.35, 0.045, 0.8, 0.045);
      s.box(x, 0.78, 0, 0.045, 0.045, 0.74);
    }
    return { reach: 90 };
  },
  clutter(s) {
    // What is on a café table once somebody is sitting at it.
    s.paint(plain(0xf2efe8, 0.4));
    s.tube(-0.16, 0, 0.1, 0.026, 0.038, 0.075, 7);
    s.tube(0.17, 0, -0.08, 0.026, 0.038, 0.075, 7);
    s.tube(-0.16, 0, 0.1, 0.07, 0.075, 0.012, 9);
    s.tube(0.02, 0, 0.17, 0.1, 0.11, 0.015, 10);
    s.paint(plain(0x2b4a2e, 0.3)).tube(0.03, 0, -0.17, 0.036, 0.036, 0.17, 7);
    s.tube(0.03, 0.17, -0.17, 0.036, 0.013, 0.08, 7);
    s.paint(plain(0xb0793f, 1)).box(0.02, 0.015, 0.17, 0.1, 0.035, 0.07);
    return { reach: 45, shadow: false };
  },
  dog(s, colour) {
    const fur = plain(colour, 1.5);
    s.paint(fur);
    s.bar(0, 0.4, -0.24, 0, 0.42, 0.24, 0.17, 0.16);
    s.bar(0, 0.46, 0.2, 0, 0.62, 0.36, 0.11);
    s.box(0, 0.56, 0.42, 0.13, 0.13, 0.17, true);
    s.box(0, 0.57, 0.54, 0.07, 0.07, 0.12, true);
    for (const x of [-0.055, 0.055]) {
      s.box(x, 0, 0.18, 0.045, 0.36, 0.05);
      s.box(x, 0, -0.2, 0.05, 0.36, 0.06);
      s.box(x, 0.68, 0.4, 0.035, 0.07, 0.03);
    }
    s.bar(0, 0.46, -0.24, 0, 0.62, -0.42, 0.03);
    return { reach: 70 };
  },
  broom(s) {
    s.paint(WOOD).bar(0, 0.1, 0.38, 0.1, 1.35, 0.1, 0.025);
    s.paint(plain(0x9a7a3a, 1.6)).box(0, 0, 0.42, 0.34, 0.13, 0.08);
    return { reach: 60, shadow: false };
  },
  flag(s, colour) {
    s.paint(STEEL).bar(0, 0, 0, 0, 1.1, 1.5, 0.045);
    s.paint(plain(colour, 1.5));
    for (const dir of [1, -1]) {
      const p: [number, number, number][] = [[0, 1.05, 1.45], [0.05, 0.4, 0.55], [0.09, -0.75, 0.6], [-0.04, -0.15, 1.4]];
      s.sheet(...(dir > 0 ? p : [...p].reverse()));
    }
    return { reach: 220 };
  },

  tram(s, colour) {
    // One half of one, nine metres of it, running along z. Two make a tram.
    const cream = plain(0xe6dfcb, 0.45, 0.1);
    s.paint(plain(colour, 0.4, 0.1)).box(0, 0.42, 0, 2.36, 0.95, 9.1, true);
    s.paint(cream).box(0, 2.42, 0, 2.36, 0.42, 9.1, true);
    s.paint(plain(0x4a4f52, 0.8, 0.3)).box(0, 2.84, 0, 1.9, 0.16, 8.4);
    s.paint(plain(0xffe2b0, 1, 0, 0.2)).box(0, 1.4, 0, 2.2, 1.02, 8.9, true);
    s.paint(plain(0x14181b, 0.16));
    for (const x of [-1.14, 1.14]) for (let i = 0; i < 6; i++) s.box(x, 1.37, -3.68 + i * 1.47, 0.07, 1.05, 0.14);
    s.box(0, 1.37, -4.52, 2.2, 1.05, 0.06);
    s.box(0, 1.37, 4.52, 2.2, 1.05, 0.06);
    s.paint(plain(colour, 0.4, 0.1));
    for (const x of [-1.17, 1.17]) for (const z of [-2.2, 2.2]) s.box(x, 0.4, z, 0.06, 2.05, 0.09);
    s.paint(BLACK).box(0, 0.1, 0, 2, 0.34, 7.6);
    s.paint(COOL).box(0, 0.8, -4.57, 0.34, 0.2, 0.05, true);
    s.paint(plain(0xff2a18, 1, 0, 0.35));
    for (const x of [-0.9, 0.9]) s.box(x, 0.8, 4.57, 0.16, 0.12, 0.05, true);
    s.paint(IRON).bar(0, 3, 0.9, 0, 4.3, -0.1, 0.05);
    s.bar(0, 4.3, -0.1, 0, 5, 0.8, 0.05);
    s.bar(-0.8, 5, 0.8, 0.8, 5, 0.8, 0.05);
    return { reach: 330 };
  },

  // ------------------------------------------------------ on the buildings
  balcony(s) {
    // Wrought iron on a stone slab; one metre wide, to be stretched.
    s.paint(STONE).box(0, -0.14, 0.42, 1, 0.14, 0.84, true);
    s.paint(IRON);
    s.box(0, 0.98, 0.8, 1, 0.045, 0.045, true);
    s.box(0, 0.1, 0.8, 1, 0.03, 0.03, true);
    for (let i = 0; i < 8; i++) s.box(-0.4375 + i * 0.125, 0.1, 0.8, 0.018, 0.9, 0.018);
    for (const x of [-0.49, 0.49]) {
      s.box(x, 0.98, 0.4, 0.02, 0.045, 0.8, true);
      for (let i = 0; i < 5; i++) s.box(x, 0.02, 0.1 + i * 0.15, 0.012, 0.97, 0.016);
    }
    return { reach: 260 };
  },
  juliet(s) {
    s.paint(IRON);
    s.box(0, 0.92, 0.14, 1, 0.045, 0.04, true);
    s.box(0, 0.04, 0.14, 1, 0.03, 0.03, true);
    for (let i = 0; i < 9; i++) s.box(-0.48 + i * 0.12, 0.04, 0.14, 0.018, 0.9, 0.016);
    for (const x of [-0.49, 0.49]) s.box(x, 0.92, 0.07, 0.02, 0.04, 0.14);
    return { reach: 200, shadow: false };
  },
  deck(s) {
    // A modern balcony: a slab, and a rail with glass under it.
    s.paint(paint('concrete', 0xcfccc4)).box(0, -0.2, 0.75, 1, 0.2, 1.5, true);
    s.paint(GREY).box(0, 1, 1.45, 1, 0.05, 0.05, true);
    s.box(-0.49, 0, 1.45, 0.02, 1, 0.04);
    s.box(0.49, 0, 1.45, 0.02, 1, 0.04);
    return { reach: 340 };
  },
  deckglass(s) {
    s.paint(WHITE).box(0, 0.06, 1.45, 0.97, 0.92, 0.015);
    return { glass: true, reach: 240, shadow: false };
  },
  aircon(s) {
    s.paint(plain(0xc9c8c1, 1)).box(0, 0, 0.2, 0.8, 0.55, 0.32, true);
    s.paint(BLACK).tube(0, 0.27, 0.36, 0.001, 0.001, 0.001, 3, false);
    s.sheet([-0.32, 0.06, 0.365], [0.16, 0.06, 0.365], [0.16, 0.5, 0.365], [-0.32, 0.5, 0.365]);
    s.paint(IRON).box(-0.3, -0.06, 0.18, 0.04, 0.06, 0.36);
    s.box(0.3, -0.06, 0.18, 0.04, 0.06, 0.36);
    return { reach: 130, shadow: false };
  },
  escape(s) {
    // One floor of a fire escape: a landing 4.6m long and the stair up from it.
    s.paint(plain(0x2a2320, 1.1, 0.4));
    s.box(0, 0, 0.6, 4.6, 0.05, 1.15, true);
    for (const z of [0.05, 1.16]) {
      if (z < 0.5) continue;
      s.box(0, 1, z, 4.6, 0.04, 0.04, true);
      s.box(0, 0.5, z, 4.6, 0.025, 0.025, true);
      for (let i = 0; i <= 12; i++) s.box(-2.28 + i * 0.38, 0.05, z, 0.022, 0.96, 0.022);
    }
    for (const x of [-2.28, 2.28]) {
      s.box(x, 1, 0.6, 0.04, 0.04, 1.1, true);
      for (let i = 0; i < 4; i++) s.box(x, 0.05, 0.15 + i * 0.3, 0.02, 0.96, 0.02);
      s.bar(x, 0, 1.1, x, -0.9, 0.05, 0.05);
    }
    // To stretch with the height of the floor, so it is one metre per metre here.
    for (const x of [0.35, 0.95]) s.bar(-1.6, 0.05, x, 1.5, 3.6, x, 0.05, 0.14);
    for (let i = 1; i < 14; i++) s.box(-1.6 + (3.1 * i) / 14, 0.05 + (3.55 * i) / 14, 0.65, 0.2, 0.025, 0.58, true);
    return { reach: 280 };
  },
  dish(s) {
    s.paint(plain(0xb7b5ae)).tube(0, 0.5, 0.1, 0.1, 0.4, 0.14, 10, false);
    s.tube(0, 0.5, 0.1, 0.04, 0.1, 0.02, 8);
    s.paint(GREY).tube(0, 0, 0, 0.03, 0.03, 0.6, 5);
    return { reach: 150, shadow: false };
  },
  aerial(s) {
    s.paint(STEEL).tube(0, 0, 0, 0.03, 0.02, 3.2, 5);
    for (let i = 0; i < 5; i++) s.bar(-0.4 + i * 0.03, 3.1 - i * 0.14, 0, 0.4 - i * 0.03, 3.1 - i * 0.14, 0, 0.015);
    return { reach: 240, shadow: false };
  },
  mast(s) {
    s.paint(plain(0xc33a2a, 1)).tube(0, 0, 0, 0.35, 0.12, 12, 6);
    s.paint(WHITE).tube(0, 4, 0, 0.29, 0.22, 3, 6, false);
    s.paint(plain(0xff2010, 1, 0, 1)).tube(0, 12, 0, 0.16, 0.16, 0.35, 6);
    return { reach: 1400 };
  },
  tank(s) {
    // A wooden water tank on legs.
    s.paint(IRON);
    for (const x of [-1.2, 1.2]) for (const z of [-1.2, 1.2]) s.bar(x * 1.1, 0, z * 1.1, x, 2.6, z, 0.12);
    s.bar(-1.3, 0.4, 1.3, 1.25, 2.4, 1.2, 0.05);
    s.bar(1.3, 0.4, -1.3, -1.25, 2.4, -1.2, 0.05);
    s.bar(1.3, 0.4, 1.3, 1.25, 2.4, -1.2, 0.05);
    s.box(0, 2.6, 0, 3, 0.14, 3, true);
    s.paint(paint('planks', 0x6e5642)).tube(0, 2.74, 0, 1.6, 1.52, 3.1, 16, false);
    s.paint(IRON);
    for (const y of [3.1, 3.9, 4.8, 5.5]) s.tube(0, y, 0, 1.62, 1.61, 0.06, 16, false);
    s.paint(paint('slate', 0x4a4a48)).tube(0, 5.84, 0, 1.75, 0.05, 1.15, 16, false);
    return { reach: 700 };
  },
  chiller(s) {
    s.paint(plain(0x9da3a6, 1, 0.3)).box(0, 0.25, 0, 3.2, 1.7, 2, true);
    s.paint(BLACK);
    for (const x of [-0.8, 0.8]) s.tube(x, 1.95, 0, 0.62, 0.62, 0.02, 12);
    s.box(0, 0.5, 1.01, 2.9, 1.1, 0.02);
    s.paint(STEEL).box(0, 0, 0, 3, 0.25, 0.2);
    for (const x of [-0.8, 0.8]) s.tube(x, 1.95, 0, 0.68, 0.68, 0.16, 12, false);
    return { reach: 420 };
  },
  vent(s) {
    s.paint(STEEL).tube(0, 0, 0, 0.17, 0.17, 0.9, 8, false);
    s.tube(0, 0.85, 0, 0.3, 0.1, 0.24, 8);
    return { reach: 260 };
  },
  hut(s) {
    // The top of a stairwell or a lift.
    s.paint(paint('plaster', 0xb9b2a6)).box(0, 0, 0, 3.4, 2.7, 3);
    s.paint(paint('metal', 0x4b4b49)).box(0, 2.7, 0, 3.7, 0.16, 3.3, true);
    s.paint(plain(0x5b3a2c)).box(0.6, 0, 1.51, 0.95, 2.05, 0.04);
    return { reach: 500 };
  },
  chimney(s) {
    s.paint(paint('brick', 0x8a5540)).box(0, 0, 0, 1.5, 2.2, 0.6);
    s.paint(STONE).box(0, 2.2, 0, 1.66, 0.12, 0.74, true);
    s.paint(plain(0xb1623a, 1.3));
    for (const x of [-0.5, 0, 0.5]) s.tube(x, 2.32, 0, 0.13, 0.1, 0.5, 8);
    return { reach: 420 };
  },
  skip(s, colour) {
    s.paint(plain(colour, 1.1, 0.2)).box(0, 0.18, 0, 1.9, 1.1, 1.1);
    s.paint(plain(0x20262a, 1.2)).box(0, 1.28, 0, 1.96, 0.08, 1.16, true);
    s.paint(RUBBER);
    for (const x of [-0.75, 0.75]) s.box(x, 0, 0.4, 0.1, 0.18, 0.18);
    return { reach: 160 };
  },

  // ---------------------------------------------------- docks and factories
  container(s, colour) {
    s.paint(paint('sheet', colour, { rough: 1.1 }));
    s.box(0, 0.12, 0, 6.06, 2.44, 2.44);
    const edge = plain(colour, 1);
    s.paint({ ...edge, tint: [edge.tint[0] * 0.7, edge.tint[1] * 0.7, edge.tint[2] * 0.7] });
    for (const x of [-2.98, 2.98]) for (const z of [-1.17, 1.17]) s.box(x, 0, z, 0.16, 2.6, 0.16);
    for (const z of [-1.17, 1.17]) {
      s.box(0, 2.48, z, 6.06, 0.13, 0.14, true);
      s.box(0, 0, z, 6.06, 0.16, 0.14);
    }
    s.paint(STEEL);
    for (const z of [-0.75, -0.28, 0.28, 0.75]) s.box(3.05, 0.2, z, 0.04, 2.25, 0.04);
    return { reach: 700 };
  },
  pallets(s) {
    s.paint(WOOD);
    for (let k = 0; k < 6; k++) {
      s.box(0, k * 0.15 + 0.1, 0, 1.2, 0.03, 1, true);
      for (const x of [-0.5, 0, 0.5]) s.box(x, k * 0.15, 0, 0.1, 0.1, 1);
    }
    return { reach: 130 };
  },
  silo(s) {
    s.paint(paint('sheet', 0xb9bdbf, { rough: 0.8, metal: 0.3 })).tube(0, 0, 0, 3, 3, 12, 20, false);
    s.paint(plain(0xa9adb0, 1, 0.4)).tube(0, 12, 0, 3.05, 0.4, 1.8, 20);
    s.paint(STEEL);
    s.box(3.1, 0, 0, 0.05, 12.6, 0.5);
    for (const y of [3, 6, 9]) s.tube(0, y, 0, 3.05, 3.05, 0.1, 20, false);
    return { reach: 900 };
  },
  fence(s) {
    // Three metres of close mesh, along x.
    s.paint(STEEL);
    s.box(-1.5, 0, 0, 0.06, 2.2, 0.06);
    s.box(0, 2.12, 0, 3, 0.045, 0.045);
    s.box(0, 0.08, 0, 3, 0.03, 0.03);
    s.paint(GREY);
    for (let i = 1; i < 20; i++) s.box(-1.5 + i * 0.15, 0.1, 0, 0.009, 2.02, 0.009);
    for (let i = 1; i < 6; i++) s.box(0, i * 0.36, 0, 3, 0.009, 0.009);
    s.bar(-1.5, 2.16, 0, -1.5, 2.5, 0.25, 0.04);
    for (const k of [0.4, 1]) s.box(0, 2.16 + 0.34 * k, 0.25 * k, 3, 0.012, 0.012);
    return { reach: 150, shadow: false };
  },

  // -------------------------------------------------------- in the country
  picket(s, colour) {
    s.paint(plain(colour, 1.4));
    s.box(0, 0.25, -0.03, 2, 0.07, 0.03);
    s.box(0, 0.75, -0.03, 2, 0.07, 0.03);
    for (let i = 0; i < 13; i++) s.box(-0.93 + i * 0.155, 0, 0, 0.085, 0.95 + (i % 2) * 0.04, 0.022);
    return { reach: 130 };
  },
  drywall(s) {
    // Three metres of dry stone, with the odd one standing on edge along the top.
    s.paint(paint('rubble', 0x98907f)).box(0, -0.4, 0, 3.02, 1.18, 0.5);
    s.box(0, 0.78, 0, 3.02, 0.1, 0.56, true);
    for (let i = 0; i < 9; i++) s.box(-1.35 + i * 0.335, 0.86, 0.02 * (i % 3), 0.2, 0.15 + (i % 4) * 0.03, 0.42);
    return { reach: 330 };
  },
  whitewall(s) {
    s.paint(paint('plaster', 0xeae4d6)).box(0, -0.4, 0, 3.02, 1.2, 0.34);
    s.paint(paint('clay', 0xa8694c)).box(0, 0.8, 0, 3.02, 0.08, 0.46, true);
    return { reach: 330 };
  },
  cane(s) {
    // Bamboo, tied.
    s.paint(paint('planks', 0x9a8450));
    for (let i = 0; i < 17; i++) s.tube(-0.94 + i * 0.1175, 0, 0, 0.036, 0.034, 0.98 + (i % 3) * 0.04, 5);
    s.paint(paint('planks', 0x6e5a34));
    for (const y of [0.3, 0.78]) s.box(0, y, 0.045, 2, 0.05, 0.03, true);
    s.box(-1, -0.2, 0, 0.1, 1.35, 0.1);
    return { reach: 190 };
  },
  postrail(s) {
    s.paint(DARKWOOD);
    s.box(-1.5, 0, 0, 0.13, 1.25, 0.13);
    for (const y of [0.4, 0.75, 1.08]) s.box(0, y, 0.03, 3, 0.11, 0.04, true);
    return { reach: 170 };
  },
  woodpile(s) {
    s.paint(DARKWOOD);
    for (const x of [-1.05, 1.05]) s.box(x, 0, 0, 0.09, 1.5, 0.5);
    s.box(0, 1.45, 0.05, 2.5, 0.05, 0.85, true);
    for (let r = 0; r < 7; r++) for (let i = 0; i < 12; i++) {
      s.paint(paint('planks', (r * 5 + i * 3) % 7 < 3 ? 0xb48a58 : 0x9a7144));
      const x = -0.94 + i * 0.17 + (r % 2) * 0.05;
      s.box(x, 0.02 + r * 0.19, 0, 0.15, 0.17, 0.46);
    }
    return { reach: 140 };
  },
  bale(s) {
    s.paint(paint('thatch', 0xb99a4e)).tube(0, 0, 0, 0.62, 0.62, 1.2, 14);
    return { reach: 240 };
  },
  trough(s) {
    s.paint(paint('rubble', 0x8f8a80)).box(0, 0, 0, 1.8, 0.6, 0.7);
    s.paint(plain(0x1b2a30, 0.1)).box(0, 0.6, 0, 1.55, 0.01, 0.46);
    return { reach: 120 };
  },
  well(s) {
    s.paint(paint('rubble', 0x9a948a)).tube(0, 0, 0, 0.95, 0.9, 0.85, 14, false);
    s.tube(0, 0.85, 0, 1, 1, 0.1, 14);
    s.paint(BLACK).tube(0, 0.955, 0, 0.7, 0.7, 0.005, 14);
    s.paint(DARKWOOD);
    for (const x of [-0.85, 0.85]) s.box(x, 0.9, 0, 0.13, 1.6, 0.13);
    s.bar(-0.85, 1.9, 0, 0.85, 1.9, 0, 0.12);
    s.paint(paint('slate', 0x5d5a54));
    s.sheet([-1.2, 2.35, 0.9], [1.2, 2.35, 0.9], [1.2, 3.05, 0], [-1.2, 3.05, 0]);
    s.sheet([1.2, 2.35, -0.9], [-1.2, 2.35, -0.9], [-1.2, 3.05, 0], [1.2, 3.05, 0]);
    s.paint(DARKWOOD);
    s.sheet([1.2, 2.33, 0.9], [-1.2, 2.33, 0.9], [-1.2, 3.03, 0], [1.2, 3.03, 0]);
    s.sheet([-1.2, 2.33, -0.9], [1.2, 2.33, -0.9], [1.2, 3.03, 0], [-1.2, 3.03, 0]);
    return { reach: 220 };
  },
  washing(s, colour) {
    // Six metres of line with the week's washing on it, along x.
    s.paint(WOOD);
    for (const x of [-3, 3]) {
      s.box(x, 0, 0, 0.09, 2.1, 0.09);
      s.box(x, 2.05, 0, 0.07, 0.07, 1);
    }
    s.paint(BLACK);
    for (const z of [-0.4, 0.4]) s.bar(-3, 2.1, z, 3, 2.04, z, 0.012);
    const cloths = [0xf0eee6, colour, 0xd8d3c2, 0x6f8ea8, 0xf4f1ea, 0xb0513f, 0xe6dcc0];
    cloths.forEach((c, i) => {
      s.paint(plain(c, 1.6));
      const z = i % 2 ? 0.4 : -0.4;
      const x = -2.5 + i * 0.78;
      const w = i % 3 === 0 ? 1.1 : 0.55;
      const h = i % 3 === 0 ? 1.35 : 0.75;
      const p: [number, number, number][] = [[x, 2.03 - h, z + 0.12], [x + w, 2.05 - h, z + 0.05], [x + w, 2.05, z], [x, 2.05, z]];
      s.sheet(...p);
      s.sheet(...p.reverse());
    });
    return { reach: 150 };
  },
  mailbox(s, colour) {
    s.paint(WOOD).box(0, 0, 0, 0.09, 1.05, 0.09);
    s.paint(plain(colour, 0.6, 0.2)).box(0, 1.05, 0, 0.2, 0.22, 0.42, true);
    return { reach: 90, shadow: false };
  },
  beehive(s, colour) {
    s.paint(plain(colour, 1.4));
    for (let i = 0; i < 3; i++) s.box(0, 0.25 + i * 0.24, 0, 0.5 - i * 0.02, 0.23, 0.5 - i * 0.02);
    s.paint(STEEL).box(0, 0.97, 0, 0.56, 0.08, 0.56, true);
    s.paint(WOOD).box(0, 0, 0, 0.4, 0.25, 0.4);
    return { reach: 90 };
  },
  pole(s) {
    // A telegraph pole.
    s.paint(paint('planks', 0x5a4636)).tube(0, 0, 0, 0.16, 0.11, 7.6, 8);
    s.box(0, 6.9, 0.08, 1.8, 0.11, 0.09, true);
    s.paint(WHITE);
    for (const x of [-0.8, -0.4, 0.4, 0.8]) s.tube(x, 7.01, 0.08, 0.035, 0.03, 0.13, 6);
    return { reach: 420 };
  },
};

/** Scans that are used as they came, and how far off they are worth drawing. */
const SCANS: Record<string, number> = {
  cafechair: 110, cafetable: 110, plasticchair: 110, picnic: 150, can: 110, trashbag: 110, hydrant: 130,
  cabinet: 130, cabinet2: 130, manhole: 60, planter: 130, chalkboard: 100, crate: 80, drum: 140, cask: 130,
  barrier: 220, basket: 70, box_: 80, roundtable: 110, potplant: 90, potplant2: 90,
};

function make(name: string, props: Map<string, Shape>): ReturnType<TownKit['shape']> {
  const [what, hex] = name.split(':') as [string, string?];
  const scan = SCANS[what] && props.get(what === 'box_' ? 'box' : what);
  if (scan) {
    const geometry = scan.geometry();
    return { geometry, coarse: coarser(geometry, Math.max(90, scan.indices / 3 / 7), 0.12), glass: false, reach: SCANS[what]!, shadow: true };
  }
  const how = THINGS[what] ?? PLAINER[what];
  if (!how) return null;
  const s = new Shape();
  const { glass = false, reach = 180, shadow = true } = how(s, hex ? parseInt(hex, 16) : 0xb0b0b0, props) ?? {};
  return { geometry: s.geometry(), coarse: null, glass, reach, shadow };
}

/** What stands in for the furniture that cannot be done without, if no scan came. */
const PLAINER: Record<string, Making> = {
  cafechair(s) {
    s.paint(WOOD).box(0, 0.44, 0, 0.42, 0.03, 0.42, true);
    s.box(0, 0.5, -0.2, 0.42, 0.4, 0.03, true);
    s.paint(IRON);
    for (const x of [-0.18, 0.18]) for (const z of [-0.18, 0.18]) s.box(x, 0, z, 0.025, 0.44, 0.025);
    return { reach: 110 };
  },
  cafetable(s) {
    s.paint(WOOD).box(0, 0.7, 0, 0.7, 0.035, 0.7, true);
    s.paint(IRON).tube(0, 0, 0, 0.04, 0.04, 0.7, 6);
    return { reach: 110 };
  },
};
