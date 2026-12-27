// The land beside the road. Only ever looked at - nothing in the race reads it -
// but everything standing on it has to be standing on the ground you can see.

import { describe, it, expect } from 'vitest';
import {
  buildGround, makeTerrainElevation, ROCK_TILE, type Relief,
} from '../../src/render/ground';
import { isRocky } from '../../src/render/groundpatches';
import { Track } from '../../src/sim/track';
import type { BiomeKind, BiomeSegment } from '../../src/sim/biomes';
import { corner } from './roads';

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

describe('the ground round a corner', () => {
  // Lines square to the road all cross on the inside of a bend, and the fields
  // beside the road before it are the fields beside the road after it.
  const landscape = (kind: BiomeKind, radius: number, relief: Relief | null = BUMPS) => {
    const biomes = all(kind);
    const features = [corner(1500, radius, 1), corner(2000, radius, -1), corner(2300, radius, -1)];
    const track = new Track({ seed: 12, length: 3600, biomes, features });
    return { track, ground: buildGround(track, biomes, relief) };
  };

  it('is never folded over', () => {
    for (const [kind, radius] of [['country', 18], ['mountain', 26]] as const) {
      const { ground } = landscape(kind, radius);
      for (const { geometry } of ground.chunks) {
        const at = geometry.getAttribute('position');
        const index = geometry.index!;
        for (let i = 0; i < index.count; i += 3) {
          const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k));
          const up = (at.getZ(b) - at.getZ(a)) * (at.getX(c) - at.getX(a))
            - (at.getX(b) - at.getX(a)) * (at.getZ(c) - at.getZ(a));
          // Facing down by more than a sliver means it has turned inside out.
          expect(up, `${kind}`).toBeGreaterThan(-0.6);
        }
      }
    }
  });

  it('covers the ground once, without a gap', () => {
    const { track, ground } = landscape('country', 20);
    const triangles: number[][] = [];
    for (const { geometry, fromS } of ground.chunks) {
      if (fromS < 1100 || fromS > 2600) continue;
      const at = geometry.getAttribute('position');
      const index = geometry.index!;
      for (let i = 0; i < index.count; i += 3) {
        triangles.push([0, 1, 2].flatMap((k) => [at.getX(index.getX(i + k)), at.getZ(index.getX(i + k)), at.getY(index.getX(i + k))]));
      }
    }
    let missed = 0;
    let looked = 0;
    let worst = 0;
    for (let s = 1420; s < 2380; s += 23) {
      for (const lateral of [-150, -110, -70, -40, -20, 20, 40, 70, 110, 150]) {
        const p = track.toWorld(s + lateral * 0.03, lateral);
        // Skip what is road, whichever bit of road it is.
        let near = Infinity;
        for (let i = 0; i < track.count; i++) near = Math.min(near, Math.hypot(track.xs[i]! - p.x, track.zs[i]! - p.z));
        if (near < 15) continue;
        looked++;
        const heights: number[] = [];
        for (const [ax, az, ay, bx, bz, by, cx, cz, cy] of triangles as [number, number, number, number, number, number, number, number, number][]) {
          const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
          if (Math.abs(d) < 1e-9) continue;
          const u = ((bz - cz) * (p.x - cx) + (cx - bx) * (p.z - cz)) / d;
          const v = ((cz - az) * (p.x - cx) + (ax - cx) * (p.z - cz)) / d;
          if (u < 0 || v < 0 || u + v > 1) continue;
          heights.push(u * ay + v * by + (1 - u - v) * cy);
        }
        if (!heights.length) missed++;
        else worst = Math.max(worst, Math.max(...heights) - Math.min(...heights));
      }
    }
    expect(looked).toBeGreaterThan(250);
    expect(missed).toBe(0);
    // Where two strips meet they overlap by a hand's breadth, and agree there.
    expect(worst).toBeLessThan(1.2);
  });

  it('comes to one height at the centre of the bend, and not a comb of them', () => {
    // A dozen rows end within a step of each other there. Each brought a height of
    // its own, and the cliff's bumps with it, and they stood side by side as slats.
    for (const radius of [23, 29, 32]) {
      const { ground } = landscape('mountain', radius);
      for (const { geometry, rows, cols, fromS, step, laterals } of ground.chunks) {
        const at = geometry.getAttribute('position');
        for (let i = cols; i < rows * cols; i++) {
          const s = fromS + Math.floor(i / cols) * step;
          // Beyond this it is the middle of some bend you would never call one.
          if (laterals(s, i % cols) > 45) continue;
          const apart = Math.hypot(at.getX(i) - at.getX(i - cols), at.getZ(i) - at.getZ(i - cols));
          if (apart > 0.6) continue;
          expect(Math.abs(at.getY(i) - at.getY(i - cols)), `${radius} m bend, at ${s} m`).toBeLessThan(0.35);
        }
      }
    }
  });

  it('keeps the bumps of a cliff off the line where two legs of it meet', () => {
    // Each leg lifts the rock by its own bit of the photograph, two or three metres
    // of it, and neither knows how far the other did.
    const [bumpy, smooth] = [BUMPS, null].map((relief) => landscape('mountain', 24, relief).ground.chunks);
    let [out, edge] = [0, 0];
    bumpy.forEach(({ geometry, rows, cols, fromS, step, laterals }, n) => {
      const [at, was] = [geometry, smooth[n].geometry].map((g) => g.getAttribute('position'));
      for (let i = 0; i < rows * cols; i++) {
        const s = fromS + Math.floor(i / cols) * step;
        const left = laterals(s, cols - 1) - laterals(s, i % cols);
        const moved = Math.abs(at.getY(i) - was.getY(i));
        if (left > 8) out = Math.max(out, moved);
        else if (left < 1) edge = Math.max(edge, moved);
      }
    });
    expect(out).toBeGreaterThan(3);
    expect(edge).toBeLessThan(0.6);
  });

  it('never rises through any part of the road', () => {
    for (const kind of ['hills', 'mountain'] as const) {
      const { track, ground } = landscape(kind, 24);
      for (const { geometry } of ground.chunks) {
        const at = geometry.getAttribute('position');
        for (let i = 0; i < at.count; i += 3) {
          for (let k = 0; k < track.count; k += 3) {
            if (Math.abs(track.xs[k]! - at.getX(i)) > 11 || Math.abs(track.zs[k]! - at.getZ(i)) > 11) continue;
            const near = Math.hypot(track.xs[k]! - at.getX(i), track.zs[k]! - at.getZ(i));
            if (near < 11) throw new Error(`${kind}: land ${near.toFixed(1)} m from the middle of the road`);
          }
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
