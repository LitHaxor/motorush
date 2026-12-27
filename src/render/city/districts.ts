// Which sort of town each town is.
//
// Settled from the seed and where the town falls along the road, and by nothing
// else, so that it needs no word from the simulation and everybody in a race
// still rides through the same one.

import { makeRng } from '../../sim/mathx';
import type { BiomeSegment } from '../../sim/biomes';

export const DISTRICTS = ['downtown', 'brick', 'terrace', 'neon', 'port', 'modern'] as const;
export type District = (typeof DISTRICTS)[number];

export const VILLAGES = ['alpine', 'stone', 'coastal', 'farm', 'paddy'] as const;
export type Village = (typeof VILLAGES)[number];

const TOWN_SALT = 0x2c17;

export interface Quarter<K> { from: number; to: number; kind: K }

/** A city long enough to change character as you ride through it does. */
const LONG = 720;

/** Every stretch of city on the course, and what each is like. */
export function cityQuarters(biomes: readonly BiomeSegment[], seed: number): Quarter<District>[] {
  const rng = makeRng((seed ^ TOWN_SALT) >>> 0);
  const out: Quarter<District>[] = [];
  let last: District | null = null;
  for (const b of biomes) {
    if (b.kind !== 'city') continue;
    const parts = b.to - b.from > LONG ? 2 : 1;
    const cut = b.from + (b.to - b.from) * rng.range(0.42, 0.58);
    for (let i = 0; i < parts; i++) {
      // Never the same twice running: the point of a second city is that it is
      // another one.
      const kind: District = rng.pick(DISTRICTS.filter((d) => d !== last));
      last = kind;
      out.push({ from: i === 0 ? b.from : cut, to: i === parts - 1 ? b.to : cut, kind });
    }
  }
  return out;
}

export function villageQuarters(biomes: readonly BiomeSegment[], seed: number): Quarter<Village>[] {
  const rng = makeRng((seed ^ TOWN_SALT ^ 0x7e11) >>> 0);
  const out: Quarter<Village>[] = [];
  let last: Village | null = null;
  biomes.forEach((b, i) => {
    if (b.kind !== 'village') return;
    // What the country round it is like has a say in it.
    const beside = [biomes[i - 1], biomes[i + 1]]
      .filter((n): n is BiomeSegment => Boolean(n) && Math.min(Math.abs(n!.from - b.to), Math.abs(b.from - n!.to)) < 900)
      .map((n) => n.kind);
    const pool: Village[] = [...VILLAGES];
    if (beside.includes('paddy')) pool.push('paddy', 'paddy', 'paddy');
    if (beside.includes('coast')) pool.push('coastal', 'coastal', 'coastal');
    if (beside.includes('mountain')) pool.push('alpine', 'alpine', 'alpine');
    if (beside.includes('hills')) pool.push('stone', 'stone', 'farm');
    const kind: Village = rng.pick(pool.filter((v) => v !== last));
    last = kind;
    out.push({ from: b.from, to: b.to, kind });
  });
  return out;
}

/** Who you meet there, as indices into the people that were baked. */
export interface Company { everyone: readonly number[]; workers: readonly number[] }

export const COMPANY: Record<District | Village, Company> = {
  downtown: { everyone: [2, 4, 9, 12, 13, 16, 17, 20, 21, 24, 28, 29, 30, 23], workers: [14, 30] },
  brick: { everyone: [0, 1, 5, 7, 8, 10, 15, 18, 20, 22, 23, 26, 27, 3], workers: [14, 31] },
  terrace: { everyone: [0, 2, 4, 6, 8, 9, 10, 16, 17, 19, 20, 21, 24, 29], workers: [14, 30] },
  neon: { everyone: [1, 5, 7, 10, 11, 13, 15, 18, 22, 23, 26, 27, 28, 2], workers: [14, 29] },
  port: { everyone: [5, 7, 18, 20, 22, 23, 27, 31, 33, 19], workers: [31, 33] },
  modern: { everyone: [0, 2, 3, 5, 8, 10, 12, 15, 16, 19, 21, 23, 25, 26], workers: [14, 31] },
  alpine: { everyone: [0, 4, 8, 16, 17, 19, 32, 33], workers: [32, 14] },
  stone: { everyone: [6, 8, 9, 17, 19, 24, 32, 33], workers: [32] },
  coastal: { everyone: [1, 5, 10, 11, 15, 21, 24, 26], workers: [14, 33] },
  farm: { everyone: [0, 5, 19, 24, 32, 33], workers: [32, 33] },
  paddy: { everyone: [3, 6, 8, 16, 21, 24, 25, 32], workers: [32, 33] },
};
