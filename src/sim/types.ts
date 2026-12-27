// Shared simulation types. The renderer, audio layer and UI all read these, so
// renaming a field here surfaces every call site at build time.

export type RacerKind = 'player' | 'rival' | 'cop';
export type RacerState = 'ride' | 'down' | 'finished' | 'busted';
/**
 * What a downed rider is doing. The whole sequence, in order: hit the deck and
 * slide (distance set by how fast you were going), pick yourself up, walk back
 * to the bike, haul it upright, get on, ride away.
 */
export type RiderPhase = 'tumble' | 'standing' | 'running' | 'lifting' | 'mounting';
export type WeaponType = 'fist' | 'club' | 'baton';
export type PickupKind = 'health' | 'club';
/**
 * How YOUR race is going: the three endings are yours alone, which is exactly
 * what made them the wrong thing to put on the wire.
 */
export type RaceState = 'countdown' | 'racing' | 'finished' | 'busted' | 'wasted';

/**
 * How THE race is going, which is what every rider in a room shares.
 *
 * The host's own ending is nobody else's business - somebody has to cross the
 * line first, and when the host did, every guest used to be handed the host's
 * verdict as if it were their own: a host who got arrested put BUSTED up on
 * seven other screens. This travels instead, and each rider reads their own
 * ending off their own bike.
 */
export type RacePhase = 'countdown' | 'racing' | 'complete';
export type EndReason = 'finished' | 'busted' | 'wasted';
export type DifficultyKey = 'easy' | 'normal' | 'hard';
export type CrashCause = 'traffic' | 'barrier';

/** Deterministic PRNG with a few conveniences hung off it. */
export interface Rng {
  (): number;
  range(lo: number, hi: number): number;
  int(lo: number, hi: number): number;
  pick<T>(arr: readonly T[]): T;
  chance(p: number): boolean;
}

export interface RacerInput {
  throttle: number;
  brake: number;
  steer: number;
  attackLeft: boolean;
  attackRight: boolean;
  /** Held, not pressed: it burns for as long as it is down. */
  nitrous: boolean;
}

export interface AiState {
  planTimer: number;
  desiredLateral: number;
  braking: number;
  /** Whether the last plan wanted the nitrous lit. */
  nitrous: boolean;
  attackUrge: number;
  /** Who they are riding beside, for how long, and how long they will leave it. */
  beside: number | null;
  besideFor: number;
  patience: number;
  giveUpTimer: number;
  bustProgress: number;
  escapeTimer: number;
}

export interface Racer {
  id: number;
  kind: RacerKind;
  name: string;
  color: number;

  /** Distance travelled along the track centreline, in metres. */
  s: number;
  /** Signed offset from the centreline; positive is the rider's right. */
  lateral: number;
  speed: number;
  lean: number;

  speedScale: number;
  aggression: number;

  health: number;
  maxHealth: number;
  state: RacerState;
  downTimer: number;
  downSeverity: number;
  sinceDamage: number;
  stagger: number;
  staggerPush: number;

  attackTimer: number;
  attackCooldown: number;
  attackDir: -1 | 0 | 1;
  swingResolved: boolean;
  weapon: WeaponType;
  weaponTimer: number;
  /** Seconds left of the launch boost off a clean start. */
  boostTimer: number;
  /** What is in the nitrous tank, 0..1. */
  nitrous: number;
  /** Burning right now. */
  firing: boolean;
  /** Run dry, and shut until it is back to NITROUS.relight. */
  nitrousSpent: boolean;
  /** Seconds since it last burned. */
  nitrousRest: number;

