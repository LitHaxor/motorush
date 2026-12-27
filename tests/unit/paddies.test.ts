// The road through a paddy climbs as much as seven metres in a hundred. The water
// beside it cannot.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildGround, PADDY } from '../../src/render/ground';
import { SKY_PRESETS } from '../../src/render/palette';
import { bunds } from '../../src/render/roadmesh';
import { buildWater } from '../../src/render/water';
import type { BiomeSegment } from '../../src/sim/biomes';
import { Track } from '../../src/sim/track';

const FROM = 900;
const TO = 1500;
const built = [1, 17, 61, 76, 117].map((seed) => {
  const biomes: BiomeSegment[] = [{ from: FROM, to: TO, kind: 'paddy', side: 0 }];
  const divided = seed === 17 ? [{ from: 1000, to: 1400, fork: true, halfWidth: 9 }] : [];
  const track = new Track({ seed, length: 2400, biomes, divided });
  return { seed, track, ground: buildGround(track, biomes, null) };
});
const middle = (tier: number): number => PADDY.near + (tier + 0.5) * PADDY.wide;

describe('paddies', () => {
  it('are on roads that go up and down', () => {
    const climbs = built.map(({ track }) => {
      const road = Array.from({ length: 61 }, (_, i) => track.sampleAt(FROM + i * 10).y);
      return Math.max(...road) - Math.min(...road);
    });
    expect(Math.max(...climbs)).toBeGreaterThan(8);
  });

  it('are flooded to one level from bund to bund', () => {
    for (const { seed, track, ground } of built) {
      const { fields } = ground.paddies[0];
      const water = buildWater(track, ground, SKY_PRESETS[0]);
      expect(water.group.children).toHaveLength(PADDY.tiers * 2 + ground.lakes.length);
      for (const child of water.group.children.slice(0, PADDY.tiers * 2)) {
        const { geometry } = child as THREE.Mesh;
        const at = geometry.getAttribute('position');
        for (const { from, to } of fields) {
          const heights: number[] = [];
          for (let i = 0; i < at.count; i++) {
            const s = geometry.getAttribute('uv').getY(i) * 30;
            if (s < from - 0.01 || s > to + 0.01) continue;
            heights.push(at.getY(i));
            expect(at.getY(i), `${seed} at ${s} m`).toBeLessThan(track.sampleAt(s).y);
          }
          expect(heights.length).toBeGreaterThan(1);
          expect(Math.max(...heights) - Math.min(...heights), `${seed} from ${from} m`).toBeLessThan(0.001);
        }
      }
      water.dispose();
    }
  });

  it('hold their water, with a bed under it from one end of each field to the other', () => {
    // Level water needs level land. Left to follow the road uphill, the land comes
    // up through the top end of every field.
    for (const { seed, track, ground } of built) {
      for (const { from, to } of ground.paddies[0].fields) {
        for (let s = from; s <= to; s += 3) {
          for (const side of [-1, 1]) {
            const lateral = side * (middle(0) + track.medianAt(s));
            const under = ground.waterAt(s, lateral) - track.sampleAt(s).y - ground.heightAt(s, lateral);
            expect(under, `${seed} at ${s} m`).toBeGreaterThan(0);
            expect(under, `${seed} at ${s} m`).toBeLessThan(0.5);
          }
        }
      }
    }
  });

  it('lie in the land, with the verge still meeting the road', () => {
    for (const { track, ground } of built) {
      for (const { from, to } of ground.paddies[0].fields) {
        for (let s = from; s <= to; s += 3) {
          for (const side of [-1, 1]) {
            expect(Math.abs(ground.heightAt(s, side * (track.limitAt(s, side) + 0.45)))).toBeLessThan(0.3);
          }
        }
      }
    }
  });

  it('own up to their water, so nothing is planted in it', () => {
    for (const { seed, track, ground } of built) {
      for (const { from, to, level } of ground.paddies[0].fields) {
        const s = (from + to) / 2;
        for (const side of [-1, 1]) {
          for (let tier = 0; tier < PADDY.tiers; tier++) {
            const lateral = side * (middle(tier) + track.medianAt(s));
            expect(ground.waterAt(s, lateral), `${seed} at ${s} m, ${lateral} out`)
              .toBeCloseTo(level - tier * PADDY.drop - PADDY.water, 6);
          }
          // The verge is dry, and so is the bund out along the terrace's edge.
          expect(ground.waterAt(s, side)).toBe(-Infinity);
          expect(ground.waterAt(s, side * (PADDY.near + PADDY.wide + track.medianAt(s)))).toBe(-Infinity);
        }
      }
      expect(ground.waterAt(FROM - 60, middle(0))).toBe(-Infinity);
    }
  });

  it('have a bund standing over every place the water steps down', () => {
    for (const { track, ground } of built) {
      const [paddy] = ground.paddies;
      const at = bunds(track, paddy).getAttribute('position');
      for (let i = 1; i < paddy.fields.length; i++) {
        const [before, after] = [paddy.fields[i - 1], paddy.fields[i]];
        const s = (before.to + after.from) / 2;
        // At the near end of the one across, which has nothing to do with the
        // long ones that run beside the road.
        const p = track.toWorld(s, PADDY.near + track.medianAt(s));
        let top = -Infinity;
        let foot = Infinity;
        for (let k = 0; k < at.count; k++) {
          if (Math.hypot(at.getX(k) - p.x, at.getZ(k) - p.z) > 2.2) continue;
          top = Math.max(top, at.getY(k));
          foot = Math.min(foot, at.getY(k));
        }
        expect(top).toBeGreaterThan(Math.max(before.level, after.level) - PADDY.water);
        expect(foot).toBeLessThan(Math.min(before.level, after.level) - PADDY.bed);
      }
    }
  });
});
