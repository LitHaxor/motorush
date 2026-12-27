// Turning the host's world into something that fits down a wire, and back.

import { BIKE, NITROUS } from '../sim/config';
import { gearFor } from '../sim/engine';
import { fillNitrous } from '../sim/nitrous';
import { isBoosting, knockDown } from '../sim/racer';
import { CAR_TYPES } from '../sim/traffic';
import type { Pedestrian } from '../sim/pedestrians';
import type { Car, Pickup, Racer } from '../sim/types';
import { PED_STATES, SNAPSHOT_HZ, type CarSnapshot, type PedSnapshot, type RacerSnapshot, type StateMessage } from './protocol';

const CAR_TYPE_BY_KEY = new Map(CAR_TYPES.map((t) => [t.key, t]));

/** Photograph every rider on the grid. Host side. */
export function captureRacers(racers: readonly Racer[]): RacerSnapshot[] {
  return racers.map((r) => ({
    id: r.id,
    // Rounded on the way out: centimetres and hundredths of a radian are far
    // finer than anything visible, and it roughly halves the frame.
    s: round(r.s, 2),
    lateral: round(r.lateral, 2),
    speed: round(r.speed, 2),
    lean: round(r.lean, 3),
    health: round(r.health, 1),
    hop: round(r.hop, 3),
    state: r.state,
    riderPhase: r.riderPhase,
    attackDir: r.attackDir,
    attackTimer: round(r.attackTimer, 2),
    nitrous: round(r.nitrous, 2),
    // However they came by it: a clean launch throws the same flame.
    firing: isBoosting(r),
    place: r.place,
    finishTime: r.finishTime == null ? null : round(r.finishTime, 2),
  }));
}

/** Photograph the civilian traffic. About a dozen cars, so cheap to send whole. */
export function captureCars(cars: readonly Car[]): CarSnapshot[] {
  return cars.map((c) => ({
    id: c.id,
    s: round(c.s, 2),
    lateral: round(c.lateral, 2),
    speed: round(c.speed, 2),
    dir: c.dir,
    brake: round(c.brake, 2),
    swerve: round(c.swerve, 3),
    color: c.color,
    type: c.type.key,
    active: c.active,
  }));
}

/**
 * Write traffic onto the guest's pool.
 *
 * Matched by id because the pool is fixed and recycled - a car that respawned
 * on the host simply arrives here with a new position and type, which is
 * exactly what a recycle looks like from the outside.
 */
export function applyCars(cars: readonly Car[], snapshot: readonly CarSnapshot[]): void {
  const byId = new Map(snapshot.map((c) => [c.id, c]));
  for (const car of cars) {
    const c = byId.get(car.id);
    if (!c) continue;
    car.s = c.s;
    car.lateral = c.lateral;
    car.speed = c.speed;
    car.dir = c.dir;
    car.brake = c.brake;
    car.swerve = c.swerve;
    car.color = c.color;
    // The host decides which cars are on the road, not just where they are.
    car.active = c.active;
    const type = CAR_TYPE_BY_KEY.get(c.type);
    if (type) car.type = type;
  }
}

/** Which pickups are gone. Host side. */
export function capturePickups(pickups: readonly Pickup[]): number[] {
  const out: number[] = [];
  for (const p of pickups) if (p.taken) out.push(p.id);
  return out;
}

/**
 * Clear the ones the host says have been taken.
 *
 * One way only: a pickup does not come back, so a guest never needs telling
 * that one has reappeared, and an id missing from a frame means nothing more
 * than that nobody has touched it yet.
 *
 * Returns the ones that have only just gone.
 */
export function applyPickups(pickups: readonly Pickup[], taken: readonly number[]): Pickup[] {
  if (!taken.length) return [];
  const gone = new Set(taken);
  const now = pickups.filter((p) => !p.taken && gone.has(p.id));
  for (const p of now) p.taken = true;
  return now;
}

