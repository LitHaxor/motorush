// Everything that happens when things hit each other, as the view sees it.
//
// The simulation says who went down, and when they are back up. This says what
// it looked like in between. It only ever reads the simulation: online, every
// browser has to agree about a crash, and no two would agree about where a
// wing mirror ended up.

import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { Racer, SimEvent, WeaponType } from '../../sim/types';
import { CAR_TYPES } from '../../sim/traffic';
import { clamp, damp } from '../../sim/mathx';
import type { BikeRig } from '../bikemesh';
import type { CarRig } from '../carmesh';
import { SEAT } from '../fit';
import type { Ground } from '../ground';
import type { ParticleField } from '../particles';
import { makeSkeleton, type RiderRig, type Skeleton } from '../rider';
import { standing } from '../riderbody';
import { BIKE_BITS } from './bodies';
import { Bits } from './bits';
import { Garage, Shell, Traffic } from './cars';
import { Clutter, Loose, PropStore } from './clutter';
import { Crowd, type People } from './crowd';
import { loadJolt, PhysicsWorld, STEP, type Contact, type JoltModule, type Tag } from './engine';
import { Flinch } from './flinch';
import { measure, Person, personFilter } from './person';
import { Lie, pitchAt, type Spot, type Streets } from './place';
import { placeProps } from './props';
import { Puppet, type Faller } from './puppet';
import { Spill, type Throw } from './spill';
import { closeSlip, slideDistance, throwDistance, throwSpeed } from './steer';
import { Surroundings, type Drawn, type Solidity } from './surroundings';
import { Wreck } from './wreck';

/** Bikes kept ready: the whole grid, and the law. */
const MOST_DOWN = 10;
/** Riders who get a proper body. The rest of a pile-up makes do with a puppet. */
const MOST_BODIES = 6;
/** Broken bits already flying, past which fewer are added. */
const PLENTY = 26;
/** Crashes begun in one frame. The rest of a pile-up can wait a sixtieth. */
const MOST_BEGUN = 2;
/** With more than this many down, less trouble is taken over each. */
const CROWD = 2;
/** And with more than this many, bodies stop feeling for one another. */
const HEAP = 4;
/** Crashes further away than this are left to the simple version. */
const EARSHOT = 135;
/**
 * Steps to run in one frame at most, however long the frame took. A slow frame
 * must not be answered with more work, or the next one is slower.
 */
const MOST_STEPS = 2;
/** Sparks and dust are spent on the hardest contacts first, up to this many. */
const MOST_SPARKS = 46;

export interface Rigs {
  bikes: ReadonlyMap<number, BikeRig>;
  riders: ReadonlyMap<number, RiderRig>;
  cars: ReadonlyMap<number, CarRig>;
  /** Whatever draws the people on foot. See `figureOf` for what it must give. */
  people: People;
}

/** Everything beside the road that was put up, and is there to be run into. */
export interface Standing {
  scenery: readonly Solidity[];
  features: readonly Drawn[];
  /** The pavements, if there are any towns. */
  streets: Streets | null;
}

/** What is remembered about each rider between frames. */
interface Memory {
  state: Racer['state'];
  s: number;
  lateral: number;
  speed: number;
  /** Sideways speed, which the simulation has no need of. */
  drift: number;
  lean: number;
  spill: Spill | null;
  /** Down, but too far away or one too many to be done properly. */
  simple: boolean;
  /** Down, and next in line to be thrown. */
  waiting: boolean;
  /** Drawn position less simulated, still being closed. */
  slip: Spot;
  /** Seconds left in which the race may still be making up its mind about them. */
  tender: number;
  /** Where a camera following them ought to think they are. */
  seen: Spot & { live: boolean };
  flinch: Flinch;
  health: number;
}

interface Knock {
  dir: number;
  weapon: WeaponType;
  fatal: boolean;
}

interface Impact {
  carSpeed: number | null;
  cause: 'traffic' | 'barrier' | null;
}

/** For this long after a crash, being moved is put down to the crash. */
const SETTLING = 3;
/** Further across the road than this and it is a cut, in metres. */
const ACROSS = 6.5;

/** Things that may go wrong before it is taken to be hopeless. */
const MOST_UPSETS = 3;

/** Half a motorcycle, and half of the thickest barrier there is. */
const CLEAR = 0.52;

const V = (): THREE.Vector3 => new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const v = V();
const at = V();
const spin = V();
const turn = new THREE.Quaternion();
const forward = V();
const right = V();
const clear = V();
const spot: Spot = { s: 0, lateral: 0 };
const pose: Skeleton = makeSkeleton();
const NO_SLIP: Readonly<Spot> = { s: 0, lateral: 0 };
const jitter = (by: number): number => (Math.random() - 0.5) * 2 * by;

/** Somebody on a motorcycle, as far as falling off one goes, and nothing to look at. */
function standIn(): { bike: BikeRig; rider: RiderRig } {
  const [root, chassis, steering] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
  root.add(chassis);
  return {
    bike: { root, chassis, steering, contactShadows: [], seatOffset: SEAT, setDive() {} } as unknown as BikeRig,
    rider: { root: new THREE.Group(), skeleton: standing(), apply() {} } as unknown as RiderRig,
  };
}

