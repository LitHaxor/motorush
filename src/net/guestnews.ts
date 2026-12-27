// What a guest is shown and hears of its own race.
//
// The host calls the race, so a guest used to throw away everything its own step
// had to say. That was right about who won a fight and wrong about the rest: they
// fell off without a sound, and were punched without knowing it.

import type { Pickup, Racer, SimEvent } from '../sim/types';

/** Losing less than this is a scrape, which has a noise of its own. */
const FELT = 3;
/** Nobody further off than this threw it, in metres along and across. */
const ARM = 5;
/** What the host takes off for a crash comes a round trip after the crash. */
const CRASHED = 1.6;
/** Bikes are moved on by a round trip as well before the crate they took goes. */
const PASSED = 45;

export class GuestNews {
  private sinceCrash = Infinity;

  /**
   * @param events what our own step called
   * @param before our health before the host's frame was applied
   * @param taken  pickups the host has just said are gone
   */
  read(
    events: readonly SimEvent[], me: Racer, field: readonly Racer[], before: number, taken: readonly Pickup[], dt: number,
  ): SimEvent[] {
    // Ours to say: the bike is ridden here, and so is falling off it.
    const news = events.filter((e) => {
      switch (e.type) {
        case 'crash':
        case 'scrape':
        case 'jump':
        case 'remount':
        case 'nearMiss':
        case 'pedestrianHit':
          return e.racer === me;
        // Whether it hurt is the host's word, but the fist is ours.
        case 'hit':
        case 'whiff':
          return e.attacker === me;
        case 'bump':
          return e.a === me || e.b === me;
        default:
          return false;
      }
    });
    this.sinceCrash = news.some((e) => e.type === 'crash') ? 0 : this.sinceCrash + dt;

    // The host's to say, and all it says is that our health went down.
    const damage = before - me.health;
    if (damage > FELT && this.sinceCrash > CRASHED) {
      let by: Racer | null = null;
      for (const r of field) {
        const gap = Math.abs(r.s - me.s);
        if (r === me || gap > ARM || Math.abs(r.lateral - me.lateral) > ARM) continue;
        if (!by || gap < Math.abs(by.s - me.s)) by = r;
      }
      if (by) {
        news.push({
          type: 'hit', attacker: by, victim: me, damage, weapon: by.weapon, fatal: me.health <= 0,
          dir: me.lateral < by.lateral ? -1 : 1,
        });
      }
    }
    for (const pickup of taken) {
      const past = me.s - pickup.s;
      if (past < -3 || past > PASSED || Math.abs(me.lateral - pickup.lateral) > ARM) continue;
      news.push({ type: 'pickup', racer: me, pickup, kind: pickup.type });
    }
    return news;
  }
}
