// Grass is a few hundred thousand blades that only exist round the rider. What
// matters is that it stands on the ground, stays off the road, and never costs
// a hitch when the next stretch is planted.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { bladePatch, CELL, GrassField, GRASS } from '../../src/render/grass';
import { buildGround } from '../../src/render/ground';
import { isRocky } from '../../src/render/groundpatches';
import { Track } from '../../src/sim/track';
import type { BiomeKind, BiomeSegment } from '../../src/sim/biomes';

const LENGTH = 4000;
function field(kind: BiomeKind = 'country', divided: { from: number; to: number; fork: boolean; halfWidth: number }[] = []) {
  const biomes: BiomeSegment[] = [{ from: 0, to: LENGTH, kind, side: kind === 'coast' ? 1 : 0 }];
  const track = new Track({ seed: 8, length: LENGTH, biomes, divided });
  const ground = buildGround(track, biomes, null);
  return { track, ground, grass: new GrassField(track, ground, biomes, new THREE.Texture()) };
}
/** Everything planted, in track space, found by searching back along the road. */
function planted({ grass }: ReturnType<typeof field>) {
  return grass.cells.filter((c) => c.mesh.visible && c.total > 0).flatMap((c) => {
    const at = c.mesh.geometry.getAttribute('rootAt');
    return Array.from({ length: c.total }, (_, i) => new THREE.Vector3().fromBufferAttribute(at, i));
  });
}
function locate(track: Track, p: THREE.Vector3, near: number) {
  let best = { d: Infinity, s: 0 };
  for (let s = near - 60; s < near + 160; s += 0.5) {
    const t = track.sampleAt(s);
    const d = Math.hypot(t.x - p.x, t.z - p.z);
    if (d < best.d) best = { d, s };
  }
  return best;
}
/** Ride far enough at a steady rate for everything in reach to be planted. */
const settle = (f: ReturnType<typeof field>, s: number) => {
  for (let i = 0; i < 80; i++) f.grass.update(s, i / 60);
};

describe('a blade of grass', () => {
  it('is a handful of triangles, by the patch', () => {
    const patch = bladePatch(1);
    expect(patch.index!.count / 3 / GRASS.bladesPerPatch).toBeLessThanOrEqual(3);
    const height = patch.getAttribute('position');
    let tallest = 0;
    for (let i = 0; i < height.count; i++) tallest = Math.max(tallest, height.getY(i));
    expect(tallest).toBeGreaterThan(0.2);
    expect(tallest).toBeLessThan(1);
  });
});

describe('the grass round the rider', () => {
  it('is tens of thousands of blades, thinning with distance', () => {
    const f = field();
    settle(f, 1000);
    const blades = f.grass.cells.reduce((a, c) => a + (c.mesh.visible ? c.drawn : 0), 0) * GRASS.bladesPerPatch;
    expect(blades).toBeGreaterThan(60_000);
    expect(blades).toBeLessThan(260_000);
    const at = (d: number) => f.grass.cells
      .filter((c) => c.mesh.visible && Math.abs(c.s + CELL / 2 - 1000 - d) < CELL)
      .reduce((a, c) => a + c.drawn / c.total, 0);
    expect(at(6)).toBeGreaterThan(at(70) * 2);
  });

  it('stands on the ground, and off the road', () => {
    const f = field('hills');
    settle(f, 1500);
    const roots = planted(f);
    expect(roots.length).toBeGreaterThan(2000);
    for (let i = 0; i < roots.length; i += 97) {
      const { d, s } = locate(f.track, roots[i], 1500);
      expect(d).toBeGreaterThan(f.track.edgeAt(s) + f.track.shoulder);
      const centre = f.track.sampleAt(s);
      const right = new THREE.Vector3(Math.cos(centre.heading), 0, -Math.sin(centre.heading));
      const side = Math.sign(right.dot(roots[i].clone().sub(new THREE.Vector3(centre.x, 0, centre.z))));
      const ground = centre.y + f.ground.heightAt(s, side * d);
      expect(Math.abs(roots[i].y - ground)).toBeLessThan(0.25);
    }
  });

  it('grows on the island where a road splits', () => {
    const f = field('country', [{ from: 800, to: 2200, fork: true, halfWidth: 9 }]);
    settle(f, 1500);
    const island = planted(f).filter((p) => locate(f.track, p, 1500).d < 8);
    expect(island.length).toBeGreaterThan(300);
  });

  it('does not grow in town, in the sea, or on a cliff', () => {
    const town = field('city');
    settle(town, 1500);
    expect(planted(town)).toHaveLength(0);

    const coast = field('coast');
    settle(coast, 1500);
    const sea = coast.track.seaLevels.get(0)!;
    for (const p of planted(coast)) expect(p.y).toBeGreaterThan(sea + 1);

    const pass = field('mountain');
    settle(pass, 1500);
    let bare = 0;
    let looked = 0;
    for (const p of planted(pass).filter((_, i) => i % 53 === 0)) {
      const { d, s } = locate(pass.track, p, 1500);
      looked++;
      if (isRocky(Math.max(pass.ground.normalAt(s, d).y, pass.ground.normalAt(s, -d).y) + 0.06)) bare++;
    }
    expect(bare / looked).toBeLessThan(0.05);
  });

  it('plants one stretch at a time, however fast you go', () => {
    // All of it at once is a dropped frame, every time you cross into the next.
    const f = field();
    settle(f, 500);
    let most = 0;
    for (let s = 500; s < 1700; s += 74 / 60) {
      const before = f.grass.planted;
      f.grass.update(s, s);
      most = Math.max(most, f.grass.planted - before);
    }
    expect(most).toBe(1);
    // And it kept up: the ground under the rider's nose is never bare.
    const ahead = f.grass.cells.filter((c) => c.mesh.visible && c.s < 1760 && c.s + CELL > 1700);
    expect(ahead.length).toBeGreaterThanOrEqual(2);
  });

  it('is all there before the lights go out', () => {
    const f = field();
    f.grass.fill(0);
    const before = f.grass.planted;
    f.grass.update(0, 0);
    expect(f.grass.planted).toBe(before);
    expect(f.grass.cells.filter((c) => c.mesh.visible && c.side !== 0).length).toBeGreaterThan(12);
  });

  it('makes no new memory as it goes', () => {
    const f = field();
    settle(f, 500);
    const buffers = f.grass.cells.map((c) => c.mesh.geometry.getAttribute('rootAt').array);
    settle(f, 1400);
    f.grass.cells.forEach((c, i) => expect(c.mesh.geometry.getAttribute('rootAt').array).toBe(buffers[i]));
  });
});
