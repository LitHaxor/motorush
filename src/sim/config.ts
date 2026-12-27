// Central tuning table. Everything gameplay-related lives here so the feel of
// the game can be adjusted without hunting through the simulation code.

import type { DifficultyKey } from './types';

/**
 * How long a race is, in metres.
 *
 * Seven kilometres, the same at every difficulty. Races used to run 10-13km
 * and stretched past the point where a lead means anything: whoever was in
 * front at 4km had a minute of empty road to sit in, and the rider behind had
 * no way back. At 7km the field is still together when the finish arrives, so
 * a late overtake decides it - which is the whole point of racing somebody.
 *
 * Difficulty is expressed in the things that actually make a race hard -
 * rival speed, traffic, how willing they are to hit you, and how quickly the
 * police take an interest - rather than in how long you have to keep it up
 * for. A longer race was never harder, only slower.
 */
export const RACE_DISTANCE = 7000;

export const TRACK = {
  /** Distance to the finish line, in metres. */
  raceDistance: RACE_DISTANCE,
  /** Extra track generated past the finish so the world does not end abruptly. */
  runout: 600,
  /** Half the drivable asphalt width, in metres. */
  halfWidth: 9,
  /** Lateral distance past the asphalt edge before you hit scenery and crash. */
  shoulder: 4.5,
  /** Centreline is sampled at this spacing and interpolated in between. */
  sampleStep: 2,

  // --- the shape of the road ----------------------------------------------
  // Layers of noise. `size` is roughly how many metres of road one swing
  // takes; `amp` is how far it swings - radians of direction for the bends (see
  // `rawHeading` in track.ts for why), metres of height for the hills.
  sweepers: { amp: 0.75, size: 420 },
  corners: { amp: 0.5, size: 200 },
  /**
   * How much the corners swell and fade along the road. This is what puts a
   * twisty stretch next to a fast one instead of spreading them evenly.
   */
  cornerVariety: { amp: 0.6, size: 900 },
  /** No corner is ever tighter than this, in metres. */
  minRadius: 159,
  climbs: { amp: 14, size: 620 },
  crests: { amp: 4, size: 260 },
  laneCentres: [-6.75, -2.25, 2.25, 6.75],

  // --- divided sections ---------------------------------------------------
  /**
   * Some stretches are a divided highway with a median down the middle. The
   * road keeps its overall width; the centre simply stops being drivable, so
   * the lane layout and all the traffic logic are unaffected.
   */
  medianHalfWidth: 1.7,
  medianLength: [500, 1050] as [number, number],
  medianGap: [800, 1700] as [number, number],
  /**
   * Some splits are wide enough to be an island, with a route either side of
   * it. The carriageways move outward to make room, so each keeps its full
   * width and the player genuinely picks a side.
   */
  forkHalfWidth: 9,
  forkChance: 0.45,
  /** A fork runs for a kilometre or more: committing to a side has to matter. */
  forkLength: [850, 1700] as [number, number],
  /** Slack left around a split when its biome is stretched to cover it. */
  splitBiomeMargin: 70,
  /** Distance over which the median opens up and closes again. */
  medianRamp: 130,
  /** Narrower than this and the median is paint, not grass. */
  medianMinEffective: 1.0,
  /** Clipping the edge of the median is fine; only being in it counts. */
  medianForgiveness: 0.45,
  /** Once an island is this wide it is planted, and hitting it is a crash. */
  forkImpassableFrom: 3.5,

  /**
   * A divided stretch through open country is an expressway: a lane more each
   * way, a hard shoulder, and a concrete barrier down the middle.
   */
  express: {
    /** Tarmac added to each side for the third lane. */
    widen: 3.9,
    /** Middles of the lanes, out from the central reserve. */
    lanes: [2.15, 6.45, 10.75] as [number, number, number],
    /** Paved past the edge line, and good to ride on. */
    hardShoulder: 2.8,
    /** The barrier starts where the reserve is this wide, and is solid out to here. */
    barrierFrom: 1.2,
    barrierReach: 0.85,
  },

  /** How far the sea sits below the road along a coast section. */
  coastDrop: 2.6,
};

