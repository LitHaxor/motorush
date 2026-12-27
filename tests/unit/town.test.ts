// Towns are only drawn, so nothing in the simulation stops one being built in
// the road. These do: whatever is put up, parked or sat down has to be somewhere
// no bike can get to, and off the strip of pavement that people walk on.

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CITY, TRACK } from '../../src/sim/config';
import { makeRng } from '../../src/sim/mathx';
import { Track } from '../../src/sim/track';
import { World } from '../../src/sim/world';
import { buildGround } from '../../src/render/ground';
import type { Bucket, Yard } from '../../src/render/city/builder';
import { Bustle } from '../../src/render/city/bustle';
import { buildCity } from '../../src/render/city/city';
import { cityQuarters, DISTRICTS, VILLAGES, villageQuarters } from '../../src/render/city/districts';
import type { Field } from '../../src/render/city/field';
import { Kerbs, LIFT } from '../../src/render/city/kerbs';
import { Cover, overlap, Plots } from '../../src/render/city/plots';
import { buildVillage } from '../../src/render/city/village';
import { corner } from './roads';

interface Put { name: string; x: number; y: number; z: number }

/** Everything a seed's towns are made of, written down instead of drawn. */
function survey(seed: number) {
  const world = new World({ seed });
  const { track, biomes } = world;
  const things: Put[] = [];
  const field = { add: (name: string, x: number, y: number, z: number) => things.push({ name, x, y, z }) } as unknown as Field;
  const plots = new Plots(track);
  const yard: Yard = {
    field, people: [], cars: [], glows: [], lamps: [], murmur: [], smoke: [], plants: [], toSun: new THREE.Vector3(0, 1, 0), tall: 0,
    free: (x, z) => plots.free(x, z),
  };
  const kerbs = new Kerbs(track, biomes);
  const ground = buildGround(track, biomes, null);
  const bustle = new Bustle(track);
  const buckets: Bucket[] = [];
  const rng = makeRng(seed);
  const cities = cityQuarters(biomes, seed);
  for (const q of cities) {
    buildCity({ track, ground, kerbs, plots, yard, bustle, buckets, crossings: world.crossings, night: 1, rng, cars: { has: () => true } }, q);
  }
  const villages = villageQuarters(biomes, seed);
  for (const q of villages) buildVillage({ track, ground, kerbs, plots, cover: new Cover(), yard, bustle, buckets, night: 1, rng }, q);

  /** Where a point is by the road: how far along, and how far out from the tarmac. */
  const where = (x: number, z: number): { s: number; lateral: number; out: number } => {
    let best = Infinity;
    let s = 0;
    for (let i = 0; i < track.count; i++) {
      const d = (track.xs[i]! - x) ** 2 + (track.zs[i]! - z) ** 2;
      if (d < best) {
        best = d;
        s = i * track.step;
      }
    }
    const p = track.sampleAt(s);
    s += -(x - p.x) * Math.sin(p.heading) - (z - p.z) * Math.cos(p.heading);
    const q = track.sampleAt(s);
    const lateral = (x - q.x) * Math.cos(q.heading) - (z - q.z) * Math.sin(q.heading);
    return { s, lateral, out: Math.abs(lateral) - track.edgeAt(s, lateral) };
  };
  return { world, track, things, yard, plots, kerbs, bustle, buckets, cities, villages, where };
}

/** Set into the road, or hung over it out of anybody's reach. */
const NOT_IN_THE_WAY = new Set(['manhole', 'bulbs']);
const SEEDS = [7, 29, 46, 59, 81];
const surveys = new Map(SEEDS.map((s) => [s, survey(s)]));

