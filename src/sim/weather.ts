// What the weather is, and what it does to the tyres. What it looks like is the
// renderer's business.

import { makeRng } from './mathx';

export type WeatherKind = 'clear' | 'overcast' | 'rain' | 'storm' | 'fog';

/** Races out of a hundred. */
const ODDS: Record<WeatherKind, number> = { clear: 52, overcast: 15, rain: 14, storm: 8, fog: 11 };

/** What is left of the grip, for braking and for turning. */
export const GRIP: Record<WeatherKind, number> = { clear: 1, overcast: 1, rain: 0.8, storm: 0.74, fog: 0.96 };

export function weatherOf(seed: number): WeatherKind {
  // Its own stream: the hour is the seed's remainder, and sharing that would
  // give each hour only the one kind.
  let roll = makeRng((seed ^ 0x3ea7) >>> 0)() * 100;
  for (const [kind, odds] of Object.entries(ODDS)) {
    roll -= odds;
    if (roll < 0) return kind as WeatherKind;
  }
  return 'clear';
}
