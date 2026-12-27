// The last thing you see: yourself, from the road and then from the air.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { AFTERMATH, Aftermath, slowness } from '../../src/render/aftermath';

const EYE = new THREE.Vector3(0, 2.4, 6);
const BIKE = new THREE.Vector3(3, 0.4, -14);
const anywhere = (): boolean => true;

/** Film a fall that goes on down the road and then lies there. */
function film({ dt = 1 / 60, still = 2.4, long = 11 }: { dt?: number; still?: number; long?: number } = {}) {
  const shot = new Aftermath(EYE);
  const frames: { t: number; at: THREE.Vector3; look: THREE.Vector3; body: THREE.Vector3; stage: string }[] = [];
  for (let t = dt; t < long; t += dt) {
    const gone = Math.min(1, t / still);
    const body = new THREE.Vector3(0, 0.25 + Math.sin(gone * Math.PI) * 1.8, -10 * gone);
    const { at, look } = shot.film({ body, bike: BIKE, isOpen: anywhere }, dt);
    frames.push({ t, at: at.clone(), look: look.clone(), body, stage: shot.stage });
  }
  return frames;
}
const during = (frames: ReturnType<typeof film>, from: number, to: number) => frames.filter((f) => f.t >= from && f.t < to);
const flat = (a: THREE.Vector3, b: THREE.Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

describe('the shot of somebody who has been beaten', () => {
  it('starts from where the camera was, and goes there without a jump', () => {
    const frames = film();
    expect(frames[0]!.at.distanceTo(EYE)).toBeLessThan(0.3);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.at.distanceTo(frames[i - 1]!.at), `at ${frames[i]!.t}`).toBeLessThan(0.45);
    }
  });

  it('keeps its distance until they have stopped', () => {
    for (const still of [1.8, 2.4, 3.6]) {
      for (const { at, body } of during(film({ still }), 1, still)) expect(at.distanceTo(body), `${still}`).toBeGreaterThan(2.8);
    }
  });

  it('gets down on the road beside them, with the bike behind', () => {
    for (const still of [1.8, 2.4, 3.6]) {
      const lying = still + AFTERMATH.down;
      for (const { at, body, stage } of during(film({ still }), lying + 0.15, lying + 0.35)) {
        expect(stage).toBe('lying');
        expect(at.y - body.y).toBeLessThan(0.7);
        expect(at.y).toBeGreaterThan(0.3);
        expect(flat(at, body)).toBeGreaterThan(1.6);
        expect(flat(at, body)).toBeLessThan(3.6);
        // Over them, from here, is the bike.
        const over = Math.atan2(BIKE.x - at.x, BIKE.z - at.z) - Math.atan2(body.x - at.x, body.z - at.z);
        expect(Math.abs(Math.atan2(Math.sin(over), Math.cos(over)))).toBeLessThan(0.5);
      }
    }
  });

  it('then goes up and up until it is looking straight down at them', () => {
    const rising = during(film(), 2.4 + AFTERMATH.rise + 0.2, 2.4 + AFTERMATH.seconds);
    for (let i = 1; i < rising.length; i++) expect(rising[i]!.at.y).toBeGreaterThan(rising[i - 1]!.at.y - 0.001);
    const { at, look, body } = rising.at(-1)!;
    expect(at.y).toBeGreaterThan(9);
    expect(flat(at, body)).toBeLessThan(at.y * 0.12);
    expect(look.distanceTo(body)).toBeLessThan(0.5);
  });

  it('says so on the way up, and makes way for the board at the top', () => {
    const frames = film();
    const first = (stage: string): number => frames.find((f) => f.stage === stage)!.t;
    expect(first('lying')).toBeGreaterThanOrEqual(2.3);
    expect(first('said')).toBeGreaterThan(first('lying') + AFTERMATH.down);
    expect(first('over')).toBeGreaterThan(first('said') + 2);
    expect(first('over')).toBeLessThan(AFTERMATH.latest + AFTERMATH.seconds);
  });

  it('does not wait for ever for somebody who will not lie still', () => {
    const shot = new Aftermath(EYE);
    let t = 0;
    for (; shot.stage !== 'over' && t < 30; t += 1 / 60) {
      shot.film({ body: new THREE.Vector3(Math.sin(t * 9) * 3, 0.3, -t * 8), bike: BIKE, isOpen: anywhere }, 1 / 60);
    }
    expect(t).toBeLessThan(AFTERMATH.latest + AFTERMATH.seconds + 0.1);
  });

  it('goes on turning over them for as long as anybody stays', () => {
    const shot = new Aftermath(EYE);
    const body = new THREE.Vector3(0, 0.2, -10);
    const at: number[] = [];
    for (let t = 0; t < 40; t += 1 / 30) {
      const f = shot.film({ body, bike: BIKE, isOpen: anywhere }, 1 / 30);
      expect(Number.isFinite(f.at.x + f.at.y + f.at.z)).toBe(true);
      expect(f.at.y).toBeLessThan(20);
      at.push(Math.atan2(f.at.x - body.x, f.at.z - body.z));
    }
    expect(at.at(-1)).not.toBeCloseTo(at.at(-200)!, 2);
  });

  it('stays on this side of the rail', () => {
    // They are up against it, and the bike is on the road: the usual place is over it.
    const open = (x: number): boolean => x < 0.8 && x > -9;
    const shot = new Aftermath(new THREE.Vector3(-1, 2.4, 6));
    const body = new THREE.Vector3(0.3, 0.25, -3);
    for (let t = 0; t < 4; t += 1 / 60) {
      const { at } = shot.film({ body, bike: new THREE.Vector3(-4, 0.4, -6), isOpen: open }, 1 / 60);
      if (t > 1.6) expect(open(at.x), `${at.x}`).toBe(true);
    }
  });

  it('is the same film on any screen', () => {
    const [a, b] = [film({ dt: 1 / 60 }), film({ dt: 1 / 144 })].map((f) => during(f, 6, 6.02)[0]!);
    expect(a!.at.distanceTo(b!.at)).toBeLessThan(0.5);
  });
});

describe('how slowly it goes by', () => {
  it('is a third of the pace for the blow, and then as it was', () => {
    expect(slowness(0.2)).toBeLessThan(0.45);
    expect(slowness(0.9)).toBeLessThan(0.45);
    expect(slowness(2.5)).toBe(1);
    for (let t = 0; t < 8; t += 0.05) expect(slowness(t)).toBeGreaterThan(0.2);
  });
});