/**
 * Photograph the people near the action.
 *
 * Culled to what is in shot: there are well over a hundred on a track and a
 * guest only needs the ones they might ride into. They are here at all
 * because clipping somebody costs speed, so both ends have to agree on who is
 * standing where.
 */
export function capturePeds(
  peds: readonly Pedestrian[],
  /**
   * Everybody who needs to be told about this crowd - one entry per rider a
   * human is actually holding, not just the host.
   *
   * Culling around a single point was a fairness hole rather than a saving: a
   * guest more than a couple of hundred metres from the host received no
   * pedestrian frames at all, so the people in front of them were whatever
   * their own machine had worked out. Both ends had them in the same places,
   * being seeded alike, but nothing kept them in step - so a rider could be
   * put down by somebody the host had already walked off the road.
   */
  centres: readonly number[],
  behind = 60,
  ahead = 260,
): PedSnapshot[] {
  const out: PedSnapshot[] = [];
  if (!centres.length) return out;
  for (const p of peds) {
    if (!centres.some((c) => p.s >= c - behind && p.s <= c + ahead)) continue;
    const state = PED_STATES.indexOf(p.state as (typeof PED_STATES)[number]);
    out.push([
      p.id,
      round(p.s, 2),
      round(p.lateral, 2),
      round(p.height, 2),
      state < 0 ? 0 : state,
    ]);
  }
  return out;
}

/** Put the people where the host says they are. */
export function applyPeds(peds: readonly Pedestrian[], snapshot: readonly PedSnapshot[]): void {
  const byId = new Map(snapshot.map((p) => [p[0], p]));
  for (const ped of peds) {
    const p = byId.get(ped.id);
    if (!p) continue;
    ped.s = p[1];
    ped.lateral = p[2];
    ped.height = p[3];
    ped.state = PED_STATES[p[4]] ?? ped.state;
  }
}

/** Blend two frames of traffic. Position only; a recycle should snap, not slide. */
export function lerpCars(
  from: readonly CarSnapshot[],
  to: readonly CarSnapshot[],
  t: number,
): CarSnapshot[] {
  const k = Math.min(1, Math.max(0, t));
  const byId = new Map(to.map((c) => [c.id, c]));
  return from.map((a) => {
    const b = byId.get(a.id);
    if (!b) return a;
    // A recycled car teleports to the far end of the window. Interpolating
    // that would fly it back down the road through everyone.
    if (b.type !== a.type || Math.abs(b.s - a.s) > 50) return b;
    return {
      ...a,
      s: a.s + (b.s - a.s) * k,
      lateral: a.lateral + (b.lateral - a.lateral) * k,
      speed: a.speed + (b.speed - a.speed) * k,
      brake: b.brake,
    };
  });
}

function round(v: number, places: number): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

/**
 * Write an interpolated snapshot onto the guest's own copy of the grid.
 *
 * Only the fields a guest draws are touched. Everything else - the AI state,
 * the timers the sim uses to decide what happens next - is left alone, because
 * on a guest none of it is authoritative anyway.
 */
export function applyRacers(
  racers: readonly Racer[],
  snapshot: readonly RacerSnapshot[],
  /** Our own rider, which is predicted locally and reconciled separately. */
  skipId?: number,
): void {
  const byId = new Map(snapshot.map((s) => [s.id, s]));
  for (const racer of racers) {
    if (racer.id === skipId) continue;
    const s = byId.get(racer.id);
    if (!s) continue;
    racer.s = s.s;
    racer.lateral = s.lateral;
    racer.speed = s.speed;
    racer.gear = gearFor(s.speed, racer.gear);
    racer.lean = s.lean;
    racer.health = s.health;
    racer.hop = s.hop;
    racer.state = s.state;
    racer.riderPhase = s.riderPhase;
    racer.attackDir = s.attackDir;
    racer.attackTimer = s.attackTimer;
    racer.nitrous = s.nitrous;
    racer.firing = s.firing;
    racer.place = s.place;
    racer.finishTime = s.finishTime;
  }
}

