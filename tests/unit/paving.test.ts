// Things built on the ground beside the race: which way up they are, and
// whether the ground knows they are there.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { between, dashes, drawn, filled, kerbSection, moved, type Spot } from '../../src/render/paving';
import { between as stretches, elsewhere } from '../../src/render/roadmesh';
import { buildGround } from '../../src/render/ground';
import { onRing, sideHalf } from '../../src/render/groundworks';
import { cornerBlocks, sideStreets } from '../../src/render/ringblocks';
import { outline, overlaps, wallToRoad, type Footprint } from '../../src/render/siting';
import { islandPlants } from '../../src/render/roundabouts';
import { Track } from '../../src/sim/track';
import { World } from '../../src/sim/world';
import { makeRng } from '../../src/sim/mathx';
import { CITY } from '../../src/sim/config';
import { ROUNDABOUT } from '../../src/sim/roundabout';
import type { BiomeSegment } from '../../src/sim/biomes';
import { roundabout } from './roads';

const north: Spot[] = Array.from({ length: 6 }, (_, i) => ({ x: 0, y: 2, z: -i * 5 }));
/** The way each triangle faces, with its area. */
function faces(geo: THREE.BufferGeometry): { normal: THREE.Vector3; area: number; middle: THREE.Vector3 }[] {
  const at = geo.getAttribute('position');
  const index = geo.index!;
  const out = [];
  for (let i = 0; i < index.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(at, index.getX(i + k))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    const area = normal.length() / 2;
    out.push({ normal: normal.normalize(), area, middle: a.clone().add(b).add(c).divideScalar(3) });
  }
  return out;
}

describe('paving', () => {
  it('moves a line over to the right hand of somebody walking it', () => {
    // Walking north, right is east.
    expect(moved(north, 3).every((p) => Math.abs(p.x - 3) < 1e-9)).toBe(true);
    expect(moved(north, -2)[2]!.x).toBeCloseTo(-2, 9);
  });

  it('lays flat pieces face up, whichever way round the two sides are given', () => {
    for (const geo of [between(north, moved(north, 4), 2), between(moved(north, 4), north, 2)]) {
      expect(faces(geo).every((f) => f.normal.y > 0.999)).toBe(true);
      expect(faces(geo).reduce((sum, f) => sum + f.area, 0)).toBeCloseTo(100, 6);
    }
    const square = [[0, 0], [4, 0], [4, 4], [0, 4]].map(([x, z]) => ({ x: x!, y: 0, z: z! }));
    expect(faces(filled(square, 1)).every((f) => f.normal.y > 0.999)).toBe(true);
  });

  it('stands a kerb on the right with its face to the road', () => {
    const all = faces(drawn(north, kerbSection(0.14, 0.24), 2));
    const front = all.filter((f) => Math.abs(f.normal.y) < 0.1 && f.middle.x < 0.1);
    expect(front.length).toBeGreaterThan(0);
    expect(front.every((f) => f.normal.x < -0.99)).toBe(true);
    const top = all.filter((f) => f.normal.y > 0.99);
    expect(Math.max(...top.map((f) => f.middle.y))).toBeCloseTo(2.14, 6);
  });

  it('cuts dashes to length, and keeps the gaps', () => {
    const cut = dashes(north, 3, 6);
    const long = (d: Spot[]) => d.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - d[i]!.x, p.z - d[i]!.z), 0);
    expect(cut).toHaveLength(3);
    expect(cut.map(long)).toEqual([expect.closeTo(3, 6), expect.closeTo(3, 6), expect.closeTo(3, 6)]);
    expect(cut[1]![0]!.z).toBeCloseTo(-9, 6);
  });
});