export class Crashes {
  readonly group = new THREE.Group();
  private readonly world: PhysicsWorld;
  private readonly bits: Bits;
  private readonly people: Person[] = [];
  private readonly puppets: Puppet[] = [];
  private readonly wrecks: Wreck[] = [];
  private readonly crowd: Crowd;
  private readonly garage: Garage;
  private readonly store: PropStore;
  private begun = 0;
  private readonly memory = new Map<number, Memory>();
  private readonly knocks = new Map<number, Knock>();
  private readonly impacts = new Map<number, Impact>();

  private race: World | null = null;
  private lie: Lie | null = null;
  private around: Surroundings | null = null;
  private traffic: Traffic | null = null;
  private clutter: Clutter | null = null;
  private rigs: Rigs | null = null;
  private clock = 0;
  private lastElapsed = 0;
  private busyBefore = false;
  private rehearsed = false;
  /** Times something has gone wrong in the middle of a frame. */
  private upsets = 0;
  /** Set if the module has died under us. Nothing here may touch it again. */
  private broken = false;
  /** Milliseconds the last frame's physics took, for the profiler. */
  cost = 0;
  /** Told when the rider on this screen runs into something loose. 0..1. */
  thump: (hard: number) => void = () => {};

  /** Null if this browser cannot run it; the view has a simpler way to crash. */
  static async load(particles: ParticleField): Promise<Crashes | null> {
    const J = await loadJolt();
    if (!J) return null;
    try {
      return new Crashes(J, particles);
    } catch (err) {
      console.warn('[motorush] physics would not start, using the simple crashes', err);
      return null;
    }
  }

  constructor(J: JoltModule, private particles: Pick<ParticleField, 'sparks' | 'dust' | 'smoke'>) {
    this.world = new PhysicsWorld(J);
    this.bits = new Bits(this.world);
    this.group.name = 'crashes';
    this.group.add(this.bits.group);
    // All made now, behind the loading screen, and never again.
    const filter = personFilter(this.world);
    const build = measure(standing());
    const tag = (surface: Tag['surface']): Tag => ({ surface, listen: true, owner: null });
    for (let i = 0; i < MOST_BODIES; i++) {
      const body = tag('body');
      const person = new Person(this.world, build, body, filter, i + 1);
      body.owner = person;
      this.people.push(person);
    }
    for (let i = MOST_BODIES; i < MOST_DOWN; i++) this.puppets.push(new Puppet());
    for (let i = 0; i < MOST_DOWN; i++) {
      const metal = tag('metal');
      const wreck = new Wreck(this.world, metal);
      metal.owner = wreck;
      this.wrecks.push(wreck);
    }
    this.crowd = new Crowd(this.world, filter, MOST_DOWN + 1);
    this.garage = new Garage(this.world);
    this.garage.stock(CAR_TYPES, 3);
    this.store = new PropStore(this.world);
  }

  /** A new race: a new road to land on. */
  enter(race: World, ground: Ground, solids: Standing, rigs: Rigs): void {
    this.leave();
    if (this.broken) return;
    this.race = race;
    this.rigs = rigs;
    this.lie = new Lie(race.track, race.biomes, ground, this.world, solids.streets);
    this.around = new Surroundings(this.world, this.lie, race.obstacles, solids.scenery, solids.features);
    this.traffic = new Traffic(this.garage, this.lie, this.bits);
    this.clutter = new Clutter(
      this.store, this.lie, placeProps(race.track, race.biomes, race.seed, race.raceDistance), this.bits,
    );
    this.group.add(this.clutter.group);
    this.lastElapsed = race.elapsed;
    this.clock = 0;
    // The first stretch is wanted at once, and there is a loading screen up.
    for (let s = 0; s < 160; s += 60) this.around.ensure(s);
    if (!this.rehearsed) this.rehearse(race);
  }

