// Which road is next, so that it does not look like the last one.
//
// The hour and the weather both come out of the seed, and seeds picked with no memory
// come in runs: with three races in ten wet, one evening in four was half rain. So a
// few are looked at, and the first that makes a change is the one that is raced.

import { pickSky } from './render/palette';
import { WEATHERS } from './render/weather';
import { weatherOf, type WeatherKind } from './sim/weather';
import { browserStore, type NameStore } from './ui/ridername';

const KEY = 'motorush.lately';
/** Nearly any few seeds will do, so this is only in case none ever can. */
const TRIES = 60;

interface Race {
  weather: WeatherKind;
  hour: string;
}

const wet = ({ weather }: Race): boolean => WEATHERS[weather].rain > 0;

export class Forecast {
  /** The last two, newest first. */
  private lately: Race[];

  constructor(
    private readonly store: NameStore | null = browserStore(),
    private readonly random: () => number = Math.random,
  ) {
    this.lately = this.recall();
  }

  /** A seed for the next race. */
  next(): number {
    let seed = 0;
    let race: Race;
    let tries = 0;
    do {
      seed = Math.floor(this.random() * 0xffff);
      race = { weather: weatherOf(seed), hour: pickSky(seed).key };
    } while (!this.isChange(race) && ++tries < TRIES);
    this.lately = [race, ...this.lately].slice(0, 2);
    try {
      this.store?.setItem(KEY, JSON.stringify(this.lately));
    } catch {
      /* It will be as good as a guess next time, and no worse. */
    }
    return seed;
  }

  private isChange(race: Race): boolean {
    const [last, before] = this.lately;
    if (!last) return true;
    if (race.hour === last.hour) return false;
    if (wet(race) && this.lately.some(wet)) return false;
    // Fine twice running is nothing to complain of. Three times is a rut.
    return race.weather !== last.weather || (race.weather === 'clear' && before?.weather !== 'clear');
  }

  private recall(): Race[] {
    try {
      const kept: unknown = JSON.parse(this.store?.getItem(KEY) ?? '[]');
      if (!Array.isArray(kept)) return [];
      return kept.filter((r): r is Race => typeof r?.hour === 'string' && r.weather in WEATHERS).slice(0, 2);
    } catch {
      return [];
    }
  }
}
