// Opposition brains. Rivals race and brawl; cops only care about you.
//
// Each AI re-plans its target lane a few times a second (staggered per rider so
// the cost is spread across frames) and steers toward it in between.

import { RIVALS, TRACK, BIKE, NITROUS, POLICE } from './config';
import { clamp } from './mathx';
import { smoothstep } from './centreline';
import { isRiding, speedCap } from './racer';
import { canAttack, startAttack } from './combat';
import type { TrafficSystem } from './traffic';
import type { AiState, Racer, RacerInput, Rng } from './types';
import type { Track } from './track';

/** How far to one side of somebody you ride to hit them, in metres. */
const ARM = 2.2;
/** Metres past them before it is no longer worth dropping back. */
const STATION = 9;
/** The two at the ends are the third lane of an expressway, and elsewhere the second. */
const LANE_CANDIDATES = [-11.25, -7.2, -4.6, -2.1, 0, 2.1, 4.6, 7.2, 11.25];
const PLAN_INTERVAL = 0.22;
/** How far ahead it looks for traffic, in metres. */
const SIGHT = 190;
/** How far ahead the AI reads the road layout, in metres. */
const LOOKAHEAD = 110;
/** How far up the road, in seconds, the AI reads the pace and the line. */
const REACTION = 0.12;
/**
 * Below this pace a stretch is a corner and the line through it matters; above
 * the second it is a straight and any lane is as good as another.
 */
const CORNER_PACE = [34, 62] as const;

/**
 * Where a patrol pulls in beside a rider who has gone down: off to their
 * right, or their left if the right is off the tarmac. Falls back to the
 * rider's own line when there is nowhere to pull in at all, which is better
 * than parking in a ditch.
 */
export function parkSpotBeside(rider: Racer, track: Track): number {
  for (const side of [1, -1]) {
    const lateral = rider.lateral + side * POLICE.parkOffset;
    if (!track.isOffRoad(lateral, rider.s)) return lateral;
  }
  return rider.lateral;
}

/**
 * Pull over and stop. A patrol that has put you on the ground stops chasing:
 * it pulls up beside the crash, kills its speed and sits there. Without this
 * the cop stayed on the racing AI and carried on down the road while the
 * arrest ran off a timer somewhere behind it.
 */
export function copParkInput(cop: Racer, targetS: number, targetLateral: number): RacerInput {
  const ahead = targetS - cop.s;
  const steer = clamp((targetLateral - cop.lateral) * 0.6, -1, 1);
  // Creep the last few metres, then stand on the brakes. The gate on current
  // speed is the whole trick: throttle is a fraction of top speed rather than
  // a force, so an ungated 0.3 does not mean "roll gently", it means "settle
  // at 0.3 of a superbike" - the patrol would pull away from the crash at
  // 75 km/h. Pulsing it under a walking pace is what actually creeps.
  // There is no reverse, so an overshoot just parks a little further on.
  const creeping = ahead > POLICE.parkTolerance && cop.speed < POLICE.parkCreepSpeed;
  // From any distance, as late as will still stop them there.
  const late = Math.sqrt(2 * POLICE.parkBrake * Math.max(0, ahead - 1));
  const rolling = !creeping && ahead > POLICE.parkTolerance && cop.speed < late;
  return {
    throttle: creeping ? 0.12 : rolling ? 0.3 : 0,
    brake: creeping || rolling ? 0 : 1,
    steer,
    attackLeft: false,
    attackRight: false,
    nitrous: false,
  };
}

/** The slice of the World the AI is allowed to see. */
export interface AiWorldView {
  track: Track;
  traffic: TrafficSystem;
  /** The rider this world revolves around - see World.chased. */
  chased: Racer;
  racers: readonly Racer[];
  aggressionScale: number;
  rng: Rng;
}

export function createAiState(rng: Rng): AiState {
  return {
    planTimer: rng.range(0, PLAN_INTERVAL),
    desiredLateral: 0,
    braking: 0,
    nitrous: false,
    attackUrge: 0,
    beside: null,
    besideFor: 0,
    patience: rng.range(...RIVALS.sizeUp),
    giveUpTimer: 0,
    bustProgress: 0,
    escapeTimer: 0,
  };
}