  /**
   * Run through a crash that nobody sees, behind the loading screen. The first of
   * anything is slow in a browser, several frames' worth, and the first crash of
   * an evening is not the moment to find that out.
   */
  private rehearse(race: World): void {
    this.rehearsed = true;
    const { particles } = this;
    this.particles = { sparks() {}, dust() {}, smoke() {} };
    const lie = this.lie!;
    const spills = this.people.map((person, i) => {
      const r: Racer = {
        ...race.localRacer, s: 40 + i * 5, lateral: 2 + i, speed: 25, state: 'down', riderPhase: 'tumble',
        downSeverity: 1, downTimer: 0.9, riderThrow: 0, riderThrowTarget: 9, riderLateralThrow: 1,
      };
      const p = lie.track.toWorld(r.s, r.lateral);
      const { bike, rider } = standIn();
      bike.root.position.set(p.x, p.y, p.z);
      const spill = new Spill(lie, person, this.wrecks[i], r, 45, 0);
      const push = { velocity: V().set(4, 4, -30), spin: V().set(5, 2, 3) };
      for (let k = 0; k < pose.length; k++) pose[k].copy(rider.skeleton[k]).add(bike.root.position).setY(pose[k].y + 1);
      spill.begin(pose, bike, 45, push, push, clear.set(0, 0, 0));
      return { r, bike, rider, spill };
    });
    const nobody = new THREE.Group();
    for (let i = 0; i < 260; i++) {
      for (const { r, spill } of spills) spill.guide(r, i % 2 > 0);
      this.world.step(i % 2 > 0);
      this.feel();
      for (const { r, bike, rider, spill } of spills) {
        spill.settle(r);
        r.riderPhase = i < 60 ? 'tumble' : i < 90 ? 'standing' : i < 150 ? 'running' : i < 200 ? 'lifting' : 'mounting';
        if (i > 230) r.state = 'ride';
        spill.advance(r, STEP);
        spill.show(bike, rider, nobody, null);
      }
      this.bits.update(1);
    }
    for (const { spill } of spills) spill.end();
    this.bits.clear();
    this.world.tidy();
    this.particles = particles;
  }

  leave(): void {
    if (!this.broken) {
      for (const m of this.memory.values()) m.spill?.end();
      this.crowd.clear();
      this.clutter?.dispose();
      this.around?.dispose();
      this.traffic?.dispose();
      this.bits.clear();
    }
    this.letGo();
  }

  /** Forget the race and everybody in it, without a word to Jolt. */
  private letGo(): void {
    this.memory.clear();
    this.knocks.clear();
    this.impacts.clear();
    this.race = null;
    this.lie = null;
    this.around = null;
    this.traffic = null;
    this.clutter = null;
  }

  // ---------------------------------------------------------------- events
  handle(e: SimEvent): void {
    if (!this.race) return;
    if (e.type === 'hit') {
      this.knocks.set(e.victim.id, { dir: e.dir, weapon: e.weapon, fatal: e.fatal });
      this.memory.get(e.victim.id)?.flinch.hit(e.dir, e.weapon);
    } else if (e.type === 'bump') {
      const way = Math.sign(e.b.lateral - e.a.lateral) || 1;
      this.memory.get(e.a.id)?.flinch.jolt(-way, 1.8);
      this.memory.get(e.b.id)?.flinch.jolt(way, 1.8);
    } else if (e.type === 'scrape') {
      const way = e.car.id < 0 ? -this.against(e.racer).way
        : Math.sign(e.racer.lateral - e.car.lateral) || 1;
      this.memory.get(e.racer.id)?.flinch.jolt(way, 2.4);
    } else if (e.type === 'jump') {
      this.memory.get(e.racer.id)?.flinch.jolt(0, 2.4);
    } else if (e.type === 'pedestrianHit') {
      this.crowd.struck(e.pedestrian.id, {
        speed: e.racer.speed, side: Math.sign(e.pedestrian.lateral - e.racer.lateral) || 1,
      });
      this.memory.get(e.racer.id)?.flinch.jolt(0, 2);
    } else if (e.type === 'crash') {
      this.impacts.set(e.racer.id, {
        cause: e.cause, carSpeed: e.car ? e.car.speed * e.car.dir : null,
      });
    }
  }

  // ----------------------------------------------------------------- frame
  /**
   * Once a frame, before anything is posed. Nothing that goes wrong in here may
   * stop the race: whoever was down is handed back to the view, which has its own
   * simpler way of falling over. If it was Jolt itself, or if it keeps happening,
   * that is the end of it; a mistake of ours costs only the crash it was made in.
   */
  update(dt: number): void {
    if (this.broken) return;
    try {
      this.work(dt);
    } catch (err) {
      this.upsets++;
      this.broken = err instanceof WebAssembly.RuntimeError || this.upsets >= MOST_UPSETS || !this.dropAll();
      console.warn(`[motorush] physics ${this.broken ? 'gave up, using the simple crashes' : 'dropped a crash'}`, err);
      if (!this.broken) return;
      this.group.visible = false;
      this.letGo();
    }
  }

  /** Let go of everybody who is down. False if even that cannot be done. */
  private dropAll(): boolean {
    try {
      for (const m of this.memory.values()) {
        if (!m.spill) continue;
        m.spill.end();
        m.spill = null;
        m.simple = m.state === 'down';
        m.slip.s = 0;
        m.slip.lateral = 0;
        m.seen.live = false;
      }
      this.crowd.clear();
      return true;
    } catch {
      return false;
    }
  }

