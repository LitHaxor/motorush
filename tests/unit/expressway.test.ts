// Expressways: room for three lanes, something solid between the two halves, and
// a way on and off that does not throw anybody at either.

import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/world';
import { Track } from '../../src/sim/track';
import { corneringDrift, NEUTRAL_INPUT, steerAuthority, stepRacer } from '../../src/sim/physics';
import { createRacer, knockDown } from '../../src/sim/racer';
import { TrafficSystem } from '../../src/sim/traffic';
import { makeRng } from '../../src/sim/mathx';
import { BIKE, TRACK, TRAFFIC } from '../../src/sim/config';
import { barrierSpan, expresswayLamps, expressways } from '../../src/render/expressway';

const DT = 1 / 60;
const FROM = 700;
const TO = 1500;
const MID = (FROM + TO) / 2;
const track = new Track({
  seed: 7, length: 2400, divided: [{ from: FROM, to: TO, fork: false, halfWidth: TRACK.medianHalfWidth, expressway: true }],
});
const worlds = Array.from({ length: 60 }, (_, i) => new World({ seed: Math.imul(i + 1, 2654435761) >>> 0 }));

/** Hold a line against whatever bend there is. */
const hold = (r: { s: number; speed: number; lateral: number }): number =>
  -corneringDrift(track.curvatureAt(r.s) / track.stretch(r.s, r.lateral), r.speed)
  / (BIKE.steerSpeed * steerAuthority(r.speed));

describe('where they are', () => {
  it('is in open country, in a good share of races, and long', () => {
    const found = worlds.flatMap((w) => w.divided.filter((d) => d.expressway).map((d) => ({ w, d })));
    expect(found.length / worlds.length).toBeGreaterThan(0.5);
    for (const { w, d } of found) {
      expect(d.fork).toBe(false);
      if (d.to < w.track.length) expect(d.to - d.from).toBeGreaterThanOrEqual(TRACK.medianLength[0]);
      for (const b of w.biomes) {
        if (!['city', 'village', 'paddy'].includes(b.kind)) continue;
        expect(b.to < d.from - 100 || b.from > d.to + 100, `seed ${w.seed}: ${b.kind}`).toBe(true);
      }
    }
  });

  it('has nothing to pick up inside the barrier', () => {
    for (const w of worlds) {
      for (const p of w.pickups) expect(w.track.isBlocked(p.lateral, p.s)).toBe(false);
    }
  });
});

describe('the road across', () => {
  it('has three lanes each way, side by side, all of them good tarmac', () => {
    for (const side of [-1, 1]) {
      const lanes = [2.25, 6.75, 11.25].map((l) => Math.abs(track.laneAt(side * l, MID)));
      expect(lanes[1]! - lanes[0]!).toBeGreaterThan(3.8);
      expect(lanes[2]! - lanes[1]!).toBeGreaterThan(3.8);
      for (const l of lanes) expect(track.isOffRoad(side * l, MID)).toBe(false);
      expect(lanes[2]!).toBeLessThan(track.edgeAt(MID, side) - 1.5);
    }
    // And is just the road it was, either side of it.
    expect(track.laneAt(6.75, FROM - 400)).toBeCloseTo(6.75, 9);
    expect(track.laneAt(11.25, FROM - 400)).toBeCloseTo(6.75, 9);
    expect(track.edgeAt(FROM - 400)).toBe(TRACK.halfWidth);
  });

  it('has a hard shoulder you can ride on, then gravel, then a rail', () => {
    const edge = track.edgeAt(MID);
    expect(track.isOffRoad(edge + 2, MID)).toBe(false);
    expect(track.isOffRoad(edge + 3.5, MID)).toBe(true);
    expect(track.isOutOfBounds(edge + 3.5, MID)).toBe(false);
    expect(track.isOutOfBounds(edge + 5, MID)).toBe(true);
  });

  it('widens and narrows by inches', () => {
    for (let s = FROM - 200; s < TO + 200; s++) {
      for (const lane of [2.25, 6.75, 11.25]) {
        expect(Math.abs(track.laneAt(lane, s + 1) - track.laneAt(lane, s))).toBeLessThan(0.12);
      }
      expect(Math.abs(track.edgeAt(s + 1) - track.edgeAt(s))).toBeLessThan(0.12);
      expect(track.pace.lineAt(s)).toBeGreaterThan(track.medianAt(s) + 1);
    }
  });
});

