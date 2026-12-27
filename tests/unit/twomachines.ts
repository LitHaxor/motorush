// Two browsers and the wire between them, in one process: what main.ts does each
// frame as a host and as a guest, with the messages really encoded and really late.

import * as protocol from '../../src/net/protocol';
import { RemoteInputTracker, Ticker } from '../../src/net/online';
import {
  applyCars, applyPeds, applyPickups, applyRacers, captureCars, capturePeds, capturePickups, captureRacers,
  reconcileLocalRacer, SnapshotBuffer,
} from '../../src/net/snapshot';
import { makeRng } from '../../src/sim/mathx';
import { World } from '../../src/sim/world';
import type { Racer, RacerInput } from '../../src/sim/types';

const STEP = 1 / 60;
const GUEST = 6;

export class TwoMachines {
  readonly host: World;
  readonly guest: World;
  /** The guest's bike, as each of them has it. */
  readonly mine: Racer;
  readonly theirs: Racer;
  now = 0;
  over = false;
  /** The start lights as each of them saw them, and when. */
  readonly lights: [number, number][] = [];
  readonly hostLights: [number, number][] = [];
  holeshot = false;

  private readonly tracker = new RemoteInputTracker(1000);
  private readonly buffer = new SnapshotBuffer(2 / protocol.SNAPSHOT_HZ);
  private readonly sendState = Ticker.atHz(protocol.SNAPSHOT_HZ);
  private readonly sendInput = Ticker.atHz(protocol.INPUT_HZ);
  private readonly up: { at: number; raw: string }[] = [];
  private readonly down: { at: number; raw: string }[] = [];
  private readonly rng;
  private seq = 0;
  private hostNext: number;
  private guestNext = 0;

  constructor(seed: number, private readonly lateMs: number, private readonly jitterMs = 0) {
    this.host = new World({ seed, difficulty: 'normal', riderName: 'HOST' });
    this.guest = new World({ seed, difficulty: 'normal', riderName: 'GUEST' });
    this.host.localRacer = this.host.racers[7]!;
    this.guest.localRacer = this.guest.racers[GUEST]!;
    this.guest.authority = false;
    this.mine = this.guest.localRacer;
    this.theirs = this.host.racers[GUEST]!;
    this.rng = makeRng(seed);
    // Nobody's screens are in step.
    this.hostNext = this.rng.range(0, 16);
  }

  /** On to the guest's next frame, with whatever the host does in between. */
  frame(host: RacerInput, guest: RacerInput): void {
    while (this.hostNext <= this.guestNext) {
      this.now = this.hostNext;
      this.hostNext += 1000 / 59.94;
      this.hostFrame(host);
    }
    this.now = this.guestNext;
    this.guestNext += 1000 / 60;
    this.guestFrame(guest);
  }

  private post(queue: { at: number; raw: string }[], raw: string): void {
    const at = this.now + this.lateMs + this.rng.range(0, this.jitterMs || 1e-6);
    // The channel is ordered: nothing overtakes.
    queue.push({ at: Math.max(at, queue.at(-1)?.at ?? 0), raw });
  }

  private hostFrame(input: RacerInput): void {
    const { host, now } = this;
    while (this.up.length && this.up[0]!.at <= now) {
      const m = protocol.decode(this.up.shift()!.raw);
      if (m?.t === 'input') this.tracker.set(GUEST, m.input, now, m.claim);
    }
    for (const id of this.tracker.stale(now)) this.tracker.drop(id);
    for (const e of host.step(STEP, input, this.tracker.current(now), this.tracker.claims(now))) {
      if (e.type === 'countdown') this.hostLights.push([e.value, now]);
    }
    if (!this.sendState.due(now)) return;
    this.post(this.down, protocol.encode({
      t: 'state', seq: ++this.seq, time: host.elapsed, phase: host.phase, countdown: host.countdown,
      racers: captureRacers(host.racers), cops: captureRacers(host.cop ? [host.cop] : []),
      cars: captureCars(host.traffic.cars), taken: capturePickups(host.pickups),
      peds: capturePeds(host.pedestrians, [host.localRacer.s, this.theirs.s]),
    } as Parameters<typeof protocol.encode>[0]));
  }

  private guestFrame(input: RacerInput): void {
    const { guest, mine, buffer, now } = this;
    while (this.down.length && this.down[0]!.at <= now) {
      const m = protocol.decode(this.down.shift()!.raw);
      if (m?.t === 'state') buffer.push(m, now);
    }
    if (this.sendInput.due(now)) {
      const { s, lateral, speed, lean, hop, state, riderPhase } = mine;
      this.post(this.up, protocol.encode({
        t: 'input', seq: ++this.seq, input, claim: { s, lateral, speed, lean, hop, state, riderPhase },
      }));
    }
    // The lights are the host's, so nothing moves until it has said something.
    if (buffer.size === 0) return;
    const live = buffer.ageMs(now) < 600;
    guest.fieldFrozen = live;
    const called = guest.step(STEP, input);
    const frame = live ? buffer.sample(now) : null;
    const me = frame?.racers.find((r) => r.id === GUEST);
    if (!frame || !me) return;
    applyRacers(guest.racers, frame.racers, GUEST);
    reconcileLocalRacer(mine, me, STEP, { owned: true });
    applyRacers(guest.adoptCops(frame.cops.map((c) => c.id)), frame.cops);
    applyCars(guest.traffic.cars, frame.cars);
    applyPickups(guest.pickups, frame.taken);
    applyPeds(guest.pedestrians, frame.peds);
    for (const e of [...called, ...guest.followLights(frame.countdown, frame.phase)]) {
      if (e.type === 'countdown') this.lights.push([e.value, now]);
      if (e.type === 'holeshot') this.holeshot = true;
    }
    if (guest.state !== 'countdown' && (me.state === 'finished' || me.state === 'busted')) this.over = true;
  }
}