  private work(dt: number): void {
    const { race, lie, around, traffic, clutter, crowd, rigs } = this;
    if (!race || !lie || !around || !traffic || !clutter || !rigs) return;
    const began = performance.now();
    const focus = race.localRacer.s;
    this.begun = 0;

    for (const r of race.field) this.remember(r, dt, focus);
    for (const [id, m] of this.memory) {
      if (race.field.some((r) => r.id === id)) continue;
      m.spill?.end();
      this.memory.delete(id);
    }
    this.knocks.clear();
    this.impacts.clear();

    const spills: [Racer, Memory, Spill][] = [];
    const crashing: number[] = [];
    for (const r of race.field) {
      const m = this.memory.get(r.id)!;
      if (!m.spill) continue;
      spills.push([r, m, m.spill]);
      crashing.push(m.spill.bikeSpot(r, spot).s);
    }
    around.follow(focus, crashing);
    traffic.follow(race.traffic.cars, (s) =>
      Math.abs(s - focus) < 90 || crashing.some((c) => Math.abs(s - c) < 55));

    crowd.watch(race.pedestrians, rigs.people, lie, focus, (s) => around.ensure(s));
    const passing = clutter.follow(focus, race.field, crashing);

    const steps = this.stepsFor(race, dt);
    // Nobody down and nothing rolling: nothing to work out, so nothing is.
    const busy = passing || crowd.busy || spills.length > 0 || traffic.stirring || this.anythingLoose();
    // Cars are not carried along while nothing is going on, so they have some
    // catching up to do, and must not sweep the road clear doing it.
    if (busy && !this.busyBefore) traffic.catchUp();
    this.busyBefore = busy;
    if (busy) {
      // Those about to be thrown count: the first frame of a pile-up is the worst
      // of it, and is no time to be taking trouble over the first two.
      let down = spills.length + crowd.size;
      for (const m of this.memory.values()) if (m.waiting) down++;
      const crowded = down > CROWD;
      for (const [, , spill] of spills) spill.person.setCare(!crowded);
      for (let i = steps; i > 0; i--) {
        traffic.guide(i * STEP);
        clutter.guide(i * STEP);
        crowd.guide(lie);
        for (const [r, , spill] of spills) spill.guide(r, down > HEAP);
        this.world.step(!crowded);
        for (const [r, , spill] of spills) spill.settle(r);
        crowd.settle(lie);
        traffic.settle();
        this.feel();
      }
      clutter.settle();
    }
    crowd.advance(lie, dt, focus);
    this.bits.update(steps);

    for (const [r, m, spill] of spills) {
      spill.advance(r, dt);
      if (spill.stage === 'done') {
        spill.end();
        m.spill = null;
      }
    }
    for (const r of race.field) this.follow(r, this.memory.get(r.id)!, dt);
    this.cost = performance.now() - began;
  }

  /** Anything still moving that is not merely being carried along. */
  private anythingLoose(): boolean {
    return this.bits.stirring || (this.clutter?.stirring ?? false);
  }

  /**
   * Keep step with the simulation rather than with the clock. If it took two
   * steps this frame and physics took one, everything on the floor would judder
   * against the camera.
   */
  private stepsFor(race: World, dt: number): number {
    const passed = Math.round((race.elapsed - this.lastElapsed) / STEP);
    this.lastElapsed = race.elapsed;
    if (passed > 0) {
      this.clock = 0;
      return Math.min(MOST_STEPS, passed);
    }
    if (race.state === 'racing') return 0;
    this.clock += dt;
    const steps = Math.floor(this.clock / STEP);
    this.clock -= steps * STEP;
    return Math.min(MOST_STEPS, steps);
  }

  private remember(r: Racer, dt: number, focus: number): void {
    let m = this.memory.get(r.id);
    if (!m) {
      m = {
        state: r.state, s: r.s, lateral: r.lateral, speed: r.speed, drift: 0, lean: r.lean,
        spill: null, simple: false, waiting: false, slip: { s: 0, lateral: 0 }, tender: 0, seen: { s: r.s, lateral: r.lateral, live: false },
        flinch: new Flinch(), health: r.health,
      };
      this.memory.set(r.id, m);
    }
    const wasDown = m.state === 'down';
    const isDown = r.state === 'down';

    // Off again before they were properly back on: that crash is over, and this
    // one starts from wherever it had got them to.
    if (isDown && !wasDown && m.spill) {
      m.spill.end();
      m.spill = null;
    }
    if (isDown && !m.spill && !m.simple) {
      m.waiting = this.begun >= MOST_BEGUN;
      if (!m.waiting) this.crash(r, m, focus);
    } else {
      m.waiting = false;
    }
    if (!isDown && wasDown) {
      m.simple = false;
      // Back on it: wherever the bike is drawn, it sets off from there.
      if (m.spill) {
        m.spill.bikeSpot(r, spot);
        m.slip.s = spot.s - r.s;
        m.slip.lateral = spot.lateral - r.lateral;
        // Unless that is the wrong side of the road, which nobody is put back on.
        // Made up like the rest it would be a bike going sideways through whoever
        // is coming the other way, for seconds, with nothing where it is drawn.
        if (Math.abs(m.slip.lateral) > ACROSS) {
          m.slip.s = 0;
          m.slip.lateral = 0;
        }
      }
      m.tender = SETTLING;
    } else if (r.state === 'ride' && m.tender > 0) {
      m.tender -= dt;
      // Online, the two ends of the wire put somebody back on at different times
      // and different places, and then agree about it all at once. That is made
      // up on the road, like the rest.
      const s = r.s - m.s - r.speed * dt;
      const lateral = r.lateral - m.lateral;
      if (Math.abs(s) > 0.6 && Math.abs(s) < 25) m.slip.s -= s;
      if (Math.abs(lateral) > 0.35 && Math.abs(lateral) < 8) m.slip.lateral -= lateral;
    }
    if (m.spill?.lost(r)) {
      m.spill.end();
      m.spill = null;
      m.simple = isDown;
      m.slip.s = 0;
      m.slip.lateral = 0;
      m.seen.live = false;
    }

    if (r.state === 'ride' && dt > 0) {
      const drift = (r.lateral - m.lateral) / dt;
      if (Math.abs(drift) < 25) m.drift = damp(m.drift, drift, 14, dt);
      m.speed = r.speed;
      m.lean = r.lean;
      closeSlip(m.slip, r.speed, dt);
    }
    // A guest is not told who hit whom, only that somebody's health went down.
    if (r.state === 'ride' && m.health - r.health > 7 && !m.flinch.active) {
      const by = this.race!.field.find((o) =>
        o !== r && Math.abs(o.s - r.s) < 4 && Math.abs(o.lateral - r.lateral) < 4);
      if (by) m.flinch.hit(Math.sign(r.lateral - by.lateral) || 1, by.weapon);
    }
    m.health = r.health;
    m.flinch.step(dt);

    m.s = r.s;
    m.lateral = r.lateral;
    m.state = r.state;
  }

