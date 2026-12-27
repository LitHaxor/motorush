// Roadside pickups: health, and a club to swing.

import { PICKUPS, TRACK, HEALTH } from './config';
import { isRiding, giveWeapon } from './racer';
import { clamp } from './mathx';
import type { Track } from './track';
import type { Pickup, PickupKind, Racer, Rng, SimEvent } from './types';

export const PICKUP_TYPES: readonly PickupKind[] = ['health', 'club'];

function rollType(rng: Rng): PickupKind {
  const w = PICKUPS.weights;
  const total = w.health + w.club;
  let roll = rng() * total;
  for (const type of PICKUP_TYPES) {
    roll -= w[type];
    if (roll <= 0) return type;
  }
  return 'health';
}

export function generatePickups(track: Track, rng: Rng, raceDistance: number): Pickup[] {
  const items: Pickup[] = [];
  let s = 180;
  let id = 0;
  while (s < raceDistance - 80) {
    let lateral = rng.range(-(TRACK.halfWidth - 1.6), TRACK.halfWidth - 1.6);
    // Not on the island in the middle of a roundabout.
    if (track.ringAt(s)) {
      lateral = clamp(lateral, 1.6 - track.edgeAt(s, -1), track.edgeAt(s, 1) - 1.6);
    }
    // Nor inside the buildings on an island in town, nor in the barrier down the
    // middle of an expressway.
    const beside = track.clearOfMiddle(s) + 0.8;
    if (track.isBlocked(lateral, s) || (track.barrierAt(s) && Math.abs(lateral) < beside)) {
      lateral = Math.sign(lateral || 1) * beside;
    }
    items.push({ id: id++, s, lateral, type: rollType(rng), taken: false });
    s += rng.range(PICKUPS.spacing[0], PICKUPS.spacing[1]);
  }
  return items;
}

/** Anyone riding over a pickup grabs it. Returns collection events. */
export function collectPickups(racers: readonly Racer[], pickups: readonly Pickup[]): SimEvent[] {
  const events: SimEvent[] = [];
  for (const p of pickups) {
    if (p.taken) continue;
    for (const r of racers) {
      if (!isRiding(r)) continue;
      if (Math.abs(r.s - p.s) > PICKUPS.radius) continue;
      if (Math.abs(r.lateral - p.lateral) > PICKUPS.radius) continue;

      p.taken = true;
      if (p.type === 'health') {
        r.health = Math.min(r.maxHealth, r.health + PICKUPS.healthAmount);
      } else {
        giveWeapon(r, 'club');
      }
      events.push({ type: 'pickup', racer: r, pickup: p, kind: p.type });
      break;
    }
  }
  return events;
}

export const MAX_HEALTH = HEALTH.max;
