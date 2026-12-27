// What actually travels over the data channel.
//
// Two messages, in opposite directions. The host sends snapshots of the world;
// guests send the inputs they are holding. The host is authoritative, so a
// guest's input is a request and a snapshot is the answer.
//
// JSON rather than a packed binary format: eight racers twenty times a second
// is about 2 KB/s, which is nothing over a direct link, and being able to read
// a frame in the console is worth more than the bytes saved.
//
// Nothing arriving here is trusted. It was produced by someone else's browser,
// so every field is checked and a malformed frame is dropped rather than
// thrown - a peer feeding us rubbish should cost a frame, not the race.

import type { RacePhase, RacerInput, RacerState, RiderPhase } from '../sim/types';

/** Snapshots per second from the host. */
export const SNAPSHOT_HZ = 20;
/** Input frames per second from each guest. Cheap, so more often than snapshots. */
export const INPUT_HZ = 30;

const RACER_STATES: RacerState[] = ['ride', 'down', 'finished', 'busted'];
const RIDER_PHASES: RiderPhase[] = ['tumble', 'standing', 'running', 'lifting', 'mounting'];
const RACE_PHASES: RacePhase[] = ['countdown', 'racing', 'complete'];

/**
 * One civilian car.
 *
 * Worth the bytes: the pool is only about a dozen cars, so the whole lot costs
 * roughly half what the riders do. Leaving traffic to each browser meant a
 * rival could clip a car you could not see.
 */
export interface CarSnapshot {
  id: number;
  s: number;
  lateral: number;
  speed: number;
  dir: 1 | -1;
  brake: number;
  swerve: number;
  color: number;
  /** CAR_TYPES key; only changes when the car recycles. */
  type: string;
  /**
   * Whether this car is on the road at all.
   *
   * The renderer skips a car that is not, and a guest runs its own traffic
   * pool as a fallback - so without this the host decided where the cars were
   * while each guest decided which of them existed. Riding towards one made it
   * vanish, because the guest's own pool had recycled it while the host was
   * still sending its position.
   */
  active: boolean;
}

/**
 * One pedestrian, as a tuple: [id, s, lateral, height, state].
 *
 * Tuples rather than objects because there are two dozen of them in shot and
 * the keys cost four times what the values do - 1.8KB a frame as objects
 * against 420 bytes like this. They matter because clipping one costs you
 * speed, so a guest has to be looking at the same people the host is.
 */
export type PedSnapshot = [number, number, number, number, number];

/** Wire order for pedestrian state; the index is what travels. */
export const PED_STATES = [
  'walking', 'waiting', 'cheering', 'strolling', 'flying', 'down',
] as const;
export type PedState = (typeof PED_STATES)[number];

/** Everything a guest needs to draw one rider it does not simulate. */
export interface RacerSnapshot {
  id: number;
  s: number;
  lateral: number;
  speed: number;
  lean: number;
  health: number;
  /** Height above the road - the hop from clipping somebody. */
  hop: number;
  state: RacerState;
  riderPhase: RiderPhase;
  attackDir: -1 | 0 | 1;
  /**
   * How much of a swing is left, in seconds.
   *
   * Without it a guest saw no punches at all - not its rivals' and not its
   * own. Fights were invisible: health simply dropped and riders fell over
   * for no reason anybody could see. One number a rider a frame.
   */
  attackTimer: number;
  /** What is in their nitrous tank, 0..1. */
  nitrous: number;
  /** Lit right now, so everybody sees the flame. */
  firing: boolean;
  place: number;
  /**
   * When they crossed the line, on the host's race clock. Null until they do.
   *
   * Without it a guest had no idea anybody had finished, including itself: the
   * board could put a rider first but not say what they had done it in, and a
   * guest that came home ahead of the host sat on a moving road with no result
   * at all, because the only ending it was ever told about was the host's.
   */
  finishTime: number | null;
}