  // ----------------------------------------------------------------- crash
  private crash(r: Racer, m: Memory, focus: number): void {
    const { lie, rigs } = this;
    const bike = rigs!.bikes.get(r.id);
    const rider = rigs!.riders.get(r.id);
    // One proper body is always kept back for whoever is holding this screen.
    const free = this.people.filter((p) => !p.active && !this.busy(p));
    const person: Faller | undefined = (r === this.race!.localRacer || free.length > 1 ? free[0] : undefined)
      ?? this.puppets.find((p) => !p.active && !this.busy(p));
    const wreck = this.wrecks.find((w) => !w.active && !this.busy(w));
    if (!bike || !rider || !person || !wreck || Math.abs(r.s - focus) > EARSHOT) {
      m.simple = true;
      return;
    }
    this.begun++;
    this.around!.ensure(r.s);

    rider.root.updateWorldMatrix(true, false);
    for (let i = 0; i < pose.length; i++) {
      pose[i].copy(rider.skeleton[i]).applyMatrix4(rider.root.matrixWorld);
    }
    const { body, frame, out } = this.kick(r, m, lie!);
    const { kind } = this.against(r);
    m.spill = new Spill(lie!, person, wreck, r, m.speed, out, kind === 'middle' || kind === 'parapet');
    m.spill.begin(pose, bike, m.speed, body, frame, this.clearOf(r));
    m.seen.s = r.s + m.slip.s;
    m.seen.lateral = r.lateral + m.slip.lateral;
    m.seen.live = true;
    m.slip.s = 0;
    m.slip.lateral = 0;
    m.flinch.stop();
    rider.setClubVisible(false, 0);
  }

  private busy(what: Faller | Wreck): boolean {
    for (const m of this.memory.values()) {
      if (m.spill && (m.spill.person === what || m.spill.wreck === what)) return true;
    }
    return false;
  }

  /** What stops somebody going any further sideways here, and which way that is. */
  private against(r: Racer): { kind: 'rail' | 'kerb' | 'middle' | 'parapet' | null; way: number } {
    const { track } = this.lie!;
    const { s, lateral } = r;
    if (track.medianAt(s) > 0 && Math.abs(lateral) < track.clearOfMiddle(s) + 0.6
      && (track.barrierAt(s) || track.isBlocked(0, s))) {
      return { kind: 'middle', way: -Math.sign(lateral || 1) };
    }
    const side = track.sideOf(lateral, s);
    if (track.limitAt(s, side) - side * lateral > 1.6) return { kind: null, way: side };
    if (this.lie!.isOver(s)) return { kind: 'parapet', way: side };
    return { kind: this.lie!.walled(s, side) ? 'rail' : 'kerb', way: side };
  }

  /** How far, and which way, a bike here has to be moved to be out of the barrier. */
  private clearOf(r: Racer): THREE.Vector3 {
    const { track } = this.lie!;
    const { kind, way } = this.against(r);
    if (!kind || kind === 'kerb') return clear.set(0, 0, 0);
    const line = kind === 'middle' ? track.clearOfMiddle(r.s) : track.limitAt(r.s, way);
    const from = kind === 'middle' ? Math.abs(r.lateral) - line : line - way * r.lateral;
    const h = track.headingAt(r.s);
    return clear.set(Math.cos(h), 0, -Math.sin(h)).multiplyScalar(-way * Math.max(0, CLEAR - from));
  }