describe('what sort of town each one is', () => {
  const all = Array.from({ length: 80 }, (_, seed) => new World({ seed }).biomes).map((b, seed) => ({
    cities: cityQuarters(b, seed), villages: villageQuarters(b, seed), b,
  }));

  it('has a use for every kind there is', () => {
    expect(new Set(all.flatMap((a) => a.cities.map((c) => c.kind)))).toEqual(new Set(DISTRICTS));
    expect(new Set(all.flatMap((a) => a.villages.map((c) => c.kind)))).toEqual(new Set(VILLAGES));
  });

  it('never has two of a kind in a row', () => {
    for (const { cities, villages } of all) {
      for (const list of [cities, villages]) {
        for (let i = 1; i < list.length; i++) expect(list[i]!.kind).not.toBe(list[i - 1]!.kind);
      }
    }
  });

  it('covers each city from end to end, however many quarters it has', () => {
    for (const { cities, b } of all) {
      for (const city of b.filter((s) => s.kind === 'city')) {
        const own = cities.filter((c) => c.from >= city.from && c.to <= city.to);
        expect(own[0]!.from).toBe(city.from);
        expect(own.at(-1)!.to).toBe(city.to);
        for (let i = 1; i < own.length; i++) expect(own[i]!.from).toBe(own[i - 1]!.to);
      }
    }
  });
});

describe.each(SEEDS)('the towns of seed %i', (seed) => {
  const { things, yard, buckets, cities, bustle, track, where } = surveys.get(seed)!;

  it('puts nothing where a bike can be ridden', () => {
    const solid = [
      ...things.filter((t) => !NOT_IN_THE_WAY.has(t.name)),
      ...yard.people.map((p) => ({ ...p, name: 'somebody' })),
      ...yard.cars.map((c) => ({ ...c, name: c.name as string })),
      ...yard.plants.map((p) => ({ name: 'a plant', x: p.at.x, y: p.at.y, z: p.at.z })),
    ];
    expect(solid.length).toBeGreaterThan(500);
    for (const t of solid) {
      const { s, lateral, out } = where(t.x, t.z);
      // An island in town is built on; otherwise it has to be beyond the shoulder.
      const onIsland = Math.abs(lateral) < track.medianAt(s) - 0.3;
      expect(onIsland || out > TRACK.shoulder + 0.05, `${t.name} at s=${s.toFixed(0)}, ${out.toFixed(2)} from the tarmac`).toBe(true);
      // Nor on a roundabout, or a street that is closed for the race.
      expect(track.clearanceAt(t.x, t.z), `${t.name} on another road at s=${s.toFixed(0)}`).toBeGreaterThan(0.3);
    }
  });

  it('keeps its walls off the pavement', () => {
    for (const { walls } of buckets) {
      if (!walls.count) continue;
      const at = walls.geometry().getAttribute('position');
      for (let i = 0; i < at.count; i += 4) {
        const { s, lateral, out } = where(at.getX(i), at.getZ(i));
        const inTown = cities.some((c) => s > c.from && s < c.to);
        const onIsland = Math.abs(lateral) < track.medianAt(s) - CITY.islandPavement + 0.4;
        expect(onIsland || out > (inTown ? CITY.walkway[1] : TRACK.shoulder + 0.5) - 0.8, `a wall ${out.toFixed(2)} from the tarmac at ${s.toFixed(0)}`).toBe(true);
        expect(track.clearanceAt(at.getX(i), at.getZ(i)), `a wall on another road at ${s.toFixed(0)}`).toBeGreaterThan(2);
      }
    }
  });

  it('leaves the pavement clear to walk along', () => {
    for (const t of things) {
      const { s, out } = where(t.x, t.z);
      if (NOT_IN_THE_WAY.has(t.name) || !cities.some((c) => s > c.from + 1 && s < c.to - 1)) continue;
      if (t.y > track.sampleAt(s).y + 2.4) continue;
      // Bollards and lights at the mouth of a side street stand on its own kerb.
      if (['bollard', 'steelbollard', 'trafficlight', 'signpost'].includes(t.name)) continue;
      expect(out > CITY.walkway[0] - 0.05 && out < CITY.walkway[1] - 0.1, `${t.name} in the way at s=${s.toFixed(0)}, ${out.toFixed(2)} out`).toBe(false);
    }
  });

  it('keeps those out for a walk on the pavement', () => {
    for (const w of bustle.walkers) {
      expect(w.out).toBeGreaterThan(TRACK.shoulder + 0.5);
      if (cities.some((c) => w.s > c.from && w.s < c.to)) expect(w.out).toBeLessThan(CITY.buildingSetback);
    }
  });

  it('lights every street, a lamp at least every thirty metres', () => {
    for (const city of cities) {
      const lit = yard.lamps.map((l) => where(l.x, l.z).s).filter((s) => s > city.from - 5 && s < city.to + 5).sort((a, b) => a - b);
      expect(lit[0]! - city.from).toBeLessThan(30);
      for (let i = 1; i < lit.length; i++) {
        // A roundabout has no kerb of ours to stand one on.
        if (track.rings.some((r) => r.enter < lit[i]! && r.leave > lit[i - 1]!)) continue;
        expect(lit[i]! - lit[i - 1]!).toBeLessThan(30);
      }
    }
  });

  it('has people in it', () => {
    if (!cities.length) return;
    const long = cities.reduce((a, c) => a + c.to - c.from, 0);
    expect((yard.people.length + bustle.walkers.length) / (long / 100)).toBeGreaterThan(20);
    expect(yard.murmur.length).toBeGreaterThan(0);
  });
});