export const BIKE = {
  maxSpeed: 74, // m/s (~266 km/h)
  /** What the back tyre will take before the front comes up, m/s². */
  traction: 11.8,
  /** Watts for each kilogram of bike and rider. Past traction, it is this over the speed. */
  power: 560,
  /** Off the throttle, what the engine holds it back with, on top of the air. */
  engineBrake: 2.6,
  /** Both brakes, hard, in the dry. */
  brakes: 13,
  /** Seconds the drive is let go for at a change up, and what is left of it meanwhile. */
  shift: 0.09,
  shiftPull: 0.2,
  /** Share of the air taken off by somebody close in front, and what that is worth. */
  tow: 0.38,
  towed: 1.12,
  /** Metres a second across the road, at full lock and full speed. */
  steerSpeed: 12.5,
  steerLowSpeed: 0.34, // fraction of that at a standstill
  /** How soon it is going across the road as fast as it was asked to, in seconds. */
  settle: 0.22,
  /**
   * And the most it will hurry to, m/s², for this share of it when the bars are barely
   * turned, and this share when it is only coming back.
   */
  flick: 18,
  nudge: 0.12,
  calm: 0.6,
  /** How quickly hands put the bars over, and let them come back, in full locks a second. */
  hands: [3.6, 6] as [number, number],
  /** How quickly it can be laid over, at a walk and flat out, m/s² of turning a second. */
  roll: [190, 130] as [number, number],
  /** Radians over for each m/s² of moving across, and how soon it gets there, per second. */
  nod: 0.022,
  supple: 11,
  /** What the tyres will hold round a bend, in the dry, m/s². */
  grip: 27,
  /** Share of a bend the camber looks after, fading out between these two, per metre. */
  camber: 0.72,
  camberUntil: [1 / 130, 1 / 60] as [number, number],
  /** Speed a tyre that has let go scrubs off, m/s², by the time it is well past it. */
  slideDrag: 9,
  /** What is left of it on dirt. */
  dirt: 0.6,
  /** How much of that is gone with the brakes full on. */
  brakeShare: 0.74,
  /**
   * How fast speed comes off when the surface will no longer carry it, m/s^2.
   * All at once, running onto the gravel was the best brake on the bike.
   */
  scrub: 14,
  offroadGrip: 0.56, // speed multiplier once both wheels are on dirt
  offroadRumble: 2.4,
  /** As far over as it goes, in radians. */
  leanMax: 1.04,
  /** How strongly gradient pulls on you. 1 would be true gravity; this is
   *  arcade, so it is exaggerated enough to feel without being punishing. */
  slopeFactor: 2.4,
  /** Top speed multiplier allowed while descending. */
  downhillOverspeed: 1.1,
  /** Top speed while nitrous is burning, or off a clean launch. */
  boostMultiplier: 1.26,
};

/**
 * Every bike carries a tank that refills itself. Holding the button burns it;
 * riding well - fast, close, and with your fists - is what fills it again.
 */