  wheelAngle: number;
  bumpCooldown: number;
  /** Stops a sustained barrier graze re-damaging you every single tick. */
  scrapeCooldown: number;
  /** Seconds until the engine pulls properly again, knocked out of its stride. */
  bogged: number;
  /** Metres a second across the road, to the right: a bike leant over is going somewhere. */
  across: number;
  /** What leaning is doing about the bend, and for the rider, m/s². See `turn`. */
  hold: number;
  push: number;
  /** Where the bars are, -1 to 1. A key is all or nothing, and hands are not. */
  bars: number;
  /** 1 to 6, and seconds left of changing up. */
  gear: number;
  shifting: number;
  /** In the still air behind somebody, 0..1. */
  draft: number;
  /** Past what the tyres will hold, as a share of it. */
  slide: number;
  /** Metres the rider is currently separated from their bike. */
  /**
   * Height of the bike above the road, in metres.
   *
   * Only ever non-zero for a moment: clipping somebody sends the front wheel
   * up and the bike comes straight back down. Lives on the racer rather than
   * in the renderer so it travels in a snapshot - a guest has to see the
   * rider in front of them get launched too.
   */
  hop: number;
  /** Vertical speed, m/s. Gravity brings it back. */
  hopVel: number;
  riderThrow: number;
  riderThrowTarget: number;
  /** Sideways displacement of the rider - a barrier crash throws them over it. */
  riderLateralThrow: number;
  riderPhase: RiderPhase;
  place: number;
  finishTime: number | null;
  knockdowns: number;
  hitsLanded: number;
  bestSpeed: number;
  ai: AiState | null;
}

export interface CarType {
  key: string;
  length: number;
  width: number;
  height: number;
  weight: number;
}

export interface Car {
  id: number;
  s: number;
  lateral: number;
  /** Always positive; combine with `dir` for signed track-space velocity. */
  speed: number;
  dir: 1 | -1;
  type: CarType;
  color: number;
  laneIndex: number;
  active: boolean;
  swerve: number;
  swervePhase: number;
  /** Speed the driver wants to travel at, before braking. */
  cruise: number;
  /** 0..1 how hard they are currently on the brakes. */
  brake: number;
}

export interface Pickup {
  id: number;
  s: number;
  lateral: number;
  type: PickupKind;
  taken: boolean;
}

export interface TrackSample {
  x: number;
  y: number;
  z: number;
  heading: number;
  curvature: number;
}

export interface StandingEntry {
  name: string;
  place: number;
  time: number | null;
  isPlayer: boolean;
  s: number;
}

export interface RaceResult {
  reason: EndReason;
  place: number;
  time: number;
  distance: number;
  raceDistance: number;
  topSpeed: number;
  takedowns: number;
  crashes: number;
  standings: StandingEntry[];
}

/**
 * Everything the sim reports upward. The renderer and audio layer switch on
 * `type`, so adding a case here forces both to acknowledge it.
 */
export type SimEvent =
  | { type: 'countdown'; value: number }
  | { type: 'go' }
  | { type: 'holeshot' }
  | { type: 'remount'; racer: Racer }
  | { type: 'crash'; racer: Racer; cause: CrashCause; car?: Car; closing?: number; fatal: boolean }
  | { type: 'scrape'; racer: Racer; car: Car; fatal: boolean }
  /** Up the kerb of the middle of a roundabout, and into the air. */
  | { type: 'jump'; racer: Racer }
  | { type: 'bump'; a: Racer; b: Racer }
  | { type: 'hit'; attacker: Racer; victim: Racer; damage: number; weapon: WeaponType; fatal: boolean; dir: -1 | 1 }
  | { type: 'whiff'; attacker: Racer; dir: -1 | 1 }
  | { type: 'pickup'; racer: Racer; pickup: Pickup; kind: PickupKind }
  | { type: 'finish'; racer: Racer }
  | { type: 'placeChange'; place: number; from: number }
  | { type: 'nearMiss'; racer: Racer; car: Car }
  | { type: 'copSpawn'; cop: Racer }
  | { type: 'copGiveUp'; cop: Racer; reason: 'beaten' | 'outrun' }
  | { type: 'pedestrianHit'; racer: Racer; pedestrian: PedestrianRef; impact: number }
  | { type: 'raceEnd'; reason: EndReason; result: RaceResult };

/** Structural shape of a pedestrian, kept here to avoid a circular import. */
export interface PedestrianRef {
  id: number;
  s: number;
  lateral: number;
  kind: string;
}

export type SimEventType = SimEvent['type'];
