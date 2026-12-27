// The film behind the menu: a bit of everything, a few seconds at a time.
//
// It is the game's own simulation, staged. A road has a town and a village on it, a
// bridge, a jungle, the sea, and it takes no time at all to be somewhere else on it, so
// one road is good for several scenes, each at an hour and in weather of its own. In them somebody
// races, runs from the police, picks a way through the traffic or comes off. Nothing is
// at stake: nobody is hurt, arrested or home, and a scene that goes wrong is cut.

import { Between, STEP } from './between';
import { pickSky, SKY_PRESETS } from './render/palette';
import { aiInput, createAiState } from './sim/ai';
import type { BiomeKind } from './sim/biomes';
import { startAttack } from './sim/combat';
import { HEALTH, TRACK } from './sim/config';
import { clamp, makeRng } from './sim/mathx';
import { NEUTRAL_INPUT } from './sim/physics';
import { knockDown } from './sim/racer';
import type { AiState, Racer, RacerInput, Rng, SimEvent } from './sim/types';
import type { WeatherKind } from './sim/weather';
import { World } from './sim/world';

/** What happens in a scene, and where on the road it does. */
export type Event = 'race' | 'chase' | 'traffic' | 'crash' | 'fight' | 'nitrous' | 'jump';
export type Place = BiomeKind | 'bridge' | 'roundabout' | 'expressway';

export interface Clip {
  event: Event;
  place: Place;
  weather: WeatherKind;
  /** The hour of the day, by its key in palette.ts. */
  hour: string;
  /** Where along the road it starts, and how long it lasts. */
  at: number;
  seconds: number;
  /** The angles it may be filmed from: see cinema.ts. */
  shots: readonly string[];
}

/** Roads with a good deal along them, one of which it opens on. */
export const ROADS: readonly number[] = [
  2, 6, 8, 10, 12, 16, 17, 18, 19, 21, 22, 23, 25, 27, 28, 30, 35, 37, 38, 43, 46, 48, 50, 52, 59, 81,
];

/** Seconds a scene lasts, and how many there are before it is time for another road. */
const LASTS = [6, 9.5] as const;
const SCENES = 5;

const ANGLES: Record<Event, readonly string[]> = {
  race: ['lead', 'low', 'flank', 'crane', 'wheel', 'drone'],
  // From in front, or there is no seeing who is behind.
  chase: ['lead', 'drone'],
  traffic: ['low', 'crane'],
  crash: ['flank', 'spill'],
  fight: ['flank', 'lead'],
  nitrous: ['low', 'wheel'],
  jump: ['drone', 'flank'],
};
/** Every sort of thing in a row, and then again in another order. */
const EVENTS: readonly Event[] = ['race', 'chase', 'race', 'traffic', 'fight', 'race', 'nitrous', 'crash', 'jump'];
const SKIES: readonly WeatherKind[] = ['clear', 'rain', 'overcast', 'storm', 'clear', 'fog'];
/** Every third scene is by night, which is when there is most to look at. The rest take turns. */
const NIGHT = 'night';
const DAY = SKY_PRESETS.map((s) => s.key).filter((key) => key !== NIGHT);

/**
 * How fast somebody picks a way through the traffic, and how it is laid out for them.
 * The gap is what it takes to get from one lane to the other, and a little over.
 */
const WEAVE = { speed: 56, gap: 41, first: 60, lanes: [2.25, 6.75] as const };

/**
 * One of each until there are none left, and then all of them again. Never the same
 * twice running, not even across the join.
 */
export class Deck<T> {
  private left: T[] = [];
  private last: T | null = null;

  constructor(private readonly all: readonly T[], private readonly rng: Rng) {}

  /** The next that will do, or the next there is if none will. */
  draw(suits: (one: T) => boolean = () => true): T {
    if (!this.left.some((one) => suits(one) && one !== this.last)) {
      const more = [...this.all];
      for (let i = more.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [more[i], more[j]] = [more[j]!, more[i]!];
      }
      this.left.push(...more);
    }
    let i = this.left.findIndex((one) => suits(one) && one !== this.last);
    if (i < 0) i = this.left.findIndex((one) => one !== this.last);
    [this.last] = this.left.splice(Math.max(0, i), 1) as [T];
    return this.last;
  }
}

/** What is kept from one road to the next, so that they do not all start the same. */
export interface Reel {
  rng: Rng;
  events: Deck<Event>;
  skies: Deck<WeatherKind>;
  /** All but the night, which does not wait its turn. */
  hours: Deck<string>;
}