/** How bad a crash was, when all that is known is that there was one. */
const HEARD_SEVERITY = 0.9;
/**
 * Seconds of round trip the position of a self-ridden bike is allowed to lag
 * by. Generous: a link this slow is already being reported as poor on the HUD,
 * and being dragged backwards is worse than being a few metres out.
 */
const OWNED_LAG_SECONDS = 0.75;

export interface ReconcileOptions {
  /** Past this much disagreement in metres, stop blending and just snap. */
  snapMetres?: number;
  /** How fast the remaining error is closed, as a rate per second. */
  rate?: number;
  /**
   * Whether this machine is the one riding this bike.
   *
   * When it is, the host is echoing back a position this browser sent a moment
   * ago - so converging on it drags the rider back towards where they were
   * rather than correcting them. Everything the host alone can know is still
   * taken; only the position is left alone, and only until the two disagree by
   * more than a desync's worth.
   */
  owned?: boolean;
}

/**
 * Fold the host's version of OUR OWN rider into the one we have been
 * predicting, without throwing the prediction away.
 *
 * A guest used to be a puppet: every rider on the grid, its own included, was
 * overwritten with the host's copy sixty times a second. That is why the
 * controls felt dead on a long link - a press could not move the bike, it
 * could only ask the host to move it, and the answer took a round trip to
 * arrive. Worse, when the host went quiet the last frame kept being reapplied,
 * which pinned the bike mid-road and looked exactly like a hung game.
 *
 * So the bike is now ridden locally and the host's copy is used to correct it:
 *
 *   - Anything the host alone can know - health, whether you are down, your
 *     place - is taken as given, always. Those are the outcomes of fights we
 *     did not simulate.
 *   - Position is *converged* on rather than assigned, so an ordinary
 *     disagreement of a metre or two washes out over a few frames instead of
 *     snatching the bike sideways every time a frame lands.
 *   - A big disagreement is a genuine desync, not lag, and snaps: being
 *     briefly teleported is better than spending ten seconds wrong.
 */
