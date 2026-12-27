import { describe, it, expect } from 'vitest';
import { Struggling } from '../../src/render/struggling';

const after = (ms: number, frames: number, watch = new Struggling()) => {
  for (let i = 0; i < frames; i++) if (watch.frame(ms)) return i;
  return null;
};

describe('giving up on the full picture', () => {
  it('never happens to a machine that is only having a bad moment', () => {
    expect(after(1000 / 60, 20000)).toBeNull();
    // Nor one that runs at half speed for the whole race: slower, but playable,
    // and what it looks like was asked for.
    expect(after(1000 / 30, 20000)).toBeNull();
    const watch = new Struggling();
    for (let race = 0; race < 20; race++) {
      expect(after(400, 3, watch)).toBeNull();
      expect(after(1000 / 60, 300, watch)).toBeNull();
    }
  });

  it('is not decided by a slow load, or by a clock that ran backwards after one', () => {
    const watch = new Struggling();
    // The first frame after a long load is stamped from before it began.
    expect(watch.frame(-14000)).toBe(false);
    expect(after(1000 / 60, 60, watch)).toBeNull();
    // Loading, menus and results are not riding, and whatever they took is forgotten.
    for (let i = 0; i < 40; i++) {
      expect(after(250, 12, watch)).toBeNull();
      watch.rest();
    }
    expect(after(1000 / 60, 600, watch)).toBeNull();
  });

  it('happens to one that cannot be ridden on at all', () => {
    const frames = after(1000 / 14, 2000)!;
    expect(frames).not.toBeNull();
    expect(frames / 14).toBeGreaterThan(12);
    expect(frames / 14).toBeLessThan(30);
  });
});
