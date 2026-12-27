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

  it('happens to one that cannot be ridden on at all', () => {
    const frames = after(1000 / 14, 2000)!;
    expect(frames).not.toBeNull();
    expect(frames / 14).toBeGreaterThan(4);
    expect(frames / 14).toBeLessThan(20);
  });
});