export const NITROUS = {
  /** Seconds a full tank lasts. */
  burnTime: 3.2,
  /** How much harder the bike pulls while it is lit. */
  accelGain: 1.7,
  /**
   * What is over the ordinary top speed when the valve shuts goes into the wind
   * at this rate, m/s². Gentler than `BIKE.scrub`, which is the ground's doing:
   * at that, letting go of the button would stop you harder than the brakes.
   */
  bleed: 12,
  /**
   * How long after a burn a rider can still honestly be going faster than an
   * engine alone would take them, in seconds. Just over what `bleed` needs.
   */
  overrun: 2.6,
  /** Seconds after the valve shuts before the tank starts to fill. */
  refillDelay: 1.2,
  /** Tanks per second, standing still and flat out. */
  refill: [0.025, 0.075] as [number, number],
  /** An emptied tank stays shut until it is back to this. */
  relight: 0.25,
  /** Put back for passing a car with less than `missGap` metres to spare... */
  nearMiss: 0.14,
  missGap: 0.95,
  /** ...if you were closing on it at least this fast, m/s. */
  missSpeed: 14,
  /** Put back for a punch that lands. */
  punch: 0.12,

  // --- how the computer riders use theirs ---------------------------------
  /** They save up at least this much before lighting it. */
  aiLight: 0.55,
  /** Metres of straight and of empty lane they want in front of them. */
  aiRoom: 110,
  /** Somebody this far up the road is worth chasing... */
  aiChase: 160,
  /** ...until they are this near, when it would only carry you past. */
  aiClose: 60,
  /** Somebody this close behind is worth getting away from. */
  aiEscape: 28,
  /** A rival already this far clear of you leaves it alone. */
  aiLead: 50,
  /** A patrol only lights it to close a gap, never to sit on your tail. */
  copGap: 55,
};

export const COMBAT = {
  reach: 3.0, // longitudinal reach, metres
  lateralReach: 3.6, // sideways reach, metres
  cooldown: 0.42,
  windup: 0.09,
  swingTime: 0.26,
  fistDamage: 11,
  clubDamage: 27,
  // Cops are trying to pull you over, not kill you. A baton that hit as hard
  // as a club would empty your health bar before a bust could ever land.
  batonDamage: 14,
  staggerTime: 0.55,
  knockLateral: 1.35, // sideways shove applied to whoever gets hit
  speedPenalty: 0.94, // victim's speed multiplier on a clean hit
  weaponDuration: 22, // seconds a picked-up club lasts
};

export const HEALTH = {
  max: 100,
  regenDelay: 4.5,
  regenRate: 1.6,
  // A crash costs you time (you are on the tarmac for seconds); health is
  // mostly something you lose in a fight, not to scenery.
  crashDamage: 9,
  scrapeDamage: 5,
  barrierDamage: 8,
};

export const CRASH = {
  /** Closing speed above which a collision becomes a full crash. */
  hardImpactSpeed: 15,
  /**
   * Speed above which clipping the barrier throws you off. Below it you just
   * grind along it and lose speed - being binned at walking pace for touching
   * a guardrail is not a crash, it is an annoyance.
   */
  barrierCrashSpeed: 18,
  /** The same at a street corner, where everybody meets it at a glancing angle. */
  cornerCrashSpeed: 37,
  /** Minimum gap between barrier scrapes doing damage. */
  scrapeInterval: 0.4,
  playerDownTime: 2.3,
  rivalDownTime: 2.9,
  knockoutDownTime: 3.6,
  /** Speed you are put back on the bike with. */
  remountSpeed: 9,
  /** Metres you lose when you go down. */
  setback: 6,
  /** Clear road wanted in front of somebody getting back on, and behind, in metres. */
  remountAhead: 30,
  remountBehind: 20,
  rivalRespawnHealth: 45,

  // --- going down -------------------------------------------------------
  /** How long the rider tumbles before scrambling up, at zero severity. */
  tumbleTime: 0.55,
  tumbleSeverityGain: 0.45,
  /** Rivals are in less of a hurry to get up than you are. */
  rivalTumbleScale: 1.35,
  /** Extra time on the floor when a hit knocks you out cold. */
  knockoutExtra: 1.2,
  /** Metres the rider is thrown, per m/s of speed at the moment of impact. */
  throwPerSpeed: 0.2,
  throwMin: 1.5,
  throwMax: 16,
  /** How fast the rider runs back to the bike. */
  riderRunSpeed: 5.5,
  /** Getting back on your feet. */
  standTime: 0.55,
  /** Hauling the bike back upright. */
  liftTime: 0.85,
  /** Swinging a leg over and settling. */
  mountTime: 0.45,
  /** How far sideways a heavy crash throws the rider - over the guardrail. */
  lateralThrow: 3.4,
  /**
   * Fraction of your speed you keep when you hit the deck. You tumble and
   * slide rather than stopping dead, so a 250 km/h crash throws you a long
   * way down the road and a slow one barely moves you.
   */
  slideRetain: 0.55,
  /** How fast the slide scrubs off. Lower means a longer tumble. */
  slideDrag: 2.1,
  /**
   * How wide a bike on its side runs out of a bend, as the seconds it has been
   * going straight on for. There are no tyres under it to take it round.
   */
  slideWide: 0.4,
  /** How fast it scrubs off with a barrier to grind along as well. */
  slideGrind: 4,
  /** How much longer a heavy crash keeps you down than a light one. */
  severityTimeGain: 0.5,
  /**
   * The rider picks the bike up by themselves; holding the throttle makes
   * them hustle back to it, so recovery is partly in the player's hands.
   */
  hustleBonus: 0.9,
};