export function reconcileLocalRacer(
  racer: Racer,
  snapshot: RacerSnapshot,
  dt: number,
  options: ReconcileOptions = {},
): void {
  const { snapMetres = 6, rate = 6, owned = false } = options;
  // How far behind the host's copy of a bike we ride ourselves can be with
  // nothing wrong: what is covered flat out in the longest delay we put up with.
  // Not what is covered at the speed we are doing now, or braking for a corner
  // turns an ordinary delay into a desync and throws us back up the road.
  const allowed = owned ? Math.max(snapMetres, BIKE.maxSpeed * OWNED_LAG_SECONDS) : snapMetres;

  // Our own crossing, a round trip ahead of the host's word for it.
  //
  // The host stamps the line - it owns the clock the board is printed from -
  // but it cannot have seen us cross until the claim we sent has got there and
  // a snapshot has come back. Every frame in that gap still says `ride`, and
  // taking them un-finished us and yanked the bike back behind the flag, over
  // and over, at the one moment of the race nobody wants to see stutter.
  //
  // Held rather than obeyed, and only while the host is merely lagging: a
  // disagreement bigger than that is a desync, and then the host wins as it
  // does everywhere else.
  if (owned && racer.state === 'finished' && snapshot.state === 'ride') {
    if (Math.abs(snapshot.s - racer.s) <= allowed) return;
  }

  // Our own fall, the same way.
  //
  // We hit the barrier on our own machine, and the host has not heard. Its next
  // frame said `ride`, from before the wall, and taking that stood us up and put
  // us back in front of it at full speed, every frame, for good: held to the
  // barrier with no crash, no way off it and nothing on the screen to say why.
  //
  // So falling and getting up are ours once they have begun, wherever we were
  // told of them from, and a frame that still has us on the ground after we are
  // back on the bike is an echo. A fresh fall is not one: that says `tumble`.
  if (owned && Math.abs(snapshot.s - racer.s) <= allowed) {
    if (racer.state === 'down' && (snapshot.state === 'ride' || snapshot.state === 'down')) {
      racer.health = snapshot.health;
      racer.place = snapshot.place;
      return;
    }
    if (racer.state === 'ride' && snapshot.state === 'down' && snapshot.riderPhase !== 'tumble') return;
  }

  // The host counts our tank too, and it is the host's count that decides
  // whether it believes how fast we say we are going - so the two must not
  // drift. Its copy is a round trip old, though, and pulling ours towards that
  // while either end thinks it is burning would hand back what we had just
  // spent. They settle up once the valve is shut.
  if (!racer.firing && !snapshot.firing && racer.nitrousRest > NITROUS.refillDelay) {
    fillNitrous(racer, (snapshot.nitrous - racer.nitrous) * (1 - Math.exp(-3 * Math.max(0, dt))));
  }

  // The host owns everything that is not our own motion.
  racer.health = snapshot.health;
  racer.place = snapshot.place;
  // Including when we crossed the line: our own clock is a prediction, and a
  // result board wants the time the race was actually run in.
  racer.finishTime = snapshot.finishTime;

  const wasRiding = racer.state === 'ride';
  // Told that we are down, go down properly. How far we are thrown and how long we
  // lie there are not in a frame, and without them the tumble is over as it begins.
  if (wasRiding && snapshot.state === 'down') knockDown(racer, HEARD_SEVERITY);
  racer.state = snapshot.state;
  racer.riderPhase = snapshot.riderPhase;

  // Off the bike there is nothing to predict: a crash, an arrest or a finish
  // is the host's verdict, and it has to land where the host says it did.
  if (snapshot.state !== 'ride' || !wasRiding) {
    racer.s = snapshot.s;
    racer.lateral = snapshot.lateral;
    racer.speed = snapshot.speed;
    racer.lean = snapshot.lean;
    racer.hop = snapshot.hop;
    racer.attackDir = snapshot.attackDir;
    racer.attackTimer = snapshot.attackTimer;
    return;
  }

  const error = Math.abs(snapshot.s - racer.s) + Math.abs(snapshot.lateral - racer.lateral);

  /*
   * How far apart the two may be before this is a desync rather than a delay.
   *
   * For a bike we ride ourselves, the host's copy is our own position as it
   * was a round trip ago - so at a hundred milliseconds each way and two
   * hundred and fifty kilometres an hour it is a good thirteen metres behind
   * us, every single frame, with nothing wrong at all. Measured against the
   * six metres that suits a bike we are only predicting, that would snap the
   * rider backwards continuously on any real connection: the harder the link,
   * the worse the rubber-band.
   *
   * So `allowed` makes room for that. What is left catches a genuine
   * disagreement - the host refusing our claims and simulating us somewhere
   * else - which no amount of latency explains.
   */
  if (error > allowed) {
    racer.s = snapshot.s;
    racer.lateral = snapshot.lateral;
    racer.speed = snapshot.speed;
    return;
  }

  // We are riding this one and the host agrees with us closely enough. Leave
  // it alone rather than easing towards our own slightly older self.
  if (owned) return;

  // Exponential convergence, framed per second so it behaves the same at 30fps
  // and at 120: a fixed per-frame fraction would correct twice as hard on a
  // fast phone as on a slow one.
  const k = 1 - Math.exp(-rate * Math.max(0, dt));
  racer.s += (snapshot.s - racer.s) * k;
  racer.lateral += (snapshot.lateral - racer.lateral) * k;
  racer.speed += (snapshot.speed - racer.speed) * k;
}