  /** How everything is moving the instant after, by what sort of crash it was. */
  private kick(r: Racer, m: Memory, lie: Lie): { body: Throw; frame: Throw; out: number } {
    const h = lie.track.headingAt(r.s);
    forward.set(-Math.sin(h), 0, -Math.cos(h));
    right.set(Math.cos(h), 0, -Math.sin(h));
    const sev = clamp(r.downSeverity || 0.6, 0.2, 1);
    const was = Math.max(m.speed, r.speed, 4);
    const pace = clamp(was / 45, 0.25, 1.25);
    const impact = this.impacts.get(r.id);
    const knock = this.knocks.get(r.id);
    // Off the bike fast enough to come down about where the simulation has them.
    const thrown = r.riderThrowTarget || throwDistance(was);
    const go = throwSpeed(slideDistance(r.speed, r.downTimer || 1) + thrown, was);
    // And the bike, which has further to slide and longer to do it in.
    const roll = throwSpeed(slideDistance(r.speed, 9), was);

    const wall = this.against(r);
    let out = 0;
    const body: Throw = { velocity: V(), spin: V() };
    const frame: Throw = { velocity: V(), spin: V() };
    const move = (t: Throw, along: number, side: number, up: number): void => {
      t.velocity.set(0, up, 0).addScaledVector(forward, along).addScaledVector(right, side);
    };
    /** Tip the top of something over this way. */
    const tip = (t: Throw, along: number, side: number, yaw = 0): void => {
      v.set(0, 0, 0).addScaledVector(forward, along).addScaledVector(right, side);
      t.spin.crossVectors(UP, v).addScaledVector(UP, yaw);
    };

    if (impact?.cause === 'traffic') {
      // Stopped dead by a car; the rider is not.
      const car = impact.carSpeed ?? 0;
      const side = clamp(m.drift * 0.4, -3, 3) + jitter(1.2);
      move(body, Math.max(go, Math.min(was, Math.max(0, car) + 7)), side, 2.6 + 2.9 * sev * pace);
      tip(body, 4.5 + 3.5 * pace, side * 0.6, jitter(2));
      // Not at full tilt into a lorry: a car's length a frame helps nobody.
      move(frame, Math.min(was, car + 24), side * 0.3, 0.6 + pace);
      tip(frame, 2 + 2 * pace, jitter(1.6), jitter(2.4));
    } else if (impact?.cause === 'barrier' && wall.kind === null) {
      // Into a tree, or a boulder. You just stop.
      move(body, go * 0.8, clamp(m.drift, -4, 4) * 0.4 + jitter(1), 2.4 + 2.2 * pace);
      tip(body, 5.5, jitter(1.5), jitter(2));
      move(frame, roll, 0, 0.7 + 0.9 * pace);
      tip(frame, 0.6, jitter(2), jitter(3));
    } else if (impact?.cause === 'barrier') {
      // Over the top of a rail or a kerb, and the bike along it. But off a wall
      // down the middle you come back, there being lorries on the other side; and
      // off the parapet of a bridge, there being nothing.
      const back = wall.kind === 'middle' || wall.kind === 'parapet';
      out = back ? -wall.way : wall.way;
      const over = back ? 1.2 + pace : 2.6 + 2.8 * sev * pace;
      move(body, go * 0.95, out * over, 3.9 + 1.4 * pace);
      tip(body, 2.5, out * over * 1.5, jitter(2));
      move(frame, roll, wall.way * (2.5 + 2 * pace), 0.7 + 0.9 * pace);
      tip(frame, 0.6, wall.way * -1.2, wall.way * (1.5 + 2 * pace) + jitter(1.5));
    } else if (knock && Math.random() > 0.35) {
      // Off the side they were hit toward, and the bike the other way.
      const force = knock.weapon === 'fist' ? 3 : 4.6;
      move(body, go, knock.dir * force, 1.9 + 1.1 * pace);
      tip(body, 1.5, knock.dir * (3 + 2 * pace), jitter(2.5));
      move(frame, roll, -knock.dir * 1.1, 0.35);
      tip(frame, 0, -knock.dir * (1.8 + pace), jitter(1.2));
    } else {
      // The back steps out, grips, and spits them over the top.
      const side = knock?.dir ?? (Math.sign(m.drift || m.lean || jitter(1)) || 1);
      move(body, go, side * (1.6 + 1.6 * pace), 3.6 + 2.6 * pace);
      tip(body, 3 + 2 * pace, side * (2 + 2 * pace), jitter(2.5));
      move(frame, roll, side * 1.4, 1.2 + 1.5 * pace);
      tip(frame, jitter(1), side * (3 + 3.5 * pace), side * -(1.5 + 1.5 * pace));
    }
    // The last blow there will be. Everybody on this screen is watching.
    if (r.health <= 0 && r === this.race!.localRacer) {
      body.velocity.y = Math.max(body.velocity.y, 0) + 2.4 + pace;
      body.spin.multiplyScalar(1.7);
      frame.velocity.y += 3 + 1.6 * pace;
      // End over end, with a twist in it.
      frame.spin.multiplyScalar(1.4).addScaledVector(right, -(5 + 4 * pace)).addScaledVector(UP, jitter(4));
    }
    return { body, frame, out };
  }