export interface StateMessage {
  t: 'state';
  /** Monotonic, so a frame that overtook a newer one can be discarded. */
  seq: number;
  /** Host's race clock in seconds, which is what guests interpolate against. */
  time: number;
  /**
   * How the race as a whole is going - never how the host's own race is going.
   * Each rider reads their own ending off their own bike in `racers`.
   */
  phase: RacePhase;
  countdown: number;
  racers: RacerSnapshot[];
  /**
   * Patrols, kept apart from the racers.
   *
   * They come and go mid-race and are not part of the eight-rider grid every
   * browser builds from the seed, so a guest has to be told they exist at all
   * - without this they simply could not see police.
   */
  cops: RacerSnapshot[];
  cars: CarSnapshot[];
  peds: PedSnapshot[];
  /**
   * Ids of the pickups that have been taken.
   *
   * The one piece of the world that stays changed once somebody touches it,
   * and it was never on the wire at all - so every browser kept its own idea
   * of what was still lying in the road. Two riders could take the same health
   * box, and one consumed by the host went on glowing on everybody else's
   * screen. Only the taken ones travel, because the rest are implied and
   * because a race only ever has a couple of dozen.
   */
  taken: number[];
}

/**
 * Where a rider says their own bike is.
 *
 * Sent alongside their input, and the point of it is that there stops being
 * two answers. The host used to re-simulate every guest from their controls,
 * so each guest's bike existed twice - once on the machine holding the
 * handlebars and once on the host's - and the two disagreed constantly. Every
 * disagreement arrived back as a correction, which is what made close racing
 * feel like being dragged about.
 *
 * A rider owns their own bike; the host owns the world - traffic, the crowd,
 * the police, and who hit whom. A claim is checked before it is believed: see
 * `World.acceptClaim`.
 */
export interface RiderClaim {
  s: number;
  lateral: number;
  speed: number;
  lean: number;
  /** Off the ground: they went up the middle of a roundabout, and nobody else saw. */
  hop: number;
  state: RacerState;
  riderPhase: RiderPhase;
}

export interface InputMessage {
  t: 'input';
  seq: number;
  input: RacerInput;
  /** Absent from an older build, which is simply simulated as before. */
  claim?: RiderClaim;
}

/**
 * A heartbeat, sent both ways on a timer.
 *
 * Two jobs. It measures the round trip, which is what the interpolation delay
 * is sized from, and it proves the link is still carrying traffic - a data
 * channel reports itself open long after it has gone silent, so silence here
 * is the only reliable signal that a rider has dropped off the network.
 */
export interface PingMessage {
  t: 'ping';
  /** Chosen by the sender; the reply carries it back untouched. */
  id: number;
  /** The sender's clock when it sent this, in milliseconds. */
  at: number;
}

/**
 * The reply, carrying both ends of the peer's handling of the ping.
 *
 * Both timestamps are on the *replier's* clock, which shares no origin with
 * ours - performance.now() counts from page load, and a wall clock would
 * differ by whole timezones. They are only ever used as a difference against
 * each other, which is what makes the measurement clock-agnostic.
 */
export interface PongMessage {
  t: 'pong';
  /** The id from the ping being answered. */
  id: number;
  /** Their clock when the ping arrived. */
  recv: number;
  /** Their clock when this reply left. */
  send: number;
}

export type NetMessage = StateMessage | InputMessage | PingMessage | PongMessage;

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const bool = (v: unknown): boolean => v === true;

const clamp01 = (v: unknown): number => Math.min(1, Math.max(0, num(v)));

const oneOf = <T extends string>(v: unknown, allowed: T[], fallback: T): T =>
  typeof v === 'string' && (allowed as string[]).includes(v) ? (v as T) : fallback;

const dir = (v: unknown): -1 | 0 | 1 => (v === -1 || v === 1 ? v : 0);

export function encode(message: NetMessage): string {
  return JSON.stringify(message);
}

