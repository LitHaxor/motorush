import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Director, SHOTS } from '../../src/render/cinema';
import { World } from '../../src/sim/world';

const STEP = 1 / 60;

describe('filming a ride', () => {
  // A road with corners, a bridge, a roundabout and towns on it.
  const { track } = new World({ seed: 28 });

  /** Film a minute and a half of somebody riding it. */
  function film(speed: number) {
    const director = new Director(() => 0.37);
    const frames = [];
    let s = 300;
    for (let t = 0; t < 90; t += STEP) {
      s += speed * STEP;
      const rider = { s, lateral: 4 + Math.sin(t) * 2.5, speed, height: 0 };
      const { at, look, fov, cut } = director.film(rider, track, STEP);
      const p = track.toWorld(rider.s, rider.lateral);
      frames.push({ at: at.clone(), look: look.clone(), fov, cut, rider: new THREE.Vector3(p.x, p.y + 0.9, p.z), s, shot: director.shot });
    }
    return frames;
  }

  it('uses every shot it has, and never the same one twice running', () => {
    const cuts = film(48).filter((f) => f.cut);
    // All but the one that is for somebody coming off.
    expect(new Set(cuts.map((f) => f.shot)).size).toBe(SHOTS.length - 1);
    expect(cuts.map((f) => f.shot)).not.toContain('spill');
    cuts.forEach((f, i) => { if (i) expect(f.shot).not.toBe(cuts[i - 1]!.shot); });
  });

  it('starts a new scene at once, and keeps to the angles it is given for it', () => {
    const { track } = new World({ seed: 4 });
    const director = new Director(() => 0.4);
    const who = { s: 500, lateral: 4, speed: 50, height: 0 };
    for (let i = 0; i < 30; i++) director.film(who, track, 1 / 60);
    director.begin(['lead', 'drone']);
    expect(director.film(who, track, 1 / 60).cut).toBe(true);
    const seen = new Set<string>();
    for (let t = 0; t < 30; t += 1 / 60) {
      director.film(who, track, 1 / 60);
      seen.add(director.shot);
    }
    expect([...seen].sort()).toEqual(['drone', 'lead']);
  });

  it.each([48, 20])('always has the rider in the picture, at %i m/s', (speed) => {
    for (const f of film(speed)) {
      const facing = f.look.clone().sub(f.at).normalize();
      const toRider = f.rider.clone().sub(f.at);
      const away = THREE.MathUtils.radToDeg(facing.angleTo(toRider));
      // Half the height of the picture is the tightest it is.
      expect(away, `${f.shot} at ${f.s.toFixed(0)}`).toBeLessThan(f.fov * 0.62);
      expect(toRider.length()).toBeLessThan(75);
      expect(toRider.length()).toBeGreaterThan(1.2);
    }
  });

  it('stays over the road and out of it, where there is nothing to be inside of', () => {
    for (const f of film(48)) {
      const near = nearest(f.at, f.s);
      expect(f.at.y - near.y, f.shot).toBeGreaterThan(0.3);
      const edge = Math.max(track.limitAt(near.s, 1), track.limitAt(near.s, -1));
      if (f.at.y - near.y < 9) expect(near.gap, `${f.shot} at ${f.s.toFixed(0)}`).toBeLessThan(edge + 0.6);
    }
  });

  it('moves like a camera on a car or an arm, and jumps only at a cut', () => {
    const frames = film(48);
    frames.forEach((f, i) => {
      if (!i || f.cut) return;
      // No faster than something keeping pace with the bike could swing about.
      expect(f.at.distanceTo(frames[i - 1]!.at) / STEP, f.shot).toBeLessThan(48 * 2.2);
    });
  });

  function nearest(at: THREE.Vector3, s: number) {
    let best = { gap: Infinity, y: 0, s: 0 };
    for (let d = -70; d <= 90; d += 1) {
      const p = track.toWorld(s + d, 0);
      const gap = Math.hypot(p.x - at.x, p.z - at.z);
      if (gap < best.gap) best = { gap, y: p.y, s: s + d };
    }
    return best;
  }
});