export function newReel(seed = Math.random() * 0xffffffff): Reel {
  const rng = makeRng(seed >>> 0);
  return { rng, events: new Deck(EVENTS, rng), skies: new Deck(SKIES, rng), hours: new Deck(DAY, rng) };
}

interface Spot { place: Place; at: number; straight: boolean }

/** Everywhere on a road worth a scene. */
export function spotsOn(world: World): Spot[] {
  const { track, biomes, divided, raceDistance } = world;
  const spots: Spot[] = [];
  const add = (place: Place, at: number): void => {
    if (at < 120 || at > raceDistance - 700) return;
    // Nothing to slow down for in the time that a scene lasts.
    const straight = [0, 80, 160, 240, 320, 400].every((d) => track.pace.speedAt(at + d) > 62 && !track.isForkAt(at + d));
    spots.push({ place, at, straight });
  };
  for (const b of biomes) {
    for (let at = b.from + 60; at < b.to - 260; at += 90) add(b.kind, at);
  }
  for (const b of track.bridges) add('bridge', b.from - 120);
  for (const r of track.rings) add('roundabout', r.enter - 110);
  for (const d of divided) if (d.expressway) for (let at = d.from + 120; at < d.to - 450; at += 120) add('expressway', at);
  return spots;
}

/**
 * The scenes there will be on this road. The first is in the road's own weather and at
 * its own hour, unless it has been `seen`: to change either takes a moment.
 */
export function plan(world: World, reel: Reel, seen = false): Clip[] {
  const spots = spotsOn(world);
  const clips: Clip[] = [];
  const used = new Set<Place>();
  /** Where there is room for one of these: somewhere new if there is anywhere. */
  const room = (event: Event): Spot[] => {
    const far = spots.filter((s) => clips.every((c) => Math.abs(c.at - s.at) > 420) && (
      event === 'jump' ? s.place === 'roundabout' : event === 'race' || (s.straight && s.place !== 'roundabout')));
    const other = far.filter((s) => s.place !== clips.at(-1)?.place);
    const fresh = other.filter((s) => !used.has(s.place));
    return fresh.length ? fresh : other;
  };
  // A road that has run out of room for whatever is left is one with fewer scenes on it,
  // and not one to go on looking at for ever.
  while (clips.length < SCENES) {
    const last = clips.at(-1);
    const suits = (e: Event): boolean => e !== last?.event && room(e).length > 0;
    if (!EVENTS.some(suits)) break;
    const event = reel.events.draw(suits);
    const choice = room(event);
    if (!choice.length) break;
    // A place first and then a spot in it, or it would always be the longest of them.
    const place = reel.rng.pick([...new Set(choice.map((s) => s.place))]);
    const { at } = reel.rng.pick(choice.filter((s) => s.place === place));
    used.add(place);
    clips.push({
      event, place, at,
      weather: !last && !seen ? world.weather : reel.skies.draw((w) => w !== last?.weather),
      hour: !last && !seen ? pickSky(world.seed).key
        : clips.slice(-2).some((c) => c.hour === NIGHT) || !last ? reel.hours.draw((h) => h !== last?.hour) : NIGHT,
      seconds: reel.rng.range(...LASTS),
      shots: place === 'bridge' && event === 'race' ? ['crane', 'drone'] : ANGLES[event],
    });
  }
  // Whatever else, there is something to look at.
  if (!clips.length) {
    clips.push({ event: 'race', place: 'hills', at: 200, weather: world.weather, hour: pickSky(world.seed).key, seconds: LASTS[1], shots: ANGLES.race });
  }
  return clips;
}

export class Intro {
  readonly world: World;
  /** Keeps time for it, and says where everybody is to be drawn. */
  readonly between = new Between();
  /** Every scene there was has been shown, and it is going round again meanwhile. */
  spent = false;
  private readonly mind: AiState;
  private clips: Clip[] = [];
  private index = -1;
  /** Seconds into the scene, by the clock. */
  private t = 0;
  private fell = false;
  private fresh = true;

  /**
   * Film a road, or whatever became of a race that somebody has walked out of: another
   * takes the best part of a second to build, and the menu would stand still for it.
   */
  constructor(what: number | World, private readonly reel: Reel = newReel()) {
    const theirs = what instanceof World;
    const world = this.world = theirs ? what : new World({ seed: what, difficulty: 'normal' });
    this.mind = createAiState(makeRng(world.seed ^ 0x1e7));
    // Whoever is in charge says how a race ends, and here nobody is.
    world.authority = false;
    world.fieldFrozen = false;
    while (world.state === 'countdown') world.step(STEP, NEUTRAL_INPUT);
    world.state = 'racing';
    this.next();
  }