  // -------------------------------------------------------------- contacts
  /** Turn what touched into what you see and hear flying off it. */
  private feel(): void {
    const { contacts } = this.world;
    let budget = MOST_SPARKS;
    for (let i = 0; i < this.world.touching; i++) {
      const c = contacts[i];
      const { a, b } = c;
      if (a.surface === 'air' || b.surface === 'air') continue;
      if (a.owner instanceof Shell || b.owner instanceof Shell) {
        const other = a.owner instanceof Shell ? b : a;
        const weight = other.surface === 'metal' ? 185
          : other.surface === 'body' ? 45 : other.surface === 'car' ? 900 : 12;
        if (other.surface !== 'tarmac' && other.surface !== 'earth') {
          this.traffic!.struck(c, weight, this.rigs!.cars);
        }
      }
      // Asked for before it is hit: a crate that breaks up has no body after.
      const loose = a.owner instanceof Loose ? a.owner : b.owner instanceof Loose ? b.owner : null;
      if (loose) {
        const by = a.owner === loose ? b : a;
        if (this.clutter!.struck(loose, c)) this.scatter(loose, by, c);
      }
      const wreck = a.owner instanceof Wreck ? a.owner : b.owner instanceof Wreck ? b.owner : null;
      const other = wreck && a.owner === wreck ? b : a;
      at.set(c.x, c.y, c.z);
      if (wreck) {
        if (c.fresh && c.hit > 3) this.breakOff(wreck, c);
        budget -= this.scrape(c, other, budget);
      } else if (a.surface === 'body' || b.surface === 'body') {
        const on = a.surface === 'body' ? b : a;
        // Leather on tarmac smokes a little. On dirt it ploughs.
        if (on.surface === 'earth' && c.slip > 4 && Math.random() < 0.35) {
          this.particles.dust(at, 1);
        } else if (on.surface === 'tarmac' && c.slip > 12 && Math.random() < 0.05) {
          this.particles.smoke(at, 1, 0x6d6a64);
        }
      } else if (!loose && c.slip > 5 && Math.random() < 0.3) {
        budget -= this.scrape(c, b.surface === 'car' ? a : b, budget);
      }
    }
  }

  /** Straw, splinters or a clang, by what it is. */
  private scatter({ prop: { kind, s } }: Loose, by: Tag, c: Contact): void {
    at.set(c.x, c.y, c.z);
    const ground = by.surface === 'tarmac' || by.surface === 'earth';
    if (!ground) {
      if (kind === 'bale') this.particles.dust(at, 5, 0xc9a552);
      else if (kind === 'crate') this.particles.dust(at, 2, 0xa88a5c);
      else if ((kind === 'fence' || kind === 'sign') && c.hit > 6) this.particles.sparks(at, 7, 0xffc773);
      const me = this.race!.localRacer;
      if (Math.abs(me.s - s) < 5 && me.state === 'ride') this.thump(clamp(c.hit / 60, 0.05, 0.3));
    }
  }

  /** Metal along something. Returns how many sparks it cost. */
  private scrape(c: Contact, against: Tag, budget: number): number {
    const effort = c.slip + c.hit * 2.5;
    if (against.surface === 'earth' || against.surface === 'wood' || against.surface === 'soft') {
      if (effort > 5 && Math.random() < 0.5) this.particles.dust(at, effort > 16 ? 2 : 1);
      return 0;
    }
    if (effort < 4 || budget <= 0) return 0;
    const count = Math.min(budget, Math.ceil(clamp(effort * (c.fresh ? 0.55 : 0.22), 1, 16)));
    // They fall to a floor a little under where they start.
    at.y += 0.27;
    this.particles.sparks(at, count, 0xffb257);
    if (c.fresh && c.hit > 6) this.particles.smoke(at, 2, 0x8f8c86);
    return count;
  }

  private breakOff(wreck: Wreck, c: Contact): void {
    at.set(c.x, c.y, c.z);
    for (const index of wreck.breakOff(c.hit, at)) {
      const { kind, at: from } = BIKE_BITS[index];
      const count = this.bits.loose > PLENTY ? 1 : BIKE_BITS[index].count;
      const owner = this.race!.field.find((r) => this.memory.get(r.id)?.spill?.wreck === wreck);
      for (let n = 0; n < count; n++) {
        v.set(...from).applyQuaternion(wreck.turn).add(wreck.at);
        v.x += jitter(0.1);
        v.z += jitter(0.1);
        turn.copy(wreck.turn);
        if (count > 1) turn.set(jitter(1), jitter(1), jitter(1), jitter(1)).normalize();
        const out = at.copy(wreck.velocity).multiplyScalar(0.75 + Math.random() * 0.35);
        out.add(spin.set(jitter(3), 1.5 + Math.random() * 3.5, jitter(3)));
        this.bits.throw(
          kind, v, turn, out, spin.set(jitter(18), jitter(18), jitter(18)),
          kind === 'fairing' ? owner?.color ?? 0xffffff : 0xffffff,
        );
      }
    }
  }

