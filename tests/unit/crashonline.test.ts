// One crash, seen from both ends of a wire.
//
// A guest rides their own bike and the host believes them, so for as long as it
// takes a frame to cross, each is hearing how things were rather than how they
// are. A crash used to fall down that gap: whichever end called it, the other's
// next frame said "still riding" and called it off again.

import { describe, expect, it } from 'vitest';
import { knockDown } from '../../src/sim/racer';
import { DT, input, Pair } from './pair';

describe.each([[2, '33 ms'], [6, '100 ms'], [14, '233 ms']])('a guest knocked off, %s ticks away', (lag) => {
  it('goes down once, on both screens, when the host calls it', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    const seen = pair.watch(12, () => knockDown(pair.there, 1));
    // Down, and up. Not down, up, down, up.
    expect(seen.here).toBe(2);
    expect(seen.there).toBe(2);
    expect(seen.longest).toBeGreaterThan(2);
    expect(seen.back).toBeGreaterThan(0);
    expect(seen.back).toBeLessThan(9);
  });

  it('goes down once when it was the guest who saw it first', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    const seen = pair.watch(12, () => knockDown(pair.here, 0.8));
    expect(seen.here).toBe(2);
    expect(seen.there).toBe(2);
    expect(seen.longest).toBeGreaterThan(2);
    expect(seen.back).toBeGreaterThan(0);
    expect(seen.back).toBeLessThan(9);
  });

  it('leaves the two in the same place, and the bike under the rider\'s control', () => {
    const pair = new Pair(lag);
    for (let i = 0; i < 60; i++) pair.step();
    pair.watch(9, () => knockDown(pair.there, 1));
    expect(pair.here.state).toBe('ride');
    const from = pair.here.s;
    for (let i = 0; i < 120; i++) pair.step();
    expect(pair.here.s).toBeGreaterThan(from + 25);
    expect(Math.abs(pair.here.s - pair.there.s)).toBeLessThan(pair.here.speed * (lag * DT * 2 + 0.2) + 4);
  });
});

describe('a guest whose host never tells them', () => {
  it('is not left lying there', () => {
    const pair = new Pair(4);
    for (let i = 0; i < 30; i++) pair.step();
    knockDown(pair.here, 1);
    // Nothing more arrives, so their own simulation has to see it through.
    let up = -1;
    for (let i = 0; i < 60 * 10 && up < 0; i++) {
      pair.guest.step(DT, input());
      if (pair.here.state === 'ride') up = i * DT;
    }
    expect(up).toBeGreaterThan(1);
    expect(up).toBeLessThan(8);
  });
});
