// The last few seconds of a race, however it went.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Arrest, Flag, type Cast, type Ending } from '../../src/render/endings';
import { poseRiding, makeSkeleton, J, type RidingPose } from '../../src/render/rider';

const EYE = new THREE.Vector3(0.5, 2.3, 5.5);
/** Going away down the screen, as far along as they have got. */
const cast = (s: number, cop: THREE.Vector3 | null, open = (_x: number, _z: number) => true): Cast => ({
  body: new THREE.Vector3(0, 0.9, -s),
  bike: new THREE.Vector3(0, 0.5, -s),
  cop,
  isOpen: open,
  ahead: (along, across, up, out) => out.set(across, up, -s - along),
});

function film(ending: Ending, of: (t: number) => Cast, dt = 1 / 60) {
  const frames: { t: number; at: THREE.Vector3; look: THREE.Vector3; body: THREE.Vector3; stage: string; pace: number }[] = [];
  for (let t = dt; t < 9; t += dt) {
    const who = of(t);
    const { at, look } = ending.film(who, dt);
    frames.push({ t, at: at.clone(), look: look.clone(), body: who.body, stage: ending.stage, pace: ending.pace });
  }
  return frames;
}
const flag = () => film(new Flag(EYE), (t) => cast(Math.min(40, t * 14), null));
const COP = new THREE.Vector3(1.9, 0.5, 3.2);
const arrest = (open?: (x: number, z: number) => boolean) => film(new Arrest(EYE), () => cast(0, COP, open));

describe.each([['the flag', flag], ['an arrest', () => arrest()]])('%s', (_, run) => {
  const frames = run();

  it('is one shot, without a jump in it', () => {
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.at.distanceTo(frames[i - 1]!.at), `at ${frames[i]!.t.toFixed(2)}`).toBeLessThan(0.7);
    }
  });

  it('has them in the middle of the picture, and never from under the road', () => {
    for (const { at, look, body, t } of frames) {
      expect(at.y).toBeGreaterThan(0.35);
      const off = look.clone().sub(at).angleTo(body.clone().sub(at)) * 57.3;
      if (t > 1) expect(off, `at ${t.toFixed(2)}`).toBeLessThan(24);
      expect(at.distanceTo(body)).toBeGreaterThan(1.6);
    }
  });

  it('says what there is to say, and then makes way for the board, in good time', () => {
    const first = (stage: string): number => frames.find((f) => f.stage === stage)!.t;
    expect(first('said')).toBeGreaterThan(1);
    expect(first('over')).toBeGreaterThan(first('said') + 1.5);
    expect(first('over')).toBeLessThan(7);
  });
});

describe('crossing the line', () => {
  it('goes there from wherever the camera was', () => {
    expect(flag()[0]!.at.distanceTo(EYE)).toBeLessThan(0.4);
  });

  it('is in slow motion, from in front, with where they came from behind them', () => {
    const frames = flag();
    for (const { t, pace, at, body } of frames) {
      if (t > 0.3 && t < 2.5) expect(pace).toBeLessThan(0.4);
      if (t > 1.4 && t < 4) expect(at.z).toBeLessThan(body.z - 3);
    }
  });
});

describe('being arrested', () => {
  it('is over the shoulder of the patrol first, and then round the both of them', () => {
    const frames = arrest();
    const early = frames.find((f) => f.t > 1.6)!;
    // Further from the one on the ground than the patrol is, and on the same side.
    expect(early.at.distanceTo(early.body)).toBeGreaterThan(COP.distanceTo(early.body) + 0.8);
    expect(early.at.y).toBeLessThan(1.6);
    const [a, b] = [early, frames.find((f) => f.t > 5)!].map((f) => Math.atan2(f.at.x, f.at.z));
    expect(Math.abs(Math.atan2(Math.sin(a! - b!), Math.cos(a! - b!)))).toBeGreaterThan(0.5);
  });

  it('is the same shot on a road that is somewhere else altogether', () => {
    const up = (y: number) => film(new Arrest(EYE), () => {
      const c = cast(0, COP.clone());
      for (const v of [c.body, c.bike, c.cop!]) v.y += y;
      return c;
    }).map((f) => f.at.y - f.body.y);
    const [low, high] = [up(-14), up(23)];
    low.forEach((h, i) => expect(h).toBeCloseTo(high[i]!, 5));
    expect(Math.max(...low)).toBeLessThan(1);
  });

  it('is done without them if they have gone, and on this side of the rail', () => {
    const alone = film(new Arrest(EYE), () => cast(0, null));
    for (const f of alone) expect(Number.isFinite(f.at.x + f.at.y + f.at.z)).toBe(true);
    const near = arrest((x) => x < 4);
    for (const f of near) if (f.t > 1.5) expect(f.at.x).toBeLessThan(4.3);
  });
});

describe('what they do with their arms', () => {
  const riding: RidingPose = { tuck: 0.8, lean: 0, brake: 0, swingDir: 0, swing: 0 };
  const hands = (p: Partial<RidingPose>) => {
    const s = poseRiding(makeSkeleton(), { ...riding, ...p });
    return { left: s[J.handL]!, right: s[J.handR]!, chest: s[J.chest]!, shoulder: s[J.shoulderR]! };
  };

  it('keeps hold of the bars', () => {
    const { left, right } = hands({});
    expect(Math.abs(right.x - left.x)).toBeLessThan(0.95);
  });

  it('is to spread them wide for having won', () => {
    const { left, right, shoulder, chest } = hands({ arms: 1 });
    expect(right.x - left.x).toBeGreaterThan(1.25);
    expect(right.y).toBeGreaterThan(shoulder.y - 0.12);
    // Sat up to do it, with nobody watching the road.
    expect(chest.y).toBeGreaterThan(hands({}).chest.y + 0.03);
  });

  it('is to put them up for the police', () => {
    const { left, right, shoulder } = hands({ arms: 1, raised: 1 });
    expect(Math.min(left.y, right.y)).toBeGreaterThan(shoulder.y + 0.25);
    expect(right.x - left.x).toBeLessThan(1.3);
  });

  it('gets there and back without a jump', () => {
    let was = hands({ arms: 0 }).right.clone();
    for (let k = 0; k <= 1; k += 0.02) {
      const now = hands({ arms: k }).right.clone();
      expect(now.distanceTo(was)).toBeLessThan(0.06);
      was = now;
    }
  });
});