  // --------------------------------------------------------------- drawing
  /** Is this rider's crash being done properly? Then the view need not. */
  has(r: Racer): boolean {
    return Boolean(this.memory.get(r.id)?.spill);
  }

  /** Draw a rider who is off, or getting back on. False if there is nothing to do. */
  show(r: Racer, bike: BikeRig, rider: RiderRig, scene: THREE.Object3D): boolean {
    const m = this.memory.get(r.id);
    // Not thrown until next frame, so left just as they were in this one.
    if (m?.waiting) return true;
    if (!m?.spill || !this.lie) return false;
    const { track } = this.lie;
    if (r.state === 'down' || r.state === 'busted') {
      m.spill.show(bike, rider, scene, null);
    } else {
      const p = track.toWorld(r.s + m.slip.s, r.lateral + m.slip.lateral);
      m.spill.show(bike, rider, scene, {
        at: at.set(p.x, p.y, p.z), heading: p.heading, pitch: pitchAt(track, r.s + m.slip.s),
      });
    }
    bike.frontWheel.rotation.x = -r.wheelAngle - m.spill.wreck.frontAngle;
    bike.rearWheel.rotation.x = -r.wheelAngle - m.spill.wreck.rearAngle;
    return true;
  }

  /** How far to draw a rider from where the simulation has them. */
  slip(r: Racer): Readonly<Spot> {
    return this.memory.get(r.id)?.slip ?? NO_SLIP;
  }

  /** Where a camera should think this rider is. The same thing, unless they crashed. */
  seen(r: Racer): Readonly<Spot> {
    const m = this.memory.get(r.id);
    return m?.seen.live ? m.seen : r;
  }

  private follow(r: Racer, m: Memory, dt: number): void {
    const { seen } = m;
    if (!seen.live) return;
    if (m.spill) m.spill.bikeSpot(r, spot);
    if (!m.spill || r.state === 'ride') {
      spot.s = r.s + m.slip.s;
      spot.lateral = r.lateral + m.slip.lateral;
    }
    if (Math.abs(spot.s - seen.s) > 40) {
      seen.live = false;
      return;
    }
    // Moving at the bike's own pace, so that easing never means lagging.
    seen.s = damp(seen.s + r.speed * dt, spot.s, 5, dt);
    seen.lateral = damp(seen.lateral, spot.lateral, 5, dt);
    if (m.spill || m.slip.s || m.slip.lateral) return;
    if (Math.abs(seen.s - r.s) < 0.04 && Math.abs(seen.lateral - r.lateral) < 0.04) seen.live = false;
  }

  /** The middle of a rider who is off their bike, for whatever wants to track it. */
  thrown(r: Racer, out: THREE.Vector3): THREE.Vector3 | null {
    const spill = this.memory.get(r.id)?.spill;
    return spill ? out.copy(spill.pose[1]) : null;
  }

  /** Rock a rider who has just been hit, on top of however they are sitting. */
  sway(r: Racer, bike: BikeRig, rider: RiderRig): void {
    const flinch = this.memory.get(r.id)?.flinch;
    if (!flinch?.active) return;
    flinch.apply(rider.skeleton);
    // What the body does, the bars do a little of.
    bike.chassis.rotation.z -= flinch.sway * 0.16;
    bike.steering.rotation.y -= flinch.sway * 0.22;
  }

  /** Draw everybody who has been knocked down. */
  showPeople(): void {
    if (this.race) this.crowd.showAll();
  }

  /** Draw one of them. False if they are still walking about. */
  showPerson(id: number): boolean {
    return this.race !== null && this.crowd.show(id);
  }

  poseCar(rig: CarRig, id: number): void {
    const car = this.race?.traffic.cars.find((c) => c.id === id);
    if (car) this.traffic?.pose(rig, car);
  }

  /** This bodywork is about to be another car. */
  mend(rig: CarRig): void {
    this.traffic?.mend(rig);
  }

  /** For the tests and the profiler. */
  get tally(): Record<'bodies' | 'awake' | 'memory' | 'bits' | 'spills' | 'chunks' | 'fallen' | 'disturbed', number> {
    return {
      bodies: this.world.bodyCount,
      awake: this.world.awakeCount,
      memory: this.world.memoryUsed,
      bits: this.bits.loose,
      spills: [...this.memory.values()].filter((m) => m.spill).length,
      chunks: this.around?.size ?? 0,
      fallen: this.crowd.size,
      disturbed: this.clutter?.disturbed ?? 0,
    };
  }

  dispose(): void {
    this.leave();
    this.group.removeFromParent();
    if (this.broken) return;
    this.garage.dispose();
    this.store.dispose();
    this.crowd.dispose();
    this.bits.dispose();
    for (const p of this.people) p.destroy();
    for (const w of this.wrecks) w.destroy();
    this.world.dispose();
  }
}