describe('where other roads come in', () => {
  const sites = [...surveys.values()].flatMap((v) => v.track.sites
    .filter((site) => v.cities.some((c) => site.feature.at > c.from && site.feature.at < c.to)).map((site) => ({ ...v, site })));

  it('has some to look at', () => {
    expect(sites.some(({ site }) => 'radius' in site)).toBe(true);
    expect(sites.some(({ site }) => !('radius' in site))).toBe(true);
  });

  it('builds round them, and down every street that is closed for the day', () => {
    for (const { site, buckets } of sites) {
      const near: { along: number; aside: number }[][] = site.arms.map(() => []);
      for (const { walls } of buckets) {
        if (!walls.count) continue;
        const at = walls.geometry().getAttribute('position');
        for (let i = 0; i < at.count; i += 4) {
          const [dx, dz] = [at.getX(i) - site.x, at.getZ(i) - site.z];
          site.arms.forEach((arm, k) => near[k]!.push({ along: dx * arm.x + dz * arm.z, aside: dx * arm.z - dz * arm.x }));
        }
      }
      site.arms.forEach((arm, k) => {
        if (arm.use !== 'closed') return;
        for (const hand of [-1, 1]) {
          const row = near[k]!.filter((p) => p.along > site.reach && p.along < 100 && p.aside * hand > 0 && p.aside * hand < 14);
          expect(row.length, `a row of buildings beside arm ${k} at ${site.feature.at.toFixed(0)}`).toBeGreaterThan(4);
        }
      });
    }
  });

  it('has somebody waiting to cross at the lights', () => {
    let waited = 0;
    for (const { world, track, yard, where, cities } of surveys.values()) {
      for (const { s: c } of world.crossings) {
        if (!track.junctionAt(c, 24) || !cities.some((q) => c > q.from + 20 && c < q.to - 20)) continue;
        const there = yard.people.filter((p) => {
          const { s, out } = where(p.x, p.z);
          return s > c - 1 && s < c + CITY.crossingLength + 1 && out < CITY.walkway[0];
        });
        if (there.length) waited++;
      }
    }
    expect(waited).toBeGreaterThan(0);
  });
});

