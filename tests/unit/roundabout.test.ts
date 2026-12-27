// Roundabouts: that they are round, that the way through is ours alone, and that
// nobody can get stuck on one.

import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/world';
import { Track, type Ring } from '../../src/sim/track';
import { ROUNDABOUT, farSweep } from '../../src/sim/roundabout';
import { corneringDrift, NEUTRAL_INPUT, steerAuthority, stepRacer } from '../../src/sim/physics';
import { createRacer, knockDown } from '../../src/sim/racer';
import { TrafficSystem } from '../../src/sim/traffic';
import { makeRng } from '../../src/sim/mathx';
import { BIKE, TRACK } from '../../src/sim/config';
import { roundabout } from './roads';

const DT = 1 / 60;
const TURNS = [0, 1] as const;
const road = (turn: 0 | 1, radius = 20): { track: Track; ring: Ring } => {
  const track = new Track({ seed: 4, length: 1800, features: [roundabout(600, radius, turn)] });
  return { track, ring: track.rings[0]! };
};
const SEEDS = Array.from({ length: 36 }, (_, i) => Math.imul(i + 1, 2654435761) >>> 0);

describe('the shape of it', () => {
  it('is a circle, all the way round the part we use', () => {
    for (const turn of TURNS) {
      for (const radius of [19, 23]) {
        const { track, ring } = road(turn, radius);
        for (let s = ring.on + ROUNDABOUT.ease; s <= ring.off - ROUNDABOUT.ease; s += 1) {
          const p = track.sampleAt(s);
          expect(Math.hypot(p.x - ring.x, p.z - ring.z), `turn ${turn} at ${s}`).toBeCloseTo(radius, 0);
        }
      }
    }
  });

  it('has its middle dead ahead on the way in, and behind you on the way out', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      for (const [s, sign] of [[ring.enter - 30, 1], [ring.leave + 30, -1]] as const) {
        const p = track.sampleAt(s);
        const dx = ring.x - p.x;
        const dz = ring.z - p.z;
        const along = -Math.sin(p.heading) * dx - Math.cos(p.heading) * dz;
        const aside = Math.cos(p.heading) * dx - Math.sin(p.heading) * dz;
        expect(Math.sign(along)).toBe(sign);
        expect(Math.abs(aside), `turn ${turn}`).toBeLessThan(0.6);
      }
    }
  });

  it('goes out by the arm it says it does', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      const swung = track.headingAt(ring.leave + 5) - track.headingAt(ring.enter - 5);
      expect(swung).toBeCloseTo((turn * Math.PI) / 2, 2);
      const out = ring.arms.find((a) => a.use === 'out')!;
      const p = track.sampleAt(ring.leave + 40);
      const away = Math.hypot(p.x - ring.x, p.z - ring.z);
      expect(((p.x - ring.x) * out.x + (p.z - ring.z) * out.z) / away).toBeGreaterThan(0.995);
    }
  });

  it('is dead level', () => {
    const { track, ring } = road(0);
    for (let s = ring.enter - 40; s < ring.leave + 40; s += 5) {
      expect(track.sampleAt(s).y).toBeCloseTo(ring.y, 3);
    }
  });
});

describe('the way through', () => {
  it('narrows to our own half and widens again, with no step in it', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      expect(track.edgeAt(ring.enter - 120, -1)).toBe(TRACK.halfWidth);
      expect(track.edgeAt(ring.leave + 120, -1)).toBe(TRACK.halfWidth);
      expect(track.edgeAt(ring.feature.at, -1)).toBeCloseTo(ROUNDABOUT.inside, 6);
      for (let s = ring.enter - 90; s < ring.leave + 90; s++) {
        for (const side of [-1, 1]) {
          expect(Math.abs(track.edgeAt(s + 1, side) - track.edgeAt(s, side))).toBeLessThan(0.45);
          expect(Math.abs(track.limitAt(s + 1, side) - track.limitAt(s, side))).toBeLessThan(0.75);
        }
        // Never less than a couple of lanes to ride in.
        expect(track.edgeAt(s, 1) + track.edgeAt(s, -1)).toBeGreaterThan(8.9);
      }
    }
  });

  it('keeps our lanes on it, and the line', () => {
    const { track, ring } = road(1);
    for (let s = ring.enter - 90; s < ring.leave + 90; s += 2) {
      for (const lateral of [track.laneAt(2.25, s), track.laneAt(6.75, s), track.pace.lineAt(s)]) {
        expect(track.isOffRoad(lateral, s), `${lateral} at ${s}`).toBe(false);
      }
      expect(track.laneAt(6.75, s) - track.laneAt(2.25, s)).toBeGreaterThan(3.5);
    }
  });

  it('has a solid island on the left of it', () => {
    const { track, ring } = road(0);
    const at = ring.feature.at;
    expect(track.isOutOfBounds(-ROUNDABOUT.inside, at)).toBe(false);
    expect(track.isOutOfBounds(-ROUNDABOUT.inside - ROUNDABOUT.kerb - 0.1, at)).toBe(true);
    const r = createRacer({ id: 1, speed: 26, lateral: 0, s: ring.on + 4 });
    const events = [];
    for (let t = 0; t < 1; t += DT) events.push(...stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.4, steer: -1 }, DT));
    expect(events.some((e) => e.type === 'crash' && e.cause === 'barrier')).toBe(true);
  });

  it('gathers in somebody riding on the wrong side, without knocking them off', () => {
    for (const lateral of [-7, -4, -1, 2, 7]) {
      const { track, ring } = road(0);
      const r = createRacer({ id: 1, speed: 45, lateral, s: ring.enter - 90 });
      while (r.s < ring.enter - 1) {
        const steer = -corneringDrift(track.curvatureAt(r.s), r.speed) / (BIKE.steerSpeed * steerAuthority(r.speed));
        const was = r.lateral;
        stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.5, steer }, DT);
        expect(r.state, `from ${lateral}`).toBe('ride');
        expect(Math.abs(r.lateral - was)).toBeLessThan(0.45);
      }
      expect(track.isOffRoad(r.lateral, r.s), `from ${lateral}`).toBe(false);
    }
  });
});

