// That one race does not look like the last.

import { describe, it, expect } from 'vitest';
import { Forecast } from '../../src/forecast';
import { pickWeather, type WeatherKind } from '../../src/render/weather';
import { SKY_PRESETS } from '../../src/render/palette';
import { makeRng } from '../../src/sim/mathx';

const shelf = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
};
const wet = (kind: WeatherKind): boolean => kind === 'rain' || kind === 'storm';
const evening = (forecast: Forecast, races = 400): number[] => Array.from({ length: races }, () => forecast.next());

describe('an evening of races', () => {
  const seeds = evening(new Forecast(shelf(), makeRng(5)));
  const skies = seeds.map((s) => pickWeather(s));

  it('never has the same weather twice running, unless it is fine', () => {
    for (let i = 1; i < skies.length; i++) if (skies[i] !== 'clear') expect(skies[i]).not.toBe(skies[i - 1]);
    // And not fine for ever, either.
    for (let i = 2; i < skies.length; i++) expect(new Set(skies.slice(i - 2, i + 1)).size).toBeGreaterThan(1);
  });

  it('has two dry races after a wet one', () => {
    for (let i = 1; i < skies.length; i++) {
      if (!wet(skies[i]!)) continue;
      expect(wet(skies[i - 1]!)).toBe(false);
      if (i > 1) expect(wet(skies[i - 2]!)).toBe(false);
    }
  });

  it('is mostly fine, and has all of them in it', () => {
    const share = (kind: WeatherKind): number => skies.filter((k) => k === kind).length / skies.length;
    expect(share('clear')).toBeGreaterThan(0.38);
    expect(share('rain') + share('storm')).toBeLessThan(0.25);
    for (const kind of ['overcast', 'rain', 'storm', 'fog'] as const) expect(share(kind), kind).toBeGreaterThan(0.04);
  });

  it('changes the time of day every time', () => {
    for (let i = 1; i < seeds.length; i++) {
      expect(seeds[i]! % SKY_PRESETS.length).not.toBe(seeds[i - 1]! % SKY_PRESETS.length);
    }
  });
});

describe('what it remembers', () => {
  it('carries over to the next time the game is opened', () => {
    const store = shelf();
    for (let i = 0; i < 60; i++) {
      const before = pickWeather(new Forecast(store, makeRng(i * 2 + 1)).next());
      const after = pickWeather(new Forecast(store, makeRng(i * 2 + 2)).next());
      if (wet(before)) expect(wet(after)).toBe(false);
    }
  });

  it('is no worse than a guess where nothing can be kept', () => {
    const broken = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(evening(new Forecast(broken, makeRng(1)), 20)).toHaveLength(20);
    expect(evening(new Forecast(null, makeRng(1)), 20)).toHaveLength(20);
    const junk = shelf();
    junk.setItem('motorush.lately', '{"what": 3');
    expect(Number.isInteger(new Forecast(junk, makeRng(1)).next())).toBe(true);
  });
});
