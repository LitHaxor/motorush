// The land beside the road. Only ever looked at - nothing in the race reads it -
// but everything standing on it has to be standing on the ground you can see.

import { describe, it, expect } from 'vitest';
import {
  addRockUvs, groundNormal, makeGroundHeight, makeTerrainElevation, ribbonGeometry, ROCK_TILE,
  terrainBands,
} from '../../src/render/roadmesh';
import { isRocky } from '../../src/render/groundpatches';
import { Track } from '../../src/sim/track';
import type { BiomeKind, BiomeSegment } from '../../src/sim/biomes';

const LENGTH = 6000;
const all = (kind: BiomeKind): BiomeSegment[] => [{ from: 0, to: LENGTH, kind, side: 0 }];

describe('terrain', () => {
  it('is the same land for the same seed, and different land otherwise', () => {
    const read = (seed: number) => {
      const height = makeTerrainElevation([], seed);
      return Array.from({ length: 100 }, (_, i) => height(i * 31, 80));
    };
    expect(read(4)).toEqual(read(4));
    expect(read(4)).not.toEqual(read(5));
  });

  it('does not repeat itself along the road', () => {
    let total = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const height = makeTerrainElevation([], seed);
      const land = Array.from({ length: 700 }, (_, i) => height(i * 8, 80));
      const energy = land.reduce((a, h) => a + h * h, 0) / land.length;
      let closest = 0;
      for (let lag = 60; lag < 400; lag += 2) {
        let match = 0;
        for (let i = 0; i + lag < land.length; i++) match += land[i] * land[i + lag];
        closest = Math.max(closest, match / (land.length - lag) / energy);
      }
      total += closest;
    }
    expect(total / 10).toBeLessThan(0.6);
  });

  it('leaves the verge level with the road', () => {
    for (const kind of ['country', 'hills', 'mountain'] as const) {
      const height = makeTerrainElevation(all(kind), 9);
      for (let s = 0; s < LENGTH; s += 17) {
        for (const lateral of [-15, 15]) {
          expect(Math.abs(height(s, lateral)), `${kind} at ${s} m`).toBeLessThan(0.1);
        }
      }
    }
  });

  it('keeps a mountain pass walled in on both sides', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const height = makeTerrainElevation(all('mountain'), seed);
      for (let s = 200; s < LENGTH - 200; s += 23) {
        for (const lateral of [-120, 120]) {
          expect(height(s, lateral), `seed ${seed} at ${s} m`).toBeGreaterThan(5);
        }
      }
    }
  });

  it('stands scenery on the ground that is drawn, not on the ideal curve', () => {
    // The mesh runs straight between its bands. Trees used to be put at the
    // exact height instead, which in the hills left them up to eight metres off
    // the ground or in it.
    const biomes = all('hills');
    const track = new Track({ seed: 12, length: LENGTH, biomes });
    const ground = makeGroundHeight(track, biomes);
    for (const sign of [-1, 1]) {
      const bands = terrainBands(track, sign);
      const step = 60;
      const from = 600;
      const mesh = ribbonGeometry(
        track, bands, 40, makeTerrainElevation(biomes, track.seed), step, from, from + step * 20,
      ).getAttribute('position');
      for (let row = 0; row < 20; row++) {
        const s = from + row * step;
        for (let c = 0; c + 1 < bands.length; c++) {
          const at = (i: number) => (bands[i].lateral as (s: number) => number)(s);
          const lateral = (at(c) + at(c + 1)) / 2;
          const i = row * bands.length + c;
          const drawn = (mesh.getY(i) + mesh.getY(i + 1)) / 2;
          expect(track.toWorld(s, lateral).y + ground(s, lateral)).toBeCloseTo(drawn, 3);
        }
      }
    }
  });

  it('lays rock at its real size up a slope, however steep', () => {
    // Measured across the map instead of up the hill, a photograph on a sixty
    // degree wall is dragged out to twice its height.
    const biomes = all('mountain');
    const track = new Track({ seed: 12, length: LENGTH, biomes });
    for (const sign of [-1, 1]) {
      const bands = terrainBands(track, sign);
      if (sign < 0) bands.reverse();
      const cols = bands.length;
      const mesh = ribbonGeometry(
        track, bands, 40, makeTerrainElevation(biomes, track.seed), 3, 600, 1200,
      );
      addRockUvs(mesh, cols, sign < 0 ? 'last' : 'first');
      const at = mesh.getAttribute('position');
      const uv = mesh.getAttribute('rockUv');
      for (let row = 0; row < 200; row += 7) {
        const inner = row * cols + (sign < 0 ? cols - 1 : 0);
        expect(uv.getY(inner)).toBe(0);
        for (let i = row * cols; i < row * cols + cols - 1; i++) {
          const ground = Math.hypot(
            at.getX(i + 1) - at.getX(i), at.getY(i + 1) - at.getY(i), at.getZ(i + 1) - at.getZ(i),
          );
          expect(Math.abs(uv.getY(i + 1) - uv.getY(i)) * ROCK_TILE).toBeCloseTo(ground, 2);
        }
      }
    }
  });

  it('shows rock in the mountains, and next to none in open country', () => {
    const rocky = (kind: BiomeKind) => {
      let bare = 0;
      let looked = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const biomes = all(kind);
        const track = new Track({ seed, length: LENGTH, biomes });
        const ground = makeGroundHeight(track, biomes);
        for (let s = 300; s < LENGTH - 300; s += 70) {
          for (const lateral of [-60, -42, -30, 30, 42, 60]) {
            looked++;
            if (isRocky(groundNormal(track, ground, s, lateral).y)) bare++;
          }
          expect(isRocky(groundNormal(track, ground, s, 15).y), 'the verge').toBe(false);
        }
      }
      return bare / looked;
    };
    expect(rocky('mountain')).toBeGreaterThan(0.25);
    expect(rocky('country')).toBeLessThan(0.02);
  });

  it('knows which way a slope faces, so a boulder can sit flat on it', () => {
    // Left upright, a flat-bottomed rock on a mountainside hangs in mid-air on
    // its downhill side.
    const biomes = all('mountain');
    const track = new Track({ seed: 12, length: LENGTH, biomes });
    const ground = makeGroundHeight(track, biomes);
    let steepest = 1;
    for (let s = 500; s < 3000; s += 90) {
      for (const lateral of [-42, 42]) {
        const up = groundNormal(track, ground, s, lateral);
        expect(up.length()).toBeCloseTo(1, 6);
        steepest = Math.min(steepest, up.y);
        // Walking along the ground in any direction is walking across it.
        const here = track.toWorld(s, lateral);
        for (const [ds, dl] of [[1, 0], [0, 1], [-1, 1]]) {
          const there = track.toWorld(s + ds, lateral + dl);
          const climb = there.y + ground(s + ds, lateral + dl) - here.y - ground(s, lateral);
          const across = up.x * (there.x - here.x) + up.y * climb + up.z * (there.z - here.z);
          expect(Math.abs(across)).toBeLessThan(0.08);
        }
      }
    }
    // And there were real slopes in there to be right about.
    expect(steepest).toBeLessThan(0.85);
  });
});