/** Parse a frame off the wire. Returns null for anything we cannot trust. */
export function decode(raw: string): NetMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const m = parsed as Record<string, unknown>;

  if (m.t === 'state') {
    if (!Array.isArray(m.racers)) return null;
    const racerList = (v: unknown): RacerSnapshot[] =>
      (Array.isArray(v) ? v : [])
        .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r) => ({
          id: num(r.id, -1),
          s: num(r.s),
          lateral: num(r.lateral),
          speed: num(r.speed),
          lean: num(r.lean),
          health: num(r.health),
          hop: num(r.hop),
          state: oneOf(r.state, RACER_STATES, 'ride'),
          riderPhase: oneOf(r.riderPhase, RIDER_PHASES, 'standing'),
          attackDir: dir(r.attackDir),
          attackTimer: Math.max(0, num(r.attackTimer)),
          nitrous: clamp01(r.nitrous),
          firing: bool(r.firing),
          place: num(r.place, 1),
          finishTime: typeof r.finishTime === 'number' && Number.isFinite(r.finishTime)
            ? r.finishTime
            : null,
        }))
        // A racer with no id cannot be matched to anything on the grid.
        .filter((r) => r.id >= 0);
    return {
      t: 'state',
      seq: num(m.seq),
      time: num(m.time),
      phase: oneOf(m.phase, RACE_PHASES, 'racing'),
      countdown: num(m.countdown),
      racers: racerList(m.racers),
      cops: racerList(m.cops),
      cars: (Array.isArray(m.cars) ? m.cars : [])
        .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
        .map((c) => ({
          id: num(c.id, -1),
          s: num(c.s),
          lateral: num(c.lateral),
          speed: num(c.speed),
          dir: c.dir === -1 ? (-1 as const) : (1 as const),
          brake: clamp01(c.brake),
          swerve: num(c.swerve),
          color: num(c.color),
          type: typeof c.type === 'string' ? c.type : '',
          // Absent means a frame from an older build: assume it is there,
          // which is the harmless way to be wrong.
          active: c.active !== false,
        }))
        .filter((c) => c.id >= 0),
      taken: (Array.isArray(m.taken) ? m.taken : [])
        .map((v) => num(v, -1))
        .filter((v) => v >= 0),
      peds: (Array.isArray(m.peds) ? m.peds : [])
        .filter((v): v is unknown[] => Array.isArray(v) && v.length >= 5)
        .map((v) => [
          num(v[0], -1), num(v[1]), num(v[2]), num(v[3]),
          // Clamped to a real state so a bad index cannot crash the renderer.
          Math.min(PED_STATES.length - 1, Math.max(0, Math.round(num(v[4])))),
        ] as PedSnapshot)
        .filter((v) => v[0] >= 0),
    };
  }

  if (m.t === 'input') {
    const i = (typeof m.input === 'object' && m.input !== null ? m.input : {}) as Record<string, unknown>;
    const c = typeof m.claim === 'object' && m.claim !== null
      ? (m.claim as Record<string, unknown>)
      : null;
    return {
      t: 'input',
      seq: num(m.seq),
      ...(c
        ? {
            claim: {
              s: num(c.s),
              lateral: num(c.lateral),
              speed: num(c.speed),
              lean: num(c.lean),
              hop: num(c.hop),
              state: oneOf(c.state, RACER_STATES, 'ride'),
              riderPhase: oneOf(c.riderPhase, RIDER_PHASES, 'tumble'),
            },
          }
        : {}),
      input: {
        // Clamped, not just parsed: the sim trusts these to be in range, and
        // a throttle of 1e9 would otherwise be the cheapest cheat available.
        throttle: clamp01(i.throttle),
        brake: clamp01(i.brake),
        steer: Math.min(1, Math.max(-1, num(i.steer))),
        attackLeft: bool(i.attackLeft),
        attackRight: bool(i.attackRight),
        nitrous: bool(i.nitrous),
      },
    };
  }

  if (m.t === 'ping') {
    return { t: 'ping', id: num(m.id, -1), at: num(m.at) };
  }

  if (m.t === 'pong') {
    return { t: 'pong', id: num(m.id, -1), recv: num(m.recv), send: num(m.send) };
  }

  return null;
}
