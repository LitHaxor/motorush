// The land beside the road. Only ever looked at - nothing in the race reads it -
// but everything standing on it has to be standing on the ground you can see.

import { describe, it, expect } from 'vitest';
import {
  buildGround, makeTerrainElevation, ROCK_TILE, type Relief,
} from '../../src/render/ground';
import { isRocky } from '../../src/render/groundpatches';
import { Track } from '../../src/sim/track';
import type { BiomeKind, BiomeSegment } from '../../src/sim/biomes';

const LENGTH = 6000;
/** A photograph's worth of bumps, for the cliffs to be displaced by. */
const BUMPS: Relief = {
  size: 8,
  depth: Float32Array.from({ length: 64 }, (_, i) => ((i * 37) % 64) / 63 - 0.5),
};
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
});

describe('the ground as it is drawn', () => {
  const build = (kind: BiomeKind, seed = 12, relief: Relief | null = BUMPS) => {
    const biomes = all(kind);
    const track = new Track({ seed, length: LENGTH, biomes });
    return { track, biomes, ground: buildGround(track, biomes, relief) };
  };

  it('is where scenery stands', () => {
    // The mesh runs straight between its bands. Trees used to be put at the
    // ideal height instead, which in the hills left them metres off the ground.
    const { track, ground } = build('mountain');
    for (const { geometry, rows, cols, side, fromS, step, laterals } of ground.chunks) {
      const at = geometry.getAttribute('position');
      for (let r = 0; r < rows; r += 9) {
        const s = Math.min(track.length, fromS + r * step);
        for (let c = 0; c + 1 < cols; c++) {
          const i = r * cols + c;
          const a = laterals(s, c);
          const b = laterals(s, c + 1);
          for (const [lateral, drawn] of [
            [a, at.getY(i)], [(a + b) / 2, (at.getY(i) + at.getY(i + 1)) / 2],
          ]) {
            const stood = track.toWorld(s, side * lateral).y + ground.heightAt(s, side * lateral);
            expect(Math.abs(stood - drawn)).toBeLessThan(0.02);
          }
        }
      }
    }
  });

  it('has no cracks where one section meets the next', () => {
    // Steep sections are cut finer than flat ones. Where the two meet, the fine
    // one has to land exactly on the coarse one's edge or daylight shows through.
    for (const kinds of [all('mountain'), [
      { from: 900, to: 1700, kind: 'mountain' as const, side: 0 as const },
      { from: 2600, to: 3300, kind: 'hills' as const, side: 0 as const },
    ]]) {
      const track = new Track({ seed: 5, length: LENGTH, biomes: kinds });
      const { chunks } = buildGround(track, kinds, BUMPS);
      let joins = 0;
      let mixed = 0;
      for (const a of chunks) {
        const b = chunks.find((o) => o.side === a.side && o.fromS === a.fromS + (a.rows - 1) * a.step);
        if (!b) continue;
        joins++;
        if (a.cols !== b.cols) mixed++;
        const [fine, coarse, fineRow, coarseRow] = a.cols >= b.cols
          ? [a, b, a.rows - 1, 0] : [b, a, 0, a.rows - 1];
        const f = fine.geometry.getAttribute('position');
        const g = coarse.geometry.getAttribute('position');
        const s = b.fromS;
        for (let c = 0; c < fine.cols; c++) {
          const lateral = fine.laterals(s, c);
          let k = 0;
          while (k + 2 < coarse.cols && coarse.laterals(s, k + 1) < lateral) k++;
          const x = coarse.laterals(s, k);
          const t = (lateral - x) / (coarse.laterals(s, k + 1) - x);
          const i = coarseRow * coarse.cols + k;
          const edge = g.getY(i) + (g.getY(i + 1) - g.getY(i)) * t;
          expect(Math.abs(f.getY(fineRow * fine.cols + c) - edge)).toBeLessThan(0.01);
        }
      }
      expect(joins).toBeGreaterThan(80);
      if (kinds.length > 1) expect(mixed).toBeGreaterThan(3);
    }
  });

  it('pushes the cliffs in and out, and nothing else', () => {
    const relieved = build('mountain');
    const flat = build('mountain', 12, null);
    let cliff = 0;
    for (let s = 300; s < 5000; s += 13) {
      for (const lateral of [-60, -45, 45, 60]) {
        const moved = relieved.ground.heightAt(s, lateral) - flat.ground.heightAt(s, lateral);
        cliff = Math.max(cliff, Math.abs(moved));
      }
      // The verge is where people ride onto the grass. It stays put.
      expect(relieved.ground.heightAt(s, 15)).toBeCloseTo(flat.ground.heightAt(s, 15), 5);
    }
    expect(cliff).toBeGreaterThan(0.8);
    // A bulge, not a spike.
    expect(cliff).toBeLessThan(5);
  });

  it('leaves open country alone', () => {
    const { ground } = build('country');
    const cut = new Set(ground.chunks.map((c) => c.cols));
    expect(cut.size).toBe(1);
  });

  it('lays rock at its real size up a slope, however steep', () => {
    // Measured across the map instead of up the hill, a photograph on a sixty
    // degree wall is dragged out to twice its height.
    const { ground } = build('mountain', 12, null);
    let steep = 0;
    for (const { geometry, rows, cols } of ground.chunks) {
      const at = geometry.getAttribute('position');
      const uv = geometry.getAttribute('rockUv');
      for (let i = 0; i < rows * cols; i += cols * 11) {
        expect(uv.getY(i)).toBe(0);
        for (let c = 0; c + 1 < cols; c++) {
          const ground = Math.hypot(
            at.getX(i + c + 1) - at.getX(i + c),
            at.getY(i + c + 1) - at.getY(i + c),
            at.getZ(i + c + 1) - at.getZ(i + c),
          );
          const shown = (uv.getY(i + c + 1) - uv.getY(i + c)) * ROCK_TILE;
          expect(shown / ground).toBeGreaterThan(0.85);
          expect(shown / ground).toBeLessThan(1.15);
          if (Math.abs(at.getY(i + c + 1) - at.getY(i + c)) > ground * 0.8) steep++;
        }
      }
    }
    expect(steep).toBeGreaterThan(50);
  });

  it('shows rock in the mountains, and next to none in open country', () => {
    const rocky = (kind: BiomeKind) => {
      let bare = 0;
      let looked = 0;
      for (let seed = 1; seed <= 4; seed++) {
        const { ground } = build(kind, seed);
        for (let s = 300; s < LENGTH - 300; s += 70) {
          for (const lateral of [-60, -42, -30, 30, 42, 60]) {
            looked++;
            if (isRocky(ground.normalAt(s, lateral).y)) bare++;
          }
          expect(isRocky(ground.normalAt(s, 15).y), 'the verge').toBe(false);
        }
      }
      return bare / looked;
    };
    expect(rocky('mountain')).toBeGreaterThan(0.25);
    expect(rocky('country')).toBeLessThan(0.02);
  });

  it('knows which way a slope faces, so a boulder can sit flat on it', () => {
    const { track, ground } = build('mountain');
    let steepest = 1;
    for (let s = 500; s < 3000; s += 90) {
      for (const lateral of [-42, 42]) {
        const up = ground.normalAt(s, lateral);
        expect(up.length()).toBeCloseTo(1, 6);
        steepest = Math.min(steepest, up.y);
        const a = track.toWorld(s - 1, lateral);
        const b = track.toWorld(s + 1, lateral);
        const climb = b.y + ground.heightAt(s + 1, lateral) - a.y - ground.heightAt(s - 1, lateral);
        expect(Math.abs(up.x * (b.x - a.x) + up.y * climb + up.z * (b.z - a.z))).toBeLessThan(1e-6);
      }
    }
    expect(steepest).toBeLessThan(0.85);
  });

  it('meets the gravel wherever the road splits', () => {
    // The land measured its height from the centreline. Where a split pushes
    // the carriageways nine metres out, its edge was by then a metre and a half
    // up the hillside, with daylight underneath.
    for (const kind of ['jungle', 'mountain', 'hills', 'paddy'] as const) {
      const biomes = all(kind);
      const divided = [{ from: 1500, to: 2800, fork: true, halfWidth: 9 }];
      const track = new Track({ seed: 6, length: LENGTH, biomes, divided });
      const { chunks } = buildGround(track, biomes, BUMPS);
      for (const { geometry, rows, cols, fromS, step } of chunks) {
        const at = geometry.getAttribute('position');
        for (let r = 0; r < rows; r++) {
          const s = Math.min(track.length, fromS + r * step);
          expect(Math.abs(at.getY(r * cols) - track.sampleAt(s).y), `${kind} at ${s} m`)
            .toBeLessThan(0.3);
        }
      }
    }
  });

  it('is lit as one surface across the joins', () => {
    const { ground } = build('mountain');
    for (const a of ground.chunks) {
      const b = ground.chunks.find((o) => o.side === a.side && o.cols === a.cols
        && o.fromS === a.fromS + (a.rows - 1) * a.step);
      if (!b) continue;
      const na = a.geometry.getAttribute('normal');
      const nb = b.geometry.getAttribute('normal');
      for (let c = 0; c < a.cols; c++) {
        const i = (a.rows - 1) * a.cols + c;
        expect(na.getX(i)).toBeCloseTo(nb.getX(c), 3);
        expect(na.getY(i)).toBeCloseTo(nb.getY(c), 3);
        expect(na.getY(i)).toBeGreaterThan(0);
      }
    }
  });
});
