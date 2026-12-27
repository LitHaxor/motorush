// Where the road does something, and the promise that however it turns it never
// runs into itself.

import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/world';
import { Track } from '../../src/sim/track';
import { closestPass, FEATURES } from '../../src/sim/features';
import { TRACK } from '../../src/sim/config';
import { corner } from './roads';

// Spread across the 32-bit range, because that is what a room hands out.
const SEEDS = Array.from({ length: 120 }, (_, i) => Math.imul(i + 1, 2654435761) >>> 0);
const worlds = SEEDS.map((seed) => new World({ seed }));

describe('siting', () => {
  it('is the same for everybody with the same seed', () => {
    for (const seed of SEEDS.slice(0, 10)) {
      const a = new World({ seed });
      const b = new World({ seed });
      expect(a.features).toEqual(b.features);
      expect(Array.from(a.track.xs)).toEqual(Array.from(b.track.xs));
    }
  });

  it('gives nearly every race corners to brake for', () => {
    const counts = worlds.map((w) => w.features.length);
    expect(counts.reduce((a, b) => a + b, 0) / counts.length).toBeGreaterThan(3);
    expect(counts.filter((n) => n === 0).length).toBeLessThan(SEEDS.length * 0.05);
  });

  it('leaves each one room, clear of the splits, the grid and the flag', () => {
    for (const w of worlds) {
      let last = FEATURES.firstAt;
      for (const f of w.features) {
        expect(f.from).toBeGreaterThanOrEqual(last);
        expect(f.to).toBeLessThan(w.raceDistance);
        last = f.to + FEATURES.gap[0];
        for (const d of w.divided) {
          const clear = f.to < d.from - TRACK.medianRamp || f.from > d.to + TRACK.medianRamp;
          expect(clear, `seed ${w.seed}: ${f.kind} at ${f.at} in a split`).toBe(true);
        }
      }
    }
  });

  it('keeps off the coast and out of the paddies', () => {
    for (const w of worlds) {
      for (const f of w.features) {
        for (const b of w.biomes) {
          if (b.kind !== 'coast' && b.kind !== 'paddy') continue;
          expect(f.at < b.from || f.at > b.to, `seed ${w.seed}`).toBe(true);
        }
      }
    }
  });
});

describe('ninety-degree corners', () => {
  it('turn the road square, on a radius worth braking for', () => {
    for (const w of worlds.slice(0, 40)) {
      for (const f of w.features) {
        if (f.kind !== 'turn') continue;
        const swung = w.track.headingAt(f.to) - w.track.headingAt(f.from);
        expect(Math.sign(swung)).toBe(f.turn);
        expect(Math.abs(swung) / (Math.PI / 2)).toBeGreaterThan(0.85);
        expect(Math.abs(swung) / (Math.PI / 2)).toBeLessThan(1.12);
        const radius = 1 / Math.abs(w.track.curvatureAt(f.at));
        expect(radius).toBeGreaterThan(17.9);
        expect(radius).toBeLessThan(35.5);
      }
    }
  });

  it('ease in and out rather than snapping round', () => {
    const t = new Track({ seed: 3, length: 1500, features: [corner(700, 18, 1)] });
    let snatch = 0;
    for (let s = 600; s < 800; s++) {
      snatch = Math.max(snatch, Math.abs(t.curvatureAt(s + 1) - t.curvatureAt(s)));
    }
    // From straight to full lock over several metres, not one.
    expect(snatch).toBeLessThan(1 / 18 / 5);
  });
});