describe('the barrier', () => {
  it('stops you at speed, from either side', () => {
    for (const side of [-1, 1]) {
      const r = createRacer({ id: 1, speed: 60, lateral: side * 4, s: MID });
      const events = [];
      for (let t = 0; t < 1; t += DT) events.push(...stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 1, steer: -side }, DT));
      expect(events.some((e) => e.type === 'crash' && e.cause === 'barrier')).toBe(true);
      // Still on the side they were on.
      expect(Math.sign(r.lateral)).toBe(side);
    }
  });

  it('is only a scrape at walking pace, and lets go when you steer away', () => {
    for (const side of [-1, 1]) {
      for (let s = FROM - 60; s < TO + 60; s += 40) {
        if (!track.barrierAt(s)) continue;
        const r = createRacer({ id: 1, speed: 8, lateral: side * 1, s });
        for (let t = 0; t < 1; t += DT) stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.15, steer: -side }, DT);
        expect(r.state, `at ${s}`).toBe('ride');
        const stuckAt = r.s;
        for (let t = 0; t < 1.6; t += DT) stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.6, steer: side * 0.5 }, DT);
        expect(r.state, `at ${s}`).toBe('ride');
        expect(r.s).toBeGreaterThan(stuckAt + 10);
        expect(Math.abs(r.lateral), `at ${s}`).toBeGreaterThan(2);
      }
    }
  });

  it('does not appear in front of somebody riding down the middle', () => {
    for (const lateral of [-1.5, -0.4, -0.01, 0, 0.3, 1.2]) {
      const r = createRacer({ id: 1, speed: 70, lateral, s: FROM - 200 });
      while (r.s < FROM + 100) {
        stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 1, steer: hold(r) }, DT);
        expect(r.state, `from ${lateral} at ${r.s}`).toBe('ride');
      }
    }
  });

  it('gives a rider who fell against it the carriageway that goes their way, whichever side they hit', () => {
    for (const side of [-1, 1]) {
      const r = createRacer({ id: 1, kind: 'player', speed: 50, lateral: side * 0.95, s: MID });
      knockDown(r, 1);
      for (let t = 0; t < 14 && r.state === 'down'; t += DT) stepRacer(r, track, NEUTRAL_INPUT, DT);
      expect(r.state).toBe('ride');
      expect(track.isBlocked(r.lateral, r.s)).toBe(false);
      expect(r.lateral).toBeGreaterThan(track.medianAt(r.s));
    }
  });
});

describe('traffic on it', () => {
  it('goes faster, and slows again to come off', () => {
    const traffic = new TrafficSystem(track, makeRng(3), { density: 0.1 });
    traffic.cars.length = 0;
    traffic.cars.push({
      id: 0, active: true, dir: 1, laneIndex: 3, s: FROM - 260, lateral: 6.75, speed: 25, cruise: 25, swerve: 0,
      swervePhase: 0, brake: 0, color: 0, type: { key: 'sedan', length: 4.5, width: 1.9, height: 1.4, weight: 1 },
    });
    const [car] = traffic.cars;
    const at: Record<string, number> = {};
    for (let t = 0; t < 70 && car!.s < TO + 260; t += DT) {
      traffic.step(DT, car!.s, t);
      if (car!.s < FROM - 200) at.before = car!.speed;
      if (Math.abs(car!.s - MID) < 5) at.on = car!.speed;
      if (car!.s > TO + 200) at.after = car!.speed;
    }
    expect(at.before).toBeCloseTo(25, 0);
    expect(at.on).toBeCloseTo(25 * TRAFFIC.express, 0);
    expect(at.after).toBeCloseTo(25, 0);
  });

  it('merges out of the third lane without running into the second', () => {
    const traffic = new TrafficSystem(track, makeRng(3), { density: 0.5 });
    traffic.cars.length = 6;
    traffic.cars.forEach((car, i) => Object.assign(car, {
      active: true, dir: 1, laneIndex: i % 2 ? 5 : 3, speed: 30, cruise: 22 + (i * 5) % 7, s: TO - 260 + i * 17, swerve: 0,
      type: { key: 'sedan', length: 4.5, width: 1.9, height: 1.4, weight: 1 },
    }));
    const was = traffic.cars.map((c) => c.s);
    for (let t = 0; t < 18; t += DT) {
      traffic.step(DT, traffic.cars[2]!.s, t);
      traffic.cars.forEach((a, i) => {
        // Slowing to let somebody in, not being put back a car's length for them.
        expect(a.s - was[i]!).toBeGreaterThan(-0.6);
        was[i] = a.s;
        for (const b of traffic.cars) {
          if (a === b || Math.abs(a.lateral - b.lateral) > 1.9) continue;
          expect(Math.abs(a.s - b.s)).toBeGreaterThan(4.4);
        }
      });
    }
  });
});

describe('what is built on it', () => {
  it('has a barrier for as long as there is one to hit', () => {
    const [d] = expressways(track);
    const span = barrierSpan(track, d!);
    expect(track.barrierAt(span.from)).toBe(true);
    expect(track.barrierAt(span.from - 2)).toBe(false);
    expect(track.barrierAt(span.to)).toBe(true);
    expect(track.barrierAt(span.to + 2)).toBe(false);
  });

  it('hangs its lamps over both carriageways', () => {
    const lamps = expresswayLamps(track);
    expect(lamps.length).toBeGreaterThan(20);
    for (const at of lamps) {
      let near = Infinity;
      let y = 0;
      for (let i = 0; i < track.count; i++) {
        const d = Math.hypot(track.xs[i]! - at.x, track.zs[i]! - at.z);
        if (d < near) { near = d; y = track.ys[i]!; }
      }
      expect(near).toBeGreaterThan(1.5);
      expect(near).toBeLessThan(4);
      expect(at.y - y).toBeGreaterThan(8);
    }
  });
});
