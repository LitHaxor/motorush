// Cross streets: that they are really there, that nothing of ours is across
// their mouths, and that people use the crossings beside them.

import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/world';
import { Track } from '../../src/sim/track';
import { JUNCTION, type RoadFeature } from '../../src/sim/features';
import { ROUNDABOUT } from '../../src/sim/roundabout';
import { CITY, TRACK } from '../../src/sim/config';
import { buildGround } from '../../src/render/ground';
import { mouthHalf, sideHalf } from '../../src/render/groundworks';
import { vergeless } from '../../src/render/roadmesh';

const junction = (at: number, cross: (-1 | 1)[], biome: RoadFeature['biome'] = 'city'): RoadFeature => ({
  kind: 'junction', from: at - 70, to: at + 55, at, turn: 0, radius: 0, biome, arcs: [], cross,
});
const worlds = Array.from({ length: 50 }, (_, i) => new World({ seed: Math.imul(i + 1, 2654435761) >>> 0 }));
const all = worlds.flatMap((w) => w.track.junctions.map((j) => ({ w, j })));

describe('a cross street', () => {
  it('comes in square to the road, from the side it says', () => {
    const track = new Track({ seed: 5, length: 1500, features: [junction(700, [1, -1])] });
    const [site] = track.junctions;
    const here = track.sampleAt(700);
    expect(Math.hypot(site!.x - here.x, site!.z - here.z)).toBeLessThan(1e-9);
    const right = track.toWorld(700, 1);
    expect(site!.arms[0]!.x).toBeCloseTo(right.x - here.x, 6);
    expect(site!.arms[1]!.z).toBeCloseTo(here.z - right.z, 6);
  });

  it('is where the road is straight and level', () => {
    for (const { w, j } of all) {
      for (let ds = -30; ds <= 30; ds += 5) {
        expect(Math.abs(w.track.curvatureAt(j.feature.at + ds))).toBeLessThan(1e-9);
        expect(w.track.sampleAt(j.feature.at + ds).y).toBeCloseTo(j.y, 3);
      }
    }
  });

  it('turns up, mostly in towns', () => {
    expect(all.length).toBeGreaterThan(20);
    const town = all.filter(({ j }) => j.feature.biome !== 'country').length;
    expect(town / all.length).toBeGreaterThan(0.45);
  });

  it('opens out to a kerb that comes round into ours', () => {
    const track = new Track({ seed: 5, length: 1500, features: [junction(700, [1])] });
    const [site] = track.junctions;
    expect(sideHalf(site!, 60)).toBeCloseTo(ROUNDABOUT.arm, 9);
    expect(sideHalf(site!, TRACK.halfWidth)).toBeCloseTo(ROUNDABOUT.arm + JUNCTION.corner, 9);
    let last = Infinity;
    for (let out = TRACK.halfWidth; out < 30; out += 0.5) {
      expect(sideHalf(site!, out)).toBeLessThanOrEqual(last);
      last = sideHalf(site!, out);
    }
  });
});

describe('what goes round it', () => {
  it('takes our verge out of its mouth, on the sides it has one', () => {
    const track = new Track({ seed: 5, length: 1500, features: [junction(700, [1])] });
    const half = mouthHalf(track.junctions[0]!);
    expect(vergeless(track, 1)).toEqual([{ from: 700 - half, to: 700 + half }]);
    expect(vergeless(track, -1)).toEqual([]);
  });

  it('grows no trees in it', () => {
    for (const { w, j } of all) {
      for (const o of w.obstacles) {
        const p = w.track.toWorld(o.s, o.lateral);
        for (const arm of j.arms) {
          const out = (p.x - j.x) * arm.x + (p.z - j.z) * arm.z;
          const aside = Math.abs((p.x - j.x) * arm.z - (p.z - j.z) * arm.x);
          if (out > 0 && out < arm.length) expect(aside).toBeGreaterThan(ROUNDABOUT.arm + 4);
        }
      }
    }
  });

  it('lies on ground that has been made level with it', () => {
    const biomes = [{ from: 200, to: 1300, kind: 'hills' as const, side: 0 as const }];
    const track = new Track({ seed: 5, length: 1500, biomes, features: [junction(700, [1, -1], 'country')] });
    const ground = buildGround(track, biomes, null);
    for (const { arm, heightAt } of ground.sides) {
      const side = arm === track.junctions[0]!.arms[0] ? 1 : -1;
      for (let out = 24; out < 200; out += 8) {
        const land = track.sampleAt(700).y + ground.heightAt(700, side * out);
        expect(land).toBeLessThan(heightAt(out) - 0.02);
        expect(land).toBeGreaterThan(heightAt(out) - 1.6);
      }
    }
  });

  it('has a crossing each side in town, with somebody using them', () => {
    let used = 0;
    let crossings = 0;
    for (const { w, j } of all) {
      if (j.feature.biome === 'country') continue;
      const near = w.crossings.filter((c) => Math.abs(c.s - j.feature.at) < 16);
      expect(near.length).toBe(2);
      for (const c of near) {
        crossings++;
        // Clear of the street itself, and nobody walking out into it.
        const [from, to] = [c.s - j.feature.at, c.s + CITY.crossingLength - j.feature.at];
        expect(Math.min(Math.abs(from), Math.abs(to))).toBeGreaterThan(ROUNDABOUT.arm + 2);
        if (w.pedestrians.some((p) => p.kind === 'crosser' && p.s >= c.s && p.s <= c.s + CITY.crossingLength)) used++;
      }
      for (const p of w.pedestrians) {
        if (p.kind === 'walker') expect(w.track.walkable(p.s)).toBe(true);
      }
    }
    expect(used).toBe(crossings);
  });
});