  get clip(): Clip {
    return this.clips[this.index]!;
  }

  /**
   * Whether the last scene there is on this road has as long as this left of it, in
   * seconds. It is the time to go somewhere else, or it will be going round again.
   */
  closing(left: number): boolean {
    return (this.spent || this.index === this.clips.length - 1) && this.t > this.clip.seconds - left;
  }

  /** The scene, once, when it has just begun: nothing before it has to do with it. */
  begun(): Clip | null {
    if (!this.fresh) return null;
    this.fresh = false;
    return this.clip;
  }

  /** How fast it goes by. Somebody coming off is worth a proper look. */
  get pace(): number {
    if (this.clip.event !== 'crash' || !this.fell) return 1;
    return clamp(0.32 + (this.t - this.fellAt - 1.3) * 0.7, 0.32, 1);
  }

  /** Whether a tank has just gone up. Says so once. */
  blown(): boolean {
    if (!this.fell || this.exploded || this.t < this.fellAt + 0.4) return false;
    this.exploded = true;
    return true;
  }
  private fellAt = 0;
  private exploded = false;

  /** On by `dt` of the film, which is `real` by the clock. */
  step(dt: number, real = dt): SimEvent[] {
    this.t += real;
    if (this.t > this.clip.seconds) this.next();
    return this.between.run(dt, this.world, () => {
      const events = this.world.step(STEP, this.ride());
      events.push(...this.direct());
      return events;
    });
  }

  /** On to the next scene, or round again if there are no more. */
  next(): void {
    this.index++;
    if (this.index >= this.clips.length) {
      this.spent = this.clips.length > 0;
      this.clips = plan(this.world, this.reel, this.clips.length > 0);
      this.index = 0;
    }
    this.stage();
  }

  // ----------------------------------------------------------------- staging
  private stage(): void {
    const { world, clip } = this;
    const me = world.localRacer;
    this.t = 0;
    this.fell = false;
    this.exploded = false;
    this.fresh = true;
    this.between.forget();
    world.cop = null;
    const { track } = world;
    const pace = Math.min(clip.event === 'jump' ? 44 : 60, track.pace.speedAt(clip.at));
    this.put(me, clip.at, pace);
    // Company, or nobody: a chase and a way through the traffic are for one.
    const alone = clip.event !== 'race' && clip.event !== 'fight';
    world.rivals.forEach((r, i) => {
      if (alone) this.put(r, Math.max(5, clip.at - 900 - i * 20), 20);
      else this.put(r, clip.at + (i % 2 ? 9 + i * 7 : -7 - i * 6), pace);
    });
    // Whoever was coming the other way is not to appear in front of anybody.
    for (const car of world.traffic.cars) if (Math.abs(car.s - clip.at) < 260) car.s = clip.at - 400 - car.id * 9;
    if (clip.event === 'chase') {
      const cop = world.spawnCop();
      Object.assign(cop, { s: clip.at - 10, lateral: me.lateral + 1.8, speed: pace });
    }
    if (clip.event === 'traffic') this.jam();
    if (clip.event === 'nitrous') Object.assign(me, { speed: 24, nitrous: 1, nitrousSpent: false });
    if (clip.event === 'fight') Object.assign(world.rivals[0]!, { s: clip.at + 0.4, lateral: me.lateral - 1.75 });
  }

  /** Slow cars in one lane and then the other, with just the time to get between them. */
  private jam(): void {
    const { traffic, track } = this.world;
    traffic.cars.forEach((car, k) => {
      const oncoming = k % 4 === 3;
      const lane = oncoming ? 1 : 2 + (k % 2);
      const s = this.clip.at + WEAVE.first + k * WEAVE.gap;
      Object.assign(car, {
        active: true, dir: oncoming ? -1 : 1, laneIndex: lane, s, speed: 24, cruise: 24, brake: 0, swerve: 0,
        lateral: track.laneAt(TRACK.laneCentres[lane]!, s),
      });
    });
  }