/**
 * How a city street is laid out, measured outward from the tarmac edge.
 *
 * These used to be three independent numbers in three files - the pavement in
 * roadmesh, the buildings in scenery, the walkers in pedestrians - and they
 * had drifted apart: the pavement stopped 2.45m short of the buildings so a
 * strip of parkland grass ran through every city, and the people strolling
 * along it were placed past the building line, standing inside the walls.
 */
export const CITY = {
  /** Pavement runs from the kerb out to meet the building line exactly. */
  pavementWidth: 10.2,
  /** Nearest building face. Same number, so the two always meet. */
  buildingSetback: 10.2,
  /**
   * Where people on foot walk. A bike can get as far as 4.5; past that is a
   * lane of parked cars and café tables, then the kerb, then this, then the
   * buildings at 10.2 - so nobody is in the road, in a car or in a wall.
   */
  walkway: [7.6, 9.6] as [number, number],
  /**
   * Pavement along the island edge of a divided city street.
   *
   * Where the road splits, each carriageway is treated as a street in its own
   * right: kerb and pavement on both sides, with a block of buildings down the
   * middle instead of a strip of lawn. Narrower than the outer pavement so the
   * island still has room for something to stand on.
   */
  islandPavement: 2.6,
  /** An island narrower than this is just a kerb, not a city block. */
  islandMinHalfWidth: 4,
  /**
   * How long a zebra crossing is, measured along the road.
   *
   * Shared by the paint and the people, because they had drifted apart: the
   * stripes were laid from the crossing point forward, and the walkers were
   * scattered either side of it, so half of them crossed on bare tarmac a
   * metre behind the crossing. Whatever this number is, both read it.
   */
  crossingLength: 3.2,
};

/**
 * The little hop you get from running somebody over.
 *
 * Split across two files - pedestrians.ts applies the kick, physics.ts brings
 * the bike back down - so the numbers live here where both can see them.
 */
export const HOP = {
  /** Upward kick in m/s at full speed. */
  launch: 3.4,
  /** The speed that earns all of it; slower hits scale down from here. */
  launchAt: 55,
  /** Brings the bike back down, m/s². */
  gravity: 19,
};

/**
 * What touching something at a roundabout costs, instead of a crash.
 *
 * It is the one place on the road where everybody who is late on the brakes meets
 * something solid, and being thrown off for it every time is not a corner, it is a
 * wall. The dividers and the outside are a scrape. The middle has a kerb you can
 * get up, and nothing holding you there.
 */
export const RING = {
  /** Speed kept by touching any of it, and the most that can be left, m/s. */
  keeps: 0.45,
  most: 8,
  /** The same off the middle, where some of it goes on upwards instead. */
  landing: 10,
  /**
   * And then the engine has to be gathered up again: for this many seconds it pulls
   * this much of what it should. A second is all it takes to get back what a knock
   * cost, so without this the quick way through was to hit everything flat out.
   */
  bogged: 3.4,
  pull: 0.1,
  /** Slower than this, m/s, and the kerb is just a kerb. */
  jumpFrom: 8,
  /** Upward kick, m/s: this much, this much more for each m/s, and never over the last. */
  launch: [4.4, 0.08, 7.5] as [number, number, number],
};