describe('riding it', () => {
  const steerFor = (track: Track, r: { s: number; speed: number; lateral: number }): number => {
    const bend = track.curvatureAt(r.s) / track.stretch(r.s, r.lateral);
    const hold = -corneringDrift(bend, r.speed) / (BIKE.steerSpeed * steerAuthority(r.speed));
    return Math.max(-1, Math.min(1, hold + (track.pace.lineAt(r.s + r.speed * 0.15) - r.lateral) * 0.25));
  };

  it('can be done at the pace, by the line, without touching anything', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      const r = createRacer({ id: 1, speed: 60, lateral: 4, s: ring.enter - 200 });
      const events = [];
      for (let t = 0; t < 40 && r.s < ring.leave + 100; t += DT) {
        const want = track.pace.speedAt(r.s + r.speed * 0.1);
        const slow = r.speed > want;
        events.push(...stepRacer(r, track, {
          ...NEUTRAL_INPUT, steer: steerFor(track, r), throttle: slow ? 0 : 1, brake: slow ? Math.min(1, (r.speed - want) / 3) : 0,
        }, DT));
      }
      expect(r.s).toBeGreaterThan(ring.leave + 99);
      expect(events.filter((e) => e.type === 'crash' || e.type === 'scrape'), `turn ${turn}`).toEqual([]);
    }
  });

  it('lets a rider steer off either side of it, anywhere on it', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      for (let s = ring.enter - 80; s < ring.leave + 80; s += 7) {
        for (const side of [-1, 1]) {
          const r = createRacer({ id: 1, speed: 0, lateral: side * track.limitAt(s, side) + side * 0.4, s });
          for (let t = 0; t < 4; t += DT) {
            const steer = Math.max(-1, Math.min(1, (track.laneAt(4.5, r.s) - r.lateral) * 0.2));
            stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: r.speed > 12 ? 0 : 1, steer }, DT);
          }
          const where = `${side > 0 ? 'right' : 'left'} at ${s}, turning ${turn}`;
          expect(r.state, where).toBe('ride');
          expect(r.s, where).toBeGreaterThan(s + 12);
          expect(track.isOffRoad(r.lateral, r.s), where).toBe(false);
        }
      }
    }
  });

  it('puts anybody who falls off back on the ring', () => {
    const { track, ring } = road(1);
    for (let s = ring.enter - 40; s < ring.leave + 40; s += 9) {
      for (const lateral of [-2, 4, 12]) {
        const r = createRacer({ id: 1, kind: 'player', speed: 28, lateral, s });
        knockDown(r, 1);
        for (let t = 0; t < 12 && r.state === 'down'; t += DT) stepRacer(r, track, NEUTRAL_INPUT, DT);
        expect(r.state).toBe('ride');
        expect(track.isOffRoad(r.lateral, r.s), `${lateral} at ${s}`).toBe(false);
      }
    }
  });
});