/** Blend two snapshots of the same grid. `t` is 0 at `from`, 1 at `to`. */
export function lerpRacers(
  from: readonly RacerSnapshot[],
  to: readonly RacerSnapshot[],
  t: number,
): RacerSnapshot[] {
  const k = Math.min(1, Math.max(0, t));
  const byId = new Map(to.map((s) => [s.id, s]));
  return from.map((a) => {
    const b = byId.get(a.id);
    if (!b) return a;
    return {
      ...a,
      s: a.s + (b.s - a.s) * k,
      lateral: a.lateral + (b.lateral - a.lateral) * k,
      speed: a.speed + (b.speed - a.speed) * k,
      lean: a.lean + (b.lean - a.lean) * k,
      health: a.health + (b.health - a.health) * k,
      hop: a.hop + (b.hop - a.hop) * k,
      // Discrete fields come from the frame we are leaving, not the one we are
      // heading for: better to show a crash a few milliseconds late than to
      // show a rider on the floor while their bike is still upright.
      state: a.state,
      riderPhase: a.riderPhase,
      attackDir: a.attackDir,
      nitrous: a.nitrous + (b.nitrous - a.nitrous) * k,
      firing: a.firing,
      // A swing that is already under way runs down smoothly; one that has
      // only just started belongs to the frame it started in.
      attackTimer: b.attackTimer > a.attackTimer
        ? a.attackTimer
        : a.attackTimer + (b.attackTimer - a.attackTimer) * k,
      place: a.place,
      finishTime: a.finishTime,
    };
  });
}

interface Held {
  message: StateMessage;
  /** performance.now() when this landed, in milliseconds. */
  localAtMs: number;
}

/**
 * Snapshots waiting to be drawn.
 *
 * Guests deliberately render slightly in the past. The host sends twenty
 * frames a second and the screen draws sixty, so two frames in three have no
 * snapshot of their own; holding a small delay means there is always a *later*
 * snapshot to interpolate towards, rather than having to guess forwards.
 */
export class SnapshotBuffer {
  private held: Held[] = [];
  private lastSeq = -1;
  private lastArrivalMs: number | null = null;
  /** When we began waiting for a race's first frame. Null if we never have. */
  private waitingSinceMs: number | null = null;
  /** Smoothed spread of arrival times, in seconds. */
  private arrivalJitter = 0;
  private adaptiveDelay: number;

  constructor(
    /**
     * The floor on how far behind the host we draw, in SECONDS, and the
     * starting point before anything has been measured.
     */
    private readonly delaySeconds = 0.1,
    private readonly keep = 12,
    /**
     * The ceiling. A link bad enough to want more than this is better served
     * by the guest predicting for itself than by burying the controls under a
     * third of a second of deliberate delay.
     */
    private readonly maxDelaySeconds = 0.35,
  ) {
    this.adaptiveDelay = delaySeconds;
  }

  get size(): number {
    return this.held.length;
  }

  /**
   * How far behind the host we are currently choosing to draw, in seconds.
   *
   * On a clean link this sits at the floor, which is the lowest delay that
   * still guarantees a frame to interpolate towards. On a link that arrives in
   * bursts it grows to cover the spread, because the alternative is running
   * out of frames and freezing every time one is late.
   */
  get delay(): number {
    return this.adaptiveDelay;
  }

  /**
   * How long the host has been quiet, in milliseconds: since its last frame, or
   * since the race began if it has yet to send one. Infinity if there is no race.
   *
   * Nobody's first frame can be there before they are. Calling that a silence
   * without end put CONNECTION LOST up at the start of every guest's race.
   */
  ageMs(localNowMs: number): number {
    const since = this.held.at(-1)?.localAtMs ?? this.waitingSinceMs;
    return since === null ? Infinity : Math.max(0, localNowMs - since);
  }