export const TRAFFIC = {
  // Road Rash traffic is sparse - an occasional car to dodge, not a jam.
  // Density is what makes the road readable at 250 km/h.
  // Tuned against the spawn window below. Pushing spawns further out makes
  // each car live longer, so the count had to come up to keep the road from
  // emptying; 12 lands on the same cars-per-100m the old 460 m window gave,
  // and a 48-seed balance sweep finishes at the same rate it used to.
  count: 12,
  /**
   * Cars recycle in this far ahead. It has to be past the point where you can
   * see one arrive: at the old 253 m a car was twenty pixels of solid colour
   * appearing on empty tarmac. Out here the fog has most of it, and what is
   * left is small enough that you read it as "traffic up ahead" rather than as
   * something that popped into being.
   */
  spawnAhead: 760,
  /** How much of the window ahead is eligible: the far 18% of it. */
  spawnAheadNear: 0.82,
  spawnBehind: 150,
  minGap: 70,
  sameDirSpeed: [17, 29] as [number, number],
  oncomingSpeed: [21, 33] as [number, number],
  halfLength: 2.45,
  halfWidth: 1.05,
  /** How far ahead a driver looks for a bike in their lane. */
  lookAhead: 34,
  /** Lateral band a driver treats as "in my lane". */
  avoidWidth: 2.2,
  brakeDecel: 18,
  accel: 5,
  /** Share of a motorcycle's pace a car takes a corner at. */
  corner: 0.6,
  /** How much faster than anywhere else everybody drives on an expressway. */
  express: 1.4,
  /** Gap a driver tries to leave behind a rider, in metres. */
  followGap: 7,
  /**
   * How much faster than a car the rider must be before one is recycled in
   * behind them.
   *
   * Without it, a car could be dropped sixty metres back doing thirty metres a
   * second while the rider was crawling away from a crash - and it simply
   * drove into them. A margin rather than a straight comparison so a car is
   * not spawned behind somebody it will sit level with for the next kilometre.
   */
  overtakeMargin: 4,
  /**
   * How much road ahead of EVERY rider must stay clear when a car is recycled.
   *
   * Not just the rider the car is being placed for. Traffic is recycled into
   * the far end of one rider's view, which at eight riders strung down a
   * kilometre of road is somebody else's front garden - so a car could appear
   * a few metres in front of a rider who had done nothing but be in the wrong
   * place. At racing speed this is about seven seconds of warning.
   */
  spawnClearAhead: 430,
  /** And behind, so nothing pops into a mirror either. */
  spawnClearBehind: 45,
  /** Attempts at finding a clear slot before taking the best of a bad lot. */
  spawnTries: 8,
};

export const RIVALS = {
  /** Rivals on the grid. With the player that makes an 8-strong field. */
  count: 7,
  names: [
    'VIPER', 'TANK', 'NATASHA', 'BISCUIT', 'AXEL', 'RONIN', 'SLICE',
    'HAWK', 'MERCY', 'DIESEL', 'KOJI', 'RAZOR',
  ],
  /** Per-rival skill floor/ceiling as a fraction of max speed. */
  skill: [0.93, 1.02] as [number, number],
  aggression: [0.25, 0.85] as [number, number],
  /** Share of the pace a corner is taken at, from the most careful to the bravest. */
  corner: [0.88, 1.02] as [number, number],
  /** Rubber-band: how much faster rivals go when trailing badly. */
  catchupGain: 0.1,
  catchupRange: 260,
  attackRange: 3.2,
  /**
   * Seconds somebody rides beside you before they swing, and again before the next.
   * Their temper is up long before you get there, so without this the punch landed a
   * quarter of a second after you drew level.
   */
  sizeUp: [1, 2] as [number, number],
  /** And seconds after a blow from anybody before the next of them may try. */
  mercy: 1.4,
};

