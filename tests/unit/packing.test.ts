// Packing pictures happens on a graphics card, and there is none here. What can be
// held to account is what is made of the card's answer, and that every loader in
// the game goes the one way that is careful.

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { fits, GOOD_ENOUGH, howFarOff, NONSENSE, reading, sizes } from '../../src/render/packing';
import { SPOT_LEVELS, SPOTS, SPOTS_BELOW } from '../../src/render/packshaders';

/** What the card writes down: four differences for each spot it looked at. */
const notes = (off: (spot: number) => [number, number, number, number]): Uint8Array =>
  Uint8Array.from({ length: SPOTS * SPOTS * 4 }, (_, i) => off(i >> 2)[i % 4]!);
const below = (spot: number): boolean => spot % SPOTS_BELOW === SPOTS_BELOW - 1;

describe('sizing up a picture', () => {
  it('goes all the way down to one pixel', () => {
    const all = sizes(2560, 1920);
    expect(all).toHaveLength(12);
    expect(all.slice(-3)).toEqual([{ width: 5, height: 3 }, { width: 2, height: 1 }, { width: 1, height: 1 }]);
  });

  it('takes whole blocks only, and leaves the skies alone for want of them', () => {
    expect(fits(3072, 2304)).toBe(true);
    expect(fits(4096, 1138)).toBe(false);
    expect(fits(64, 64)).toBe(false);
  });
});

describe('judging a copy', () => {
  it('passes a good one', () => {
    expect(howFarOff(notes(() => [0, 0, 0, 0]))).toBe(0);
    expect(howFarOff(notes((n) => [n % 5, n % 4, n % 5, 0]), { levels: 12 })).toBeLessThan(GOOD_ENOUGH);
  });

  it('knows some other picture when it sees one', () => {
    expect(howFarOff(notes((n) => [(n * 77) % 256, (n * 31) % 256, 12, 0]), { levels: 12 })).toBeGreaterThan(NONSENSE);
  });

  it('counts colour as a whole, but takes numbers by the worst of them', () => {
    const blue = notes(() => [1, 1, 8, 0]);
    expect(howFarOff(blue)).toBe(8);
    expect(howFarOff(blue, { weigh: [0.9, 1.3, 0.8, 1] })).toBeLessThan(5);
    // How much of it is there is not a colour, and is not averaged away.
    expect(howFarOff(notes(() => [0, 0, 0, 9]), { weigh: [0.9, 1.3, 0.8, 1] })).toBe(9);
  });

  it('is not fooled by nineteen good layers and a bad one', () => {
    const one = notes((n) => (Math.floor(n / SPOTS_BELOW) % 20 === 7 ? [12, 12, 12, 0] : [1, 1, 1, 0]));
    expect(howFarOff(one)).toBeLessThan(GOOD_ENOUGH);
    expect(howFarOff(one, { layers: 20 })).toBeCloseTo(12, 5);
  });

  it('lets the smallest sizes be rough, but not missing', () => {
    const levels = SPOT_LEVELS + 6;
    expect(howFarOff(notes((n) => (below(n) ? [14, 14, 14, 0] : [1, 1, 1, 0])), { levels })).toBe(1);
    expect(howFarOff(notes((n) => (below(n) ? [120, 120, 120, 0] : [1, 1, 1, 0])), { levels })).toBeGreaterThan(NONSENSE);
  });
});

describe('a normal map with only two numbers in it', () => {
  it('is read properly by the shaders three really ships', () => {
    const chunk = reading(THREE.ShaderChunk.normal_fragment_maps);
    expect(chunk.match(/directionAt\(/g)).toHaveLength(2);
    expect(chunk).not.toContain('.xyz * 2.0 - 1.0');
    expect(reading(chunk)).toBe(chunk);
  });
});

describe('every loader there is', () => {
  const files = (readdirSync('src/render', { recursive: true }) as string[]).filter((f) => f.endsWith('.ts'));
  const text = (f: string): string => readFileSync(`src/render/${f}`, 'utf8');

  it('fetches through download.ts, which knows when to give up', () => {
    // packing.ts opens pictures out of a model already here, which cannot hang.
    const own = files.filter((f) => !['download.ts', 'packing.ts'].includes(f));
    for (const f of own) expect(text(f), f).not.toMatch(/\bfetch\(|TextureLoader|ImageLoader|FileLoader|\.loadAsync\(/);
  });

  it('reads normal maps through directionAt', () => {
    for (const f of files.filter((f) => f !== 'packing.ts')) expect(text(f), f).not.toMatch(/ormalMap,[^;]*\.xyz \* 2\.0 - 1\.0/);
  });
});
