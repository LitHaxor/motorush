// Signs, banners and screens: that each has its own part of the sheet, that cloth
// is made so both sides of it move together, and that nothing hung over the road
// is low enough to be ridden into or to hide what is.

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TRACK } from '../../src/sim/config';
import { makeRng } from '../../src/sim/mathx';
import { World } from '../../src/sim/world';
import { buildGround } from '../../src/render/ground';
import type { Bucket, Yard } from '../../src/render/city/builder';
import { Bustle } from '../../src/render/city/bustle';
import { buildCity } from '../../src/render/city/city';
import { cityQuarters } from '../../src/render/city/districts';
import type { Field } from '../../src/render/city/field';
import { HOARDINGS, PENNANT, STRUNG } from '../../src/render/city/hoardings';
import { Kerbs } from '../../src/render/city/kerbs';
import { Plots } from '../../src/render/city/plots';
import { ICON, SIGNS, Signs, TRADES, type Cell } from '../../src/render/city/signs';

const everything: [string, Cell][] = Object.entries(SIGNS).flatMap(([kind, cells]) => cells.map((c, i): [string, Cell] => [`${kind} ${i}`, c]));

describe('the sheet', () => {
  it('has a place for every sign, and no two in the same place', () => {
    for (const [name, c] of everything) {
      expect(c.u >= 0 && c.v >= 0 && c.u + c.w <= 1 && c.v + c.h <= 1, name).toBe(true);
    }
    everything.forEach(([a, p], i) => {
      for (const [b, q] of everything.slice(i + 1)) {
        const apart = p.u + p.w <= q.u || q.u + q.w <= p.u || p.v + p.h <= q.v || q.v + q.h <= p.v;
        expect(apart, `${a} and ${b}`).toBe(true);
      }
    });
  });

  it('lays the advertisements out two to a row, which is how a screen finds the next', () => {
    const [first] = SIGNS.hoarding;
    expect(SIGNS.hoarding).toHaveLength(HOARDINGS.length);
    SIGNS.hoarding.forEach((c, i) => {
      expect(c.u).toBeCloseTo(first!.u + (i % 2) * 0.25);
      expect(c.v).toBeCloseTo(first!.v + Math.floor(i / 2) * 0.125);
    });
  });

  it('has everything that is asked for by number', () => {
    for (const list of Object.values(TRADES)) for (const n of list) expect(SIGNS.painted[n]).toBeDefined();
    for (const n of Object.values(PENNANT)) {
      expect(SIGNS.pennant[n]).toBeDefined();
      expect(STRUNG[n]).toBeDefined();
    }
    for (const n of Object.values(ICON)) expect(SIGNS.icon[n]).toBeDefined();
  });
});

describe('cloth', () => {
  const signs = new Signs();
  signs.cloth(SIGNS.strung[0]!, 10, 8, -4, 10, 1.25, 0.7, 6, 2, (across, down) => 0.2 * down * Math.sin(across * Math.PI));
  const geo = signs.geometry();
  const [at, normal, manner] = ['position', 'normal', 'manner'].map((n) => geo.getAttribute(n)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];

  it('is held along the top and moves with both faces together', () => {
    const half = signs.count / 2;
    for (let i = 0; i < half; i++) {
      const push = (k: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(normal, k).multiplyScalar(manner.getX(k));
      expect(push(i).distanceTo(push(i + half))).toBeLessThan(1e-6);
      if (at.getY(i) > 8.62) expect(manner.getX(i)).toBe(0);
    }
    expect(Math.max(...Array.from({ length: half }, (_, i) => manner.getX(i)))).toBeCloseTo(0.2);
  });

  it('is wound to face the way its light does', () => {
    const index = geo.getIndex()!;
    const corner = (k: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(at, index.getX(k));
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
      const facing = b.sub(a).cross(c.sub(a)).normalize();
      expect(facing.dot(new THREE.Vector3().fromBufferAttribute(normal, index.getX(i)))).toBeGreaterThan(0.99);
    }
  });
});

describe.each([7, 81])('what is hung up over seed %i', (seed) => {
  const { track, biomes, crossings } = new World({ seed });
  const plots = new Plots(track);
  const yard: Yard = {
    field: { add() {} } as unknown as Field, people: [], cars: [], glows: [], lamps: [], murmur: [], smoke: [], plants: [],
    toSun: new THREE.Vector3(0, 1, 0), tall: 0, free: (x, z) => plots.free(x, z),
  };
  const buckets: Bucket[] = [];
  const quarters = cityQuarters(biomes, seed);
  const kerbs = new Kerbs(track, biomes, [quarters[0]!.from + 200]);
  for (const q of quarters) {
    buildCity({ track, ground: buildGround(track, biomes, null), kerbs, plots, yard, bustle: new Bustle(track), buckets, crossings, night: 1, rng: makeRng(seed), cars: { has: () => true } }, q);
  }
  const made = buckets.filter((b) => b.signs.count).map((b) => b.signs.geometry());

  it('is well over the head of anybody riding under it', () => {
    let over = 0;
    for (const geo of made) {
      const at = geo.getAttribute('position');
      for (let i = 0; i < at.count; i++) {
        if (plots.gap(at.getX(i), at.getZ(i), 6) > TRACK.shoulder) continue;
        let near = 0;
        for (let k = 1; k < track.count; k++) {
          if (Math.hypot(track.xs[k]! - at.getX(i), track.zs[k]! - at.getZ(i)) < Math.hypot(track.xs[near]! - at.getX(i), track.zs[near]! - at.getZ(i))) near = k;
        }
        // Between the two halves of a split there is a block of buildings.
        if (track.medianAt(near * track.step) > 4) continue;
        expect(at.getY(i) - track.ys[near]!, `a sign over the road at ${(near * track.step).toFixed(0)}, ${plots.gap(at.getX(i), at.getZ(i), 6).toFixed(2)} out`).toBeGreaterThan(7);
        over++;
      }
    }
    expect(over).toBeGreaterThan(0);
  });

  it('has a screen or two, and no more', () => {
    const screens = made.reduce((n, geo) => n + Array.from({ length: geo.getAttribute('manner').count }, (_, i) => geo.getAttribute('manner').getY(i)).filter((y) => y > 0).length / 4, 0);
    const most = quarters.filter((q) => q.kind === 'downtown').length * 2 + quarters.filter((q) => q.kind === 'neon').length;
    expect(screens).toBeGreaterThan(0);
    expect(screens).toBeLessThanOrEqual(most);
  });

  it('parks nobody where the towers of a race banner stand', () => {
    const gate = quarters[0]!.from + 200;
    for (const side of [-1, 1]) expect(kerbs.open(side, gate)).toBe(0);
  });
});