describe('the road and itself', () => {
  /** How near two parts come that are more than `along` metres of road apart. */
  const nearest = (track: Track, along: number): number => {
    let best = Infinity;
    for (let i = 0; i < track.count; i += 2) {
      for (let j = i + Math.ceil(along / track.step); j < track.count; j += 2) {
        const dx = track.xs[j]! - track.xs[i]!;
        const dz = track.zs[j]! - track.zs[i]!;
        best = Math.min(best, dx * dx + dz * dz);
      }
    }
    return Math.sqrt(best);
  };

  it('never crosses itself, nor brushes past, whatever the seed', () => {
    for (const w of worlds) {
      // Two verges, and then some.
      const verges = 2 * (TRACK.halfWidth + TRACK.shoulder) + 40;
      expect(nearest(w.track, 240), `seed ${w.seed}`).toBeGreaterThan(verges);
    }
  });

  it('would cross itself if nobody looked', () => {
    // Four left turns come back to where they started.
    const round = [600, 1000, 1400, 1800].map((at) => corner(at, 25, 1));
    const track = new Track({ seed: 3, length: 2600, features: round });
    expect(nearest(track, 240)).toBeLessThan(FEATURES.apart);
    expect(closestPass(track)).not.toBeNull();
    // And the four turned alternate ways do not.
    const about = [600, 1000, 1400, 1800].map((at, i) => corner(at, 25, i % 2 ? 1 : -1));
    expect(closestPass(new Track({ seed: 3, length: 2600, features: about }))).toBeNull();
  });

  it('never swings out into the sea it has just ridden beside', () => {
    const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
    for (const w of worlds.slice(0, 50)) {
      for (const sea of w.biomes.filter((b) => b.kind === 'coast')) {
        for (let s = Math.max(0, sea.from); s < sea.to && s < w.track.length; s += 60) {
          const shore = w.track.sampleAt(s);
          for (let at = 0; at < w.track.length; at += 8) {
            if (Math.abs(at - s) < 420) continue;
            w.track.sampleAt(at, p);
            const dx = p.x - shore.x;
            const dz = p.z - shore.z;
            const ahead = -Math.sin(shore.heading) * dx - Math.cos(shore.heading) * dz;
            const out = (Math.cos(shore.heading) * dx - Math.sin(shore.heading) * dz) * sea.side;
            if (Math.abs(ahead) < 6 && out > 0 && out < FEATURES.sea - 20) {
              throw new Error(`seed ${w.seed}: road at ${at} in the sea off ${s}`);
            }
          }
        }
      }
    }
  });
});

describe('the ground each bit of road can call its own', () => {
  it('has no other part of the road in it', () => {
    for (const w of worlds.slice(0, 12)) {
      const { track } = w;
      for (let s = 20; s < track.length; s += 37) {
        for (const side of [-1, 1]) {
          const own = Math.min(track.ownGround(s, side), 240);
          for (const share of [0.5, 0.97]) {
            const p = track.toWorld(s, side * own * share);
            let near = Infinity;
            for (let i = 0; i < track.count; i++) {
              near = Math.min(near, Math.hypot(track.xs[i]! - p.x, track.zs[i]! - p.z));
            }
            expect(near, `seed ${w.seed} at ${s}`).toBeGreaterThan(own * share * 0.985 - 1);
          }
        }
      }
    }
  });

  it('stops at the middle of a bend on the inside, and not on the outside', () => {
    const t = new Track({ seed: 3, length: 1500, features: [corner(700, 20, 1)] });
    expect(t.ownGround(700, -1)).toBeGreaterThan(19);
    expect(t.ownGround(700, -1)).toBeLessThan(21);
    expect(t.ownGround(700, 1)).toBeGreaterThan(200);
  });

  it('still has a whole verge in it on the tightest corner there is', () => {
    for (const w of worlds) {
      for (const f of w.features) {
        if (f.kind !== 'turn') continue;
        const inside = f.turn > 0 ? -1 : 1;
        const verge = w.track.limitAt(f.at, inside);
        expect(verge).toBeCloseTo(TRACK.halfWidth + TRACK.shoulder, 6);
        expect(w.track.ownGround(f.at, inside)).toBeGreaterThan(verge + 2);
      }
    }
  });
});
