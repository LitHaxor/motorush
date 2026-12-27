import { describe, it, expect } from 'vitest';
import { LINE, lineColour, lineFade, RacingLine } from '../../src/render/racingline';
import { loadOn, saveOn } from '../../src/ui/settings';
import type { NameStore } from '../../src/ui/ridername';
import { Track } from '../../src/sim/track';
import { createRacer } from '../../src/sim/racer';
import { corner } from './roads';

describe('the colour of the line', () => {
  it('is green with speed in hand, amber at the limit and red over it', () => {
    const free = lineColour(30, 60);
    expect(free.g).toBeGreaterThan(free.r * 3);
    const close = lineColour(60 * (1 + LINE.amber), 60);
    expect(close.r).toBeGreaterThan(0.9);
    expect(close.g).toBeGreaterThan(0.4);
    const late = lineColour(90, 60);
    expect(late.r).toBeGreaterThan(0.9);
    expect(late.g).toBeLessThan(0.1);
  });

  it('gets redder the faster you are going, with no step in it', () => {
    let last = lineColour(40, 60);
    for (let v = 40; v < 90; v += 0.25) {
      const next = lineColour(v, 60);
      expect(next.g).toBeLessThanOrEqual(last.g + 1e-6);
      expect(Math.abs(next.r - last.r) + Math.abs(next.g - last.g)).toBeLessThan(0.25);
      last = next;
    }
  });

  it('fades in ahead of the wheel and away up the road', () => {
    expect(lineFade(0)).toBe(0);
    expect(lineFade(60)).toBe(1);
    expect(lineFade(LINE.far[1])).toBe(0);
    // A couple of hundred metres of it.
    expect(lineFade(180)).toBeGreaterThan(0);
  });
});

describe('the line on the road', () => {
  const track = new Track({ seed: 4, length: 1500, features: [corner(700, 22, 1)] });
  const lay = (s: number, speed: number) => {
    const line = new RacingLine();
    const rider = createRacer({ id: 0, kind: 'player', s, speed });
    for (let i = 0; i < 30; i++) line.update(track, rider, 1 / 30);
    return { line, rider };
  };

  it('lies on the tarmac along the line everybody else rides', () => {
    const { line } = lay(560, 60);
    const at = line.mesh.geometry.getAttribute('position');
    const uv = line.mesh.geometry.getAttribute('uv');
    for (let i = 0; i < at.count; i += 2) {
      const s = uv.getY(i) * LINE.chevron;
      const p = track.toWorld(s, track.pace.lineAt(s));
      expect(Math.hypot((at.getX(i) + at.getX(i + 1)) / 2 - p.x, (at.getZ(i) + at.getZ(i + 1)) / 2 - p.z)).toBeLessThan(0.02);
      expect(at.getY(i) - p.y).toBeCloseTo(0.03, 4);
    }
  });

  it('keeps each chevron where it is as you ride up to it', () => {
    // The rows are the same rows of road, not the same distances ahead.
    for (const s of [600, 600.7, 601.9]) {
      const uv = lay(s, 60).line.mesh.geometry.getAttribute('uv');
      for (let i = 0; i < 20; i++) {
        const row = (uv.getY(i * 2) * LINE.chevron) / LINE.row;
        expect(row).toBeCloseTo(Math.round(row), 3);
      }
    }
  });

  it('is red into a corner taken flat, and green once you have braked', () => {
    const at = (speed: number) => {
      const { line } = lay(640, speed);
      const uv = line.mesh.geometry.getAttribute('uv');
      const tint = line.mesh.geometry.getAttribute('tint');
      for (let i = 0; i < uv.count; i += 2) {
        if (uv.getY(i) * LINE.chevron > 690) return { r: tint.getX(i), g: tint.getY(i) };
      }
      throw new Error('no row at the corner');
    };
    expect(at(70).r).toBeGreaterThan(at(70).g * 5);
    expect(at(18).g).toBeGreaterThan(at(18).r * 3);
  });

  it('goes away when switched off, and when you are off the bike', () => {
    const { line, rider } = lay(560, 60);
    expect(line.mesh.visible).toBe(true);
    line.setOn(false);
    for (let i = 0; i < 40; i++) line.update(track, rider, 1 / 30);
    expect(line.mesh.visible).toBe(false);
    line.setOn(true);
    rider.state = 'down';
    for (let i = 0; i < 40; i++) line.update(track, rider, 1 / 30);
    expect(line.mesh.visible).toBe(false);
  });
});

describe('remembering whether you want it', () => {
  const store = (seed: Record<string, string> = {}): NameStore => ({
    getItem: (k) => seed[k] ?? null,
    setItem: (k, v) => { seed[k] = v; },
  });

  it('is on until somebody turns it off, and stays off after that', () => {
    const s = store();
    expect(loadOn('line', s)).toBe(true);
    saveOn('line', false, s);
    expect(loadOn('line', s)).toBe(false);
    saveOn('line', true, s);
    expect(loadOn('line', s)).toBe(true);
  });

  it('does not mind a browser that will not remember anything', () => {
    const hostile: NameStore = {
      getItem() { throw new Error('denied'); },
      setItem() { throw new Error('denied'); },
    };
    expect(loadOn('line', hostile)).toBe(true);
    expect(() => saveOn('line', false, hostile)).not.toThrow();
    expect(loadOn('line', null)).toBe(true);
  });
});