export const PICKUPS = {
  spacing: [220, 480] as [number, number],
  healthAmount: 30,
  weights: { health: 0.56, club: 0.44 },
  radius: 2.6,
};

export const BIKE_HALF = { length: 1.25, width: 0.55 };

export interface DifficultyPreset {
  label: string;
  rivalSkill: number;
  traffic: number;
  aggression: number;
  distance: number;
  /** Multiplier on how fast you attract police attention. */
  police: number;
}

// Nitrous gives a rival a way back to you, so the field rides closer together
// than it used to and everybody spends longer over the police's idea of a speed
// limit. Aggression and police came down for the harder two when it went in,
// which leaves about as many finished races as there were before. So did traffic,
// once cars stopped parking behind one another: the same number of them, all
// moving, is a good many more to miss.
export const DIFFICULTY: Record<DifficultyKey, DifficultyPreset> = {
  easy: { label: 'ROOKIE', rivalSkill: 0.9, traffic: 0.65, aggression: 0.6, distance: RACE_DISTANCE, police: 1.4 },
  normal: { label: 'RASHER', rivalSkill: 1.0, traffic: 0.82, aggression: 0.75, distance: RACE_DISTANCE, police: 1.45 },
  hard: { label: 'OUTLAW', rivalSkill: 1.02, traffic: 0.88, aggression: 1.0, distance: RACE_DISTANCE, police: 1.5 },
};

export const POLICE = {
  heatMax: 100,
  /** Speed (m/s) above which you start attracting attention. */
  speedThreshold: 46,
  // Heat builds slowly: a patrol should be an event you dread a couple of
  // times a race, not a permanent escort. Heat accrues per second, so this is
  // tied to race duration: when distances went to 10-13km the races roughly
  // doubled in length and 1.7 pushed Outlaw down to a 38%% finish rate. 1.0
  // restores the intended curve at the longer distance. The bikes gather speed
  // as bikes do now, so less of a race is spent up there and it counts for more.
  speedHeat: 1.05,
  hitHeat: 7,
  crashHeat: 5,
  copHitHeat: 20,
  heatDecay: 3.0,
  spawnBehind: 65,
  /**
   * How it actually works: the patrol shadows you and waits. Go down anywhere
   * near them and they pull up alongside and arrest you on the spot. Stay on
   * two wheels and they cannot touch you.
   */
  arrestRange: 14,
  /** Distance at which the HUD starts warning you they are right there. */
  dangerRange: 60,
  /**
   * How far to the side of a downed rider the patrol pulls in. Their right
   * first; if that is off the tarmac, their left.
   */
  parkOffset: 2.8,
  /** Close enough to the spot to stand on the brakes and stay there. */
  parkTolerance: 2.0,
  /** Walking pace: how fast they creep the last few metres to the rider. */
  parkCreepSpeed: 3,
  /** Braking they allow themselves pulling up, m/s². A little under what there is. */
  parkBrake: 18,
  /**
   * How much better their brakes are than yours. They cannot arrest somebody from the
   * far end of the road, and they were doing whatever you were when you went down.
   */
  brakes: 1.9,
  /**
   * How long they will stand over a downed rider before cuffing them anyway.
   * Long enough that the arrest normally lands when you get back to the bike
   * rather than on a timer: picking yourself up, running back, hauling the
   * bike upright and swinging a leg over is roughly four seconds at a gentle
   * crash and over five after a fast one. At the old four this always fired
   * while you were still face down, which read as an instant bust rather than
   * a patrol waiting you out.
   */
  arrestPatience: 9,
  /** Lead you must hold, for `escapeTime`, to lose them. */
  escapeDistance: 185,
  escapeTime: 2.6,
  giveUpKnockdowns: 3,
};