describe('the ground under a roundabout', () => {
  const biomes: BiomeSegment[] = [{ from: 200, to: 1200, kind: 'hills', side: 0 }];
  const track = new Track({ seed: 12, length: 1900, biomes, features: [roundabout(620, 21, 1)] });
  const ground = buildGround(track, biomes, null);
  const ring = track.rings[0]!;
  /** Height of the drawn land under a point on the map. */
  const under = (x: number, z: number): number => {
    let top = -Infinity;
    for (const { geometry } of ground.chunks) {
      const at = geometry.getAttribute('position');
      const index = geometry.index!;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k)) as [number, number, number];
        if (Math.abs(at.getX(a) - x) > 45 || Math.abs(at.getZ(a) - z) > 45) continue;
        const d = (at.getZ(b) - at.getZ(c)) * (at.getX(a) - at.getX(c)) + (at.getX(c) - at.getX(b)) * (at.getZ(a) - at.getZ(c));
        if (Math.abs(d) < 1e-9) continue;
        const u = ((at.getZ(b) - at.getZ(c)) * (x - at.getX(c)) + (at.getX(c) - at.getX(b)) * (z - at.getZ(c))) / d;
        const v = ((at.getZ(c) - at.getZ(a)) * (x - at.getX(c)) + (at.getX(a) - at.getX(c)) * (z - at.getZ(c))) / d;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        top = Math.max(top, u * at.getY(a) + v * at.getY(b) + (1 - u - v) * at.getY(c));
      }
    }
    return top;
  };

  it('is dug out under the ring and every arm, though the land is hills', () => {
    for (let k = 0; k < 24; k++) {
      const angle = (k / 24) * Math.PI * 2;
      for (const out of [ring.radius, ring.radius + 8.5]) {
        const top = under(ring.x + Math.cos(angle) * out, ring.z + Math.sin(angle) * out);
        // Nothing, or somewhere under the tarmac. Our own half has no land in it.
        expect(top, `${out} m out at ${k}`).toBeLessThan(ring.y - 0.02);
      }
    }
    for (const side of ground.sides) {
      for (let out = ring.reach; out < side.arm.length - 30; out += 9) {
        for (const share of [-0.95, 0, 0.95]) {
          const off = sideHalf(ring, out) * share;
          const top = under(ring.x + side.arm.x * out + side.arm.z * off, ring.z + side.arm.z * out - side.arm.x * off);
          expect(top, `${out} m along`).toBeLessThan(side.heightAt(out) - 0.02);
        }
      }
    }
  });

  it('is not a pit: it comes back up to the verges', () => {
    for (const side of ground.sides) {
      const out = 90;
      const off = sideHalf(ring, out) + 9;
      const top = under(ring.x + side.arm.x * out + side.arm.z * off, ring.z + side.arm.z * out - side.arm.x * off);
      expect(Math.abs(top - side.heightAt(out))).toBeLessThan(1.6);
    }
  });

  it('gives side roads a slope a car could climb', () => {
    for (const { heightAt, arm } of ground.sides) {
      for (let out = 40; out < arm.length; out += 5) {
        expect(Math.abs(heightAt(out + 5) - heightAt(out)) / 5).toBeLessThan(0.101);
      }
    }
  });
});

describe('who lays what', () => {
  const track = new Track({ seed: 12, length: 1900, features: [roundabout(620, 21, 0)] });
  const ring = track.rings[0]!;

  it('leaves out what is built by somebody else', () => {
    expect(stretches(0, 100, [{ from: 20, to: 30 }, { from: 90, to: 140 }])).toEqual([
      { from: 0, to: 20 }, { from: 30, to: 90 },
    ]);
    expect(stretches(0, 100, [])).toEqual([{ from: 0, to: 100 }]);
  });

  it('gives up the left before the splitter opens, and the right only for the ring', () => {
    const [left] = elsewhere(track, -1);
    const [right] = elsewhere(track, 1);
    expect(track.edgeAt(left!.from - 1, -1)).toBeCloseTo(9, 6);
    expect(track.edgeAt(left!.to + 1, -1)).toBeCloseTo(9, 6);
    expect(right!.from).toBe(ring.enter);
    expect(right!.to).toBe(ring.leave);
  });

  it('stops our lane lines at the edge of the ring', () => {
    const { from, to } = onRing(track, ring);
    expect(from).toBeGreaterThan(ring.enter);
    expect(from).toBeLessThan(ring.on);
    expect(to).toBeGreaterThan(ring.off);
    expect(to).toBeLessThan(ring.leave);
  });
});

describe('a roundabout in town', () => {
  const stock = [{ w: 16, d: 14 }, { w: 24, d: 20 }, { w: 38, d: 22 }];
  const found = (() => {
    for (let seed = 1; seed < 200; seed++) {
      const w = new World({ seed });
      const ring = w.track.rings.find((r) => r.feature.biome === 'city');
      if (ring) return { w, ring };
    }
    throw new Error('no city roundabout in 200 seeds');
  })();

  it('has a building on most corners, off the road and out of each other', () => {
    const { w, ring } = found;
    const seg = w.biomes.find((b) => b.kind === 'city' && b.from < ring.feature.at && b.to > ring.feature.at)!;
    const ground = buildGround(w.track, w.biomes, null);
    const standing: Footprint[] = [];
    const rng = makeRng(4);
    const corners = cornerBlocks(w.track, seg, stock, standing, rng);
    const rows = sideStreets(w.track, ground, seg, stock, standing, rng);
    expect(corners.length).toBeGreaterThanOrEqual(ring.arms.length - 1);
    expect(rows.length).toBeGreaterThan(4);
    for (const { plan } of [...corners, ...rows]) {
      expect(wallToRoad(w.track, plan, ring.feature.at, 260)).toBeGreaterThan(CITY.pavementWidth - 1);
      for (const [x, z] of outline(plan)) {
        expect(Math.hypot(x - ring.x, z - ring.z)).toBeGreaterThan(ring.radius + 14);
      }
      expect(standing.filter((o) => o !== plan && overlaps(o, plan))).toHaveLength(0);
    }
  });

  it('plants the island and not the ring', () => {
    const { w, ring } = found;
    const ground = buildGround(w.track, w.biomes, null);
    const near = islandPlants(w.track, ground).filter((p) => Math.hypot(p.at.x - ring.x, p.at.z - ring.z) < 60);
    expect(near.length).toBeGreaterThan(10);
    for (const { at } of near) {
      expect(Math.hypot(at.x - ring.x, at.z - ring.z)).toBeLessThan(ring.radius - ROUNDABOUT.inside - ROUNDABOUT.kerb - 1);
      expect(Number.isFinite(at.y)).toBe(true);
    }
  });
});