  /**
   * Throw away everything held, for a race that is not the one these frames
   * are about.
   *
   * The sequence number is deliberately kept: it belongs to the link, not to
   * the race, and forgetting it would let a frame that is genuinely stale be
   * accepted as new. What must go is the frames themselves - they carry the
   * previous race's clock, which reads minutes ahead of the one starting, and
   * a buffer is drained by comparing those clocks.
   */
  clear(localNowMs: number): void {
    this.held = [];
    this.lastArrivalMs = null;
    this.waitingSinceMs = localNowMs;
  }

  /** Take a frame. Out-of-order and duplicate frames are dropped. */
  push(message: StateMessage, localNowMs: number): void {
    if (message.seq <= this.lastSeq) return;
    this.lastSeq = message.seq;
    this.measureArrival(localNowMs);
    this.held.push({ message, localAtMs: localNowMs });
    if (this.held.length > this.keep) this.held.splice(0, this.held.length - this.keep);
  }

  /**
   * Size the delay from how unevenly frames are actually turning up.
   *
   * The host sends on a fixed timer, so every millisecond of unevenness here
   * was added by the network. Covering roughly two standard spreads keeps the
   * buffer fed through the ordinary wobble of a long-haul link without paying
   * for the worst case on a good one. It grows immediately and shrinks slowly,
   * because being late once is much worse than being 30ms further behind.
   */
  private measureArrival(localNowMs: number): void {
    const previous = this.lastArrivalMs;
    this.lastArrivalMs = localNowMs;
    if (previous === null) return;

    const gap = (localNowMs - previous) / 1000;
    const expected = 1 / SNAPSHOT_HZ;
    const deviation = Math.abs(gap - expected);
    this.arrivalJitter += (deviation - this.arrivalJitter) * 0.2;

    const wanted = Math.min(
      this.maxDelaySeconds,
      Math.max(this.delaySeconds, expected + this.arrivalJitter * 2),
    );
    this.adaptiveDelay += (wanted - this.adaptiveDelay) * (wanted > this.adaptiveDelay ? 0.5 : 0.05);
  }

  /**
   * Where the host's race clock has got to, in seconds, as best we can tell:
   * the newest frame's time plus however long ago it turned up. No round-trip clock sync - the
   * delay swallows the error, and being a few milliseconds out is invisible.
   */
  hostTime(localNowMs: number): number | null {
    const newest = this.held.at(-1);
    if (!newest) return null;
    // Local time is milliseconds (performance.now); race time is seconds.
    // Mixing the two silently put the render target minutes into the future.
    return newest.message.time + (localNowMs - newest.localAtMs) / 1000;
  }

  /** The grid as it should be drawn right now, or null if nothing has arrived. */
  sample(localNowMs: number): StateMessage | null {
    if (this.held.length === 0) return null;
    const newest = this.held.at(-1)!;
    if (this.held.length === 1) return newest.message;

    const target = (this.hostTime(localNowMs) ?? newest.message.time) - this.adaptiveDelay;

    const oldest = this.held[0]!;
    // Starved or stalled: hold the nearest frame rather than inventing motion.
    // Before the flag they all read nought, so that is the last of them: the first
    // had the lights half a second behind the host's.
    if (target <= oldest.message.time) {
      let nearest = 0;
      while (this.held[nearest + 1]?.message.time === oldest.message.time) nearest++;
      return this.held[nearest]!.message;
    }
    if (target >= newest.message.time) return newest.message;

    for (let i = this.held.length - 1; i > 0; i--) {
      const to = this.held[i]!.message;
      const from = this.held[i - 1]!.message;
      if (target >= from.time && target <= to.time) {
        const span = to.time - from.time;
        const k = span > 0 ? (target - from.time) / span : 1;
        return {
          ...to,
          racers: lerpRacers(from.racers, to.racers, k),
          cars: lerpCars(from.cars, to.cars, k),
          // People walk slowly enough that the newest frame will do;
          // interpolating them would only smear a launched body mid-flight.
          peds: to.peds,
        };
      }
    }
    return newest.message;
  }
}