describe('the other half of the road', () => {
  it('goes round the far side, and we do not meet it', () => {
    const { track, ring } = road(0);
    const traffic = new TrafficSystem(track, makeRng(5), { density: 0.1 });
    traffic.cars.forEach((car, i) => Object.assign(car, {
      active: true, dir: -1, laneIndex: i % 2, speed: 20, cruise: 20, s: ring.leave + 60 + i * 30, swerve: 0,
    }));
    let far = 0;
    let through = 0;
    for (let t = 0; t < 25; t += DT) {
      const before = traffic.cars.map((c) => c.s);
      traffic.step(DT, ring.feature.at, t);
      traffic.cars.forEach((car, i) => {
        if (car.s < ring.enter && before[i]! >= ring.enter) through++;
        if (!traffic.isElsewhere(car)) return;
        far++;
        const p = track.oncoming(car.s, car.lateral)!;
        const out = Math.hypot(p.x - ring.x, p.z - ring.z);
        // On the tarmac: outside the island, inside the outer kerb or on an arm.
        expect(out).toBeGreaterThan(ring.radius - ROUNDABOUT.inside);
        // And nowhere near where anybody racing could be.
        const route = track.toWorld(car.s, track.laneAt(4.5, car.s));
        if (car.s > ring.on && car.s < ring.off) {
          expect(Math.hypot(p.x - route.x, p.z - route.z)).toBeGreaterThan(8);
        }
      });
    }
    expect(far).toBeGreaterThan(100);
    expect(through).toBeGreaterThanOrEqual(3);
  });

  it('drives there without a jump, at the speed it says it is doing', () => {
    for (const turn of TURNS) {
      const { track, ring } = road(turn);
      for (const lane of [-2.25, -6.75]) {
        const at = (s: number) => {
          const lateral = track.laneAt(lane, s);
          const p = track.oncoming(s, lateral);
          if (p) return p;
          const q = track.toWorld(s, lateral);
          return { ...q, heading: q.heading + Math.PI };
        };
        for (let s = ring.leave + 15; s > ring.enter - 15; s -= 0.5) {
          const a = at(s);
          const b = at(s - 0.5);
          const moved = Math.hypot(b.x - a.x, b.z - a.z);
          const asked = 0.5 * track.stretchAgainst(s, track.laneAt(lane, s));
          expect(moved, `turn ${turn} lane ${lane} at ${s}`).toBeGreaterThan(asked * 0.6 - 0.1);
          expect(moved, `turn ${turn} lane ${lane} at ${s}`).toBeLessThan(asked * 1.4 + 0.4);
          // Pointing the way it is going.
          const ahead = (-Math.sin(a.heading) * (b.x - a.x) - Math.cos(a.heading) * (b.z - a.z)) / moved;
          expect(ahead, `turn ${turn} lane ${lane} at ${s}`).toBeGreaterThan(0.9);
        }
      }
    }
  });

  it('has further to go the sooner we get out', () => {
    expect(farSweep(1, 0)).toBeGreaterThan(farSweep(1, 1));
  });
});

describe('roundabouts in a race', () => {
  const worlds = SEEDS.map((seed) => new World({ seed }));
  const rings = worlds.flatMap((w) => w.track.rings.map((ring) => ({ w, ring })));

  it('turn up often enough to be worth building', () => {
    expect(rings.length / worlds.length).toBeGreaterThan(0.9);
  });

  it('have three arms or four, two of them ours, and none across the race', () => {
    for (const { w, ring } of rings) {
      expect(ring.arms.filter((a) => a.use === 'in')).toHaveLength(1);
      expect(ring.arms.filter((a) => a.use === 'out')).toHaveLength(1);
      expect(ring.arms.length).toBeGreaterThanOrEqual(3);
      for (const arm of ring.arms) {
        if (arm.use !== 'closed') continue;
        for (let out = 50; out < arm.length; out += 20) {
          const x = ring.x + arm.x * out;
          const z = ring.z + arm.z * out;
          for (let s = 0; s < w.track.length; s += 16) {
            if (s > ring.feature.from - 60 && s < ring.feature.to + 60) continue;
            const p = w.track.sampleAt(s);
            expect(Math.hypot(p.x - x, p.z - z)).toBeGreaterThan(40);
          }
        }
      }
    }
  });

  it('have nothing growing on them, nor anything to collect on the island', () => {
    for (const { w, ring } of rings) {
      for (const o of w.obstacles) {
        const p = w.track.toWorld(o.s, o.lateral);
        expect(Math.hypot(p.x - ring.x, p.z - ring.z)).toBeGreaterThan(ring.radius + TRACK.halfWidth + 4);
      }
      for (const item of w.pickups) {
        if (w.track.ringAt(item.s)) expect(w.track.isOffRoad(item.lateral, item.s)).toBe(false);
      }
    }
  });

  it('have a crossing on each side in town, and nobody strolling across the ring', () => {
    for (const { w, ring } of rings) {
      if (ring.feature.biome !== 'city' && ring.feature.biome !== 'village') continue;
      const near = w.crossings.filter((c) => c.s > ring.enter - 90 && c.s < ring.leave + 90);
      expect(near.length).toBeGreaterThanOrEqual(2);
      for (const c of near) expect(w.track.ringAt(c.s)).toBeNull();
      for (const p of w.pedestrians) {
        if (p.kind === 'walker') expect(w.track.ringAt(p.s)).toBeNull();
      }
    }
  });
});