/** How far ahead a corridor is clear of traffic, in metres (capped at SIGHT). */
function clearAhead(s: number, lateral: number, traffic: TrafficSystem): number {
  let best = SIGHT;
  for (const car of traffic.cars) {
    if (!car.active || traffic.isElsewhere(car)) continue;
    if (Math.abs(car.lateral - lateral) > 2.6) continue;
    const gap = car.s - s;
    if (gap < -6 || gap > SIGHT) continue;
    // Oncoming closes far faster than it looks - weight it accordingly.
    const weighted = car.dir === -1 ? gap * 0.45 : gap;
    if (weighted < best) best = Math.max(0, weighted);
  }
  return best;
}

function planLane(r: Racer, world: AiWorldView, ai: AiState): void {
  const { traffic, track } = world;
  let bestScore = -Infinity;
  let bestLateral = r.lateral;

  // Where a median splits the road the lanes move outward, and the middle is
  // no longer a place you can ride. Look ahead as well as underfoot: a fork
  // has to be committed to before it opens, or the rider arrives at the island
  // still straddling the middle.
  // Candidates must be in the same frame as the traffic we are about to check
  // them against - that is, the median HERE. The look-ahead only decides which
  // side of a coming fork to commit to; using it to place the lanes as well
  // put the AI's idea of a clear lane metres away from where the cars are.
  const median = track.medianAt(r.s);
  const ahead = Math.max(median, track.medianAt(r.s + LOOKAHEAD));
  // Commit to the side already being ridden; near the middle, take the right,
  // which is the side the race runs on.
  const committed = ahead > 0 ? (r.lateral < -3 ? -1 : 1) : 0;

  // Round a corner there is a right place to be. It joins the other lanes as
  // one more to choose between, so a car sitting on it still sends them wide.
  const cornering = 1 - smoothstep(
    (track.pace.speedAt(r.s + r.speed * 0.5) - CORNER_PACE[0]) / (CORNER_PACE[1] - CORNER_PACE[0]),
  );
  const line = track.pace.lineAt(r.s + r.speed * 0.35);
  const usual = LANE_CANDIDATES.length;

  for (let i = 0; i < usual + (cornering > 0 ? 1 : 0); i++) {
    const cand = i < usual ? track.laneAt(LANE_CANDIDATES[i], r.s) : line;
    if (cand > track.edgeAt(r.s, 1) - 1.2 || -cand > track.edgeAt(r.s, -1) - 1.2) continue;
    if (median > 0 && Math.abs(cand) < median + 1.2) continue;
    if (committed !== 0 && Math.sign(cand) !== committed && Math.abs(cand) > 0.5) continue;
    let score = clearAhead(r.s, cand, traffic);
    // Staying on the tarmac and not swerving wildly are both worth something.
    score -= Math.abs(cand - r.lateral) * 1.6;
    // Nor is changing your mind.
    if (Math.abs(cand - ai.desiredLateral) < 0.5) score += 9;
    // Cars coming the other way live on the left; rivals prefer the right half.
    if (cand < -1) score -= 12;
    score -= Math.abs(cand - line) * 7 * cornering;

    if (r.kind === 'cop') {
      score -= Math.abs(cand - world.chased.lateral) * 6;
    } else if (ai.attackUrge > 0.5) {
      const target = world.chased;
      if (isRiding(target) && Math.abs(target.s - r.s) < 26) {
        // Next to them, at arm's length. Not where they are.
        score -= Math.abs(Math.abs(cand - target.lateral) - ARM) * 3.2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestLateral = cand;
    }
  }
  ai.desiredLateral = bestLateral;
  const clear = clearAhead(r.s, r.lateral, traffic);
  // The quicker, the sooner: it takes a second to get a bike over to the next lane.
  ai.braking = clear < 14 + r.speed * 0.45 ? 1 : 0;
  ai.nitrous = Math.min(clear, clearAhead(r.s, bestLateral, traffic)) >= NITROUS.aiRoom
    && worthLighting(r, world);
}

/**
 * Can everything as far as they need be ridden with it lit? The pace already
 * allows for slowing down to the next corner, so this is all there is to ask.
 */
function straightAhead(r: Racer, track: Track): boolean {
  for (let m = 0; m <= NITROUS.aiRoom; m += 22) {
    if (track.pace.speedAt(r.s + m) < BIKE.maxSpeed * BIKE.boostMultiplier) return false;
  }
  return true;
}

/**
 * Is there anybody to use it on, and road to use it in?
 *
 * Decided with the lane rather than every tick, so a rider lights it and stays
 * on it instead of flickering over the edge of one of these rules.
 */
function worthLighting(r: Racer, world: AiWorldView): boolean {
  if (r.nitrousSpent || (!r.firing && r.nitrous < NITROUS.aiLight)) return false;
  if (world.track.isOffRoad(r.lateral, r.s) || !straightAhead(r, world.track)) return false;

  const behind = world.chased.s - r.s;
  if (r.kind === 'cop') return isRiding(world.chased) && behind > NITROUS.copGap;
  // The rest of the field is there to be raced. One that lights it to vanish
  // over the horizon is one you never see again.
  if (r !== world.chased && behind < -NITROUS.aiLead) return false;
  return world.racers.some((other) => {
    if (other === r || !isRiding(other)) return false;
    const gap = other.s - r.s;
    return gap > 0
      ? gap > NITROUS.aiClose && gap < NITROUS.aiChase
      : gap > -NITROUS.aiEscape;
  });
}

/** Rubber banding keeps the pack in play without making it obvious. */
function catchupScale(r: Racer, player: Racer): number {
  const gap = player.s - r.s;
  const t = clamp(gap / RIVALS.catchupRange, -1, 1);
  return 1 + t * RIVALS.catchupGain;
}

function nearestVictim(r: Racer, world: AiWorldView): Racer | null {
  let best: Racer | null = null;
  let bestDist = RIVALS.attackRange;
  for (const other of world.racers) {
    if (other === r || !isRiding(other)) continue;
    if (r.kind === 'cop' && other.kind !== 'player') continue;
    if (other.kind === 'cop') continue;
    const ds = Math.abs(other.s - r.s);
    if (ds > RIVALS.attackRange) continue;
    const dx = Math.abs(other.lateral - r.lateral);
    if (dx > 3.4) continue;
    // Whoever they have been riding beside, rather than whoever is an inch nearer now.
    if (other.id === r.ai?.beside) return other;
    const d = ds + dx;
    if (d < bestDist) {
      bestDist = d;
      best = other;
    }
  }
  return best;
}

/**
 * Count how long they have been riding beside whoever it is. Falling back for a moment
 * loses them that moment and no more; getting clean away, or somebody else coming
 * between, and it starts again.
 */
function sizeUp(ai: AiState, victim: Racer | null, world: AiWorldView, dt: number): void {
  if (victim && victim.id === ai.beside) {
    ai.besideFor += dt;
    return;
  }
  if (!victim) {
    ai.besideFor -= dt;
    if (ai.besideFor > 0) return;
  }
  ai.beside = victim?.id ?? null;
  ai.besideFor = 0;
  ai.patience = world.rng.range(...RIVALS.sizeUp);
}

/** Not while they are getting over the last one, nor when somebody else's is on its way. */
function isFair(r: Racer, victim: Racer, world: AiWorldView): boolean {
  if (victim.sinceDamage < RIVALS.mercy) return false;
  return !world.racers.some((o) =>
    o !== r && o !== victim && o.attackTimer > 0 && Math.abs(o.s - victim.s) <= RIVALS.attackRange);
}

export function aiInput(r: Racer, world: AiWorldView, dt: number): RacerInput {
  const input: RacerInput = {
    throttle: 1,
    brake: 0,
    steer: 0,
    attackLeft: false,
    attackRight: false,
    nitrous: false,
  };
  const ai = r.ai;
  if (!ai || !isRiding(r)) return input;

  ai.planTimer -= dt;
  if (ai.planTimer <= 0) {
    ai.planTimer = PLAN_INTERVAL;
    planLane(r, world, ai);
  }

  // --- speed ------------------------------------------------------------
  const cap = speedCap(r, world.track);
  let targetSpeed: number;
  if (r.kind === 'cop') {
    const gap = world.chased.s - r.s;
    if (world.chased.state === 'down') {
      // Ease up and park next to the rider on the floor rather than
      // overshooting them at 250 km/h.
      targetSpeed = Math.min(cap, Math.sqrt(2 * POLICE.parkBrake * Math.max(0, gap)));
    } else {
      // Otherwise pace them and close the gap, but not infinitely fast.
      targetSpeed = Math.min(cap, Math.max(world.chased.speed + 7, BIKE.maxSpeed * 0.72));
    }
  } else {
    targetSpeed = cap * clamp(catchupScale(r, world.chased), 0.82, 1.12);
    // Somebody spoiling for it does not go by. They ride level until they have had
    // their swing, and can be seen to.
    const { chased } = world;
    const ahead = r.s - chased.s;
    if (r !== chased && ai.attackUrge > 0.55 && isRiding(chased) && ahead > -STATION && ahead < STATION
      && Math.abs(r.lateral - chased.lateral) < 5) {
      const level = chased.speed - ahead * 1.6;
      ai.braking = Math.max(ai.braking, r.speed > level + 5 ? 1 : 0);
      targetSpeed = Math.min(targetSpeed, Math.max(level, 20));
    }
  }
  // Nobody goes into a corner faster than it can be ridden. The quicker the
  // rider the nearer they cut it.
  const [careful, brave] = RIVALS.corner;
  const nerve = r.kind === 'cop' ? brave : clamp(r.speedScale, careful, brave);
  const safe = world.track.pace.speedAt(r.s + r.speed * REACTION) * nerve;
  targetSpeed = Math.min(targetSpeed, safe);
  input.throttle = r.speed < targetSpeed ? 1 : 0.35;
  input.brake = ai.braking && r.speed > 30 ? 0.55 : 0;
  if (r.speed > safe) {
    input.throttle = 0;
    input.brake = Math.max(input.brake, clamp((r.speed - safe) / 4, 0.15, 1));
  }
  input.nitrous = ai.nitrous && input.brake === 0;

  // --- steering ----------------------------------------------------------
  let desired = ai.desiredLateral;
  if (r.kind === 'cop') {
    // Follow the player onto whichever side of a fork they took.
    const { track } = world;
    desired = clamp(world.chased.lateral, 1 - track.edgeAt(r.s, -1), track.edgeAt(r.s, 1) - 1);
  }
  // The bike looks after the corner. All there is to ask for is the lane.
  // Near enough is near enough, and on the way there counts: or they would hunt about
  // for the exact middle of it all race.
  const off = desired - r.lateral - r.across * 0.3;
  input.steer = Math.abs(off) < 0.3 ? 0 : clamp(off * 0.2, -1, 1);

  // --- violence -----------------------------------------------------------
  const aggression = r.kind === 'cop' ? 1.4 : r.aggression * world.aggressionScale;
  ai.attackUrge = clamp(ai.attackUrge + dt * aggression * 0.5, 0, 1.2);
  const victim = nearestVictim(r, world);
  sizeUp(ai, victim, world, dt);
  if (victim && canAttack(r) && ai.attackUrge > 0.55 && ai.besideFor >= ai.patience && isFair(r, victim, world)) {
    const dir = victim.lateral >= r.lateral ? 1 : -1;
    if (world.rng() < aggression * 0.35) {
      startAttack(r, dir);
      ai.attackUrge = 0;
      ai.besideFor = 0;
      ai.patience = world.rng.range(...RIVALS.sizeUp);
      if (dir > 0) input.attackRight = true;
      else input.attackLeft = true;
    }
  }

  return input;
}