describe('where the parked lane gives way', () => {
  it('is gone before every junction, roundabout and corner, and back after', () => {
    let seen = 0;
    for (const { kerbs, track, cities } of surveys.values()) {
      for (const f of track.features) {
        if (!cities.some((c) => f.from > c.from + 40 && f.to < c.to - 40)) continue;
        seen++;
        const arcs = f.arcs.length ? { from: f.arcs[0]!.from, to: f.arcs.at(-1)!.to } : { from: f.at - 14, to: f.at + 14 };
        for (const side of [-1, 1]) {
          if (f.cross && !f.cross.includes(side > 0 ? 1 : -1)) continue;
          for (let s = arcs.from; s <= arcs.to; s += 2) {
            if (f.kind === 'turn' && Math.abs(track.curvatureAt(s)) < 0.012) continue;
            expect(kerbs.open(side, s)).toBe(0);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('stands people on the pavement in town and on the road elsewhere', () => {
    const { kerbs, track, cities } = surveys.get(46)!;
    const [city] = cities;
    let s = city!.from + 60;
    while (kerbs.open(1, s) < 1 || kerbs.open(-1, s) < 1 || track.medianAt(s) > 0) s++;
    const edge = track.edgeAt(s);
    for (const side of [-1, 1]) {
      expect(kerbs.liftAt(s, side * (edge + CITY.walkway[0]))).toBeCloseTo(LIFT);
      expect(kerbs.liftAt(s, side * (edge + 5))).toBe(0);
    }
    expect(kerbs.liftAt(city!.from - 200, edge + 8)).toBe(0);
    // No step in it anywhere as somebody crosses over.
    let last = LIFT;
    for (let x = -edge - 9; x < edge + 9; x += 0.02) {
      const h = kerbs.liftAt(s, x);
      expect(Math.abs(h - last)).toBeLessThan(0.02);
      last = h;
    }
  });

  it('has every parked car in a bay that is all there', () => {
    for (const { kerbs, yard, where, cities } of surveys.values()) {
      for (const car of yard.cars) {
        const { s, lateral, out } = where(car.x, car.z);
        if (out > CITY.walkway[0] || !cities.some((c) => s > c.from && s < c.to)) continue;
        expect(kerbs.open(Math.sign(lateral), s)).toBe(1);
      }
    }
  });
});

describe('building it twice', () => {
  it('builds the same town', () => {
    const again = survey(46);
    const first = surveys.get(46)!;
    expect(again.things).toEqual(first.things);
    expect(again.yard.people).toEqual(first.yard.people);
    expect(again.buckets.map((b) => [b.walls.count, b.solid.count, b.signs.count])).toEqual(first.buckets.map((b) => [b.walls.count, b.solid.count, b.signs.count]));
  });
});

describe('who has built where', () => {
  const { track } = new World({ seed: 7 });

  it('knows how far it is to the road, from any side of it', () => {
    const plots = new Plots(track);
    for (const s of [300, 900, 2400]) {
      for (const out of [2, 9, 21]) {
        for (const side of [-1, 1]) {
          const p = track.toWorld(s, side * (track.edgeAt(s) + out));
          expect(Math.abs(plots.gap(p.x, p.z) - out)).toBeLessThan(0.5);
        }
      }
    }
  });

  it('sees the road after a corner as well as the one before it', () => {
    const bent = new Track({ seed: 4, length: 1500, features: [corner(700, 20, 1)] });
    const plots = new Plots(bent);
    // Inside the bend, forty metres short of it: well clear of this street, and
    // with its far end in the next.
    const at = bent.toWorld(664, -36);
    const plot = { x: at.x, z: at.z, hw: 26, hd: 7, yaw: at.heading + Math.PI / 2 };
    expect(plots.clear({ ...plot, hw: 4 }, CITY.buildingSetback)).toBe(true);
    expect(plots.clear(plot, CITY.buildingSetback)).toBe(false);
  });

  it('does not let two people have the same ground', () => {
    const plots = new Plots(track);
    const plot = { x: 5000, z: 5000, hw: 8, hd: 6, yaw: 0.4 };
    expect(plots.claim(plot)).toBe(true);
    expect(plots.claim({ ...plot, x: 5010 })).toBe(false);
    expect(plots.claim({ ...plot, x: 5040 })).toBe(true);
  });

  it('can tell turned boxes that miss from ones that only look as if they do', () => {
    const a = { x: 0, z: 0, hw: 10, hd: 1, yaw: 0 };
    // Its corner circle covers this, but the box itself does not.
    expect(overlap(a, { x: 0, z: 6, hw: 4, hd: 4, yaw: 0 })).toBe(false);
    expect(overlap(a, { x: 0, z: 6, hw: 4, hd: 4, yaw: Math.PI / 4 })).toBe(true);
  });

  it('remembers what has been paved', () => {
    const cover = new Cover();
    cover.mark(100, 100, 10, 4, Math.PI / 2);
    expect(cover.has(100, 104)).toBe(true);
    expect(cover.has(104, 100)).toBe(false);
  });
});