  private put(r: Racer, s: number, speed: number): void {
    const lane = [4.5, 2.6, 6.4][r.id % 3]!;
    Object.assign(r, {
      s, speed, lateral: this.world.track.laneAt(lane, s), lean: 0, hop: 0, hopVel: 0, state: 'ride', finishTime: null,
      attackTimer: 0, stagger: 0, staggerPush: 0, across: 0, bars: 0, hold: 0, push: 0, bogged: 0, health: HEALTH.max,
      riderPhase: 'tumble', downTimer: 0, nitrous: 0.5,
    });
  }

  // ------------------------------------------------------------------ riding
  private ride(): RacerInput {
    const { world, mind, clip } = this;
    const me = world.localRacer;
    if (clip.event === 'traffic') return this.weave(me);
    if (clip.event === 'jump') return { ...NEUTRAL_INPUT, throttle: 0.8 };
    const own = me.ai;
    // Borrowed for as long as it takes to ask: with a mind of its own the
    // simulation would ride this one as well.
    me.ai = mind;
    const input = { ...aiInput(me, world, STEP), attackLeft: false, attackRight: false };
    me.ai = own;
    me.attackTimer = clip.event === 'fight' ? me.attackTimer : 0;
    if (clip.event === 'nitrous') return { ...input, throttle: 1, brake: 0, nitrous: true };
    if (clip.event === 'fight') return { ...input, throttle: me.speed < 50 ? 1 : 0.4, brake: 0, steer: 0 };
    return input;
  }

  /** Whichever lane the next car is not in. */
  private weave(me: Racer): RacerInput {
    const { traffic, track } = this.world;
    let next: { s: number; laneIndex: number } | null = null;
    for (const car of traffic.cars) {
      if (!car.active || car.dir < 0 || car.s < me.s - 3.5) continue;
      if (!next || car.s < next.s) next = car;
    }
    const lane = next?.laneIndex === 2 ? WEAVE.lanes[1] : WEAVE.lanes[0];
    const off = track.laneAt(lane, me.s + 10) - me.lateral - me.across * 0.25;
    return { ...NEUTRAL_INPUT, throttle: me.speed < WEAVE.speed ? 1 : 0.45, steer: clamp(off * 0.45, -1, 1) };
  }

  /** Whatever has to be made to happen, and everything that has to be kept from happening. */
  private direct(): SimEvent[] {
    const { world, clip } = this;
    const me = world.localRacer;
    const events: SimEvent[] = [];
    for (const r of world.racers) if (!(this.fell && r === me)) r.health = HEALTH.max;
    world.addHeat(-100);

    if (clip.event === 'crash') {
      if (!this.fell && this.t > 1.5 && knockDown(me, 1)) {
        this.fell = true;
        this.fellAt = this.t;
        // The worst there is, and no getting up from it.
        me.health = 0;
        me.downTimer = 3600;
        events.push({ type: 'crash', racer: me, cause: 'traffic', fatal: true });
      }
    } else {
      this.keepClear(me);
      // Not what this was going to be a film of.
      const near = world.racers.some((r) => r.state === 'down' && Math.abs(r.s - me.s) < 45);
      if (near && this.t > 0.3) this.t = Infinity;
    }
    if (clip.event === 'fight') this.trade(me, world.rivals[0]!);
    if (clip.event === 'chase' && world.cop) {
      // Right behind them, whatever either of them does.
      const { cop } = world;
      if (me.s - cop.s > 16 || cop.s > me.s - 5) cop.s += (me.s - 9 - cop.s) * 0.04;
      cop.speed = Math.max(cop.speed, me.speed * 0.97);
      cop.attackTimer = 0;
    }
    if (me.s > world.raceDistance - 150) this.t = Infinity;
    return events;
  }

  /** Nobody going the same way in front of them, but in the scene that is about that. */
  private keepClear(me: Racer): void {
    if (this.clip.event === 'traffic') return;
    for (const car of this.world.traffic.cars) {
      const gap = car.s - me.s;
      if (car.dir === 1 && gap > -40 && gap < 210) car.s += 320;
    }
  }

  /** Side by side, and taking it in turns. */
  private trade(me: Racer, them: Racer): void {
    them.speed = me.speed;
    them.s = me.s + 0.5 + Math.sin(this.t * 1.7) * 0.5;
    // On the far side of the one they are being filmed from.
    them.lateral = me.lateral - 1.75;
    them.stagger = me.stagger = 0;
    const beat = Math.floor(this.t / 1.15);
    const [who, way] = beat % 2 ? [me, -1] : [them, 1];
    if (this.t - beat * 1.15 < STEP * 1.5 && beat > 0) startAttack(who, way);
  }
}
