import { describe, it, expect } from 'vitest';
import { GuestNews } from '../../src/net/guestnews';
import { applyPickups } from '../../src/net/snapshot';
import { World } from '../../src/sim/world';
import type { SimEvent } from '../../src/sim/types';

function scene() {
  const world = new World({ seed: 21 });
  world.localRacer = world.racers[6]!;
  const me = world.localRacer;
  const other = world.racers[2]!;
  Object.assign(me, { s: 800, lateral: 4, health: 90, state: 'ride' });
  world.racers.forEach((r, i) => { if (r !== me && r !== other) r.s = 100 + i * 5; });
  Object.assign(other, { s: 801, lateral: 5.5 });
  return { world, me, other, news: new GuestNews(), field: world.racers };
}

describe('what a guest is shown and hears', () => {
  it('has its own falls, swings and near misses as they happen, and nobody else\'s', () => {
    const { world, me, other, news, field } = scene();
    const car = world.traffic.cars[0]!;
    const mine: SimEvent[] = [
      { type: 'crash', racer: me, cause: 'barrier', fatal: false },
      { type: 'nearMiss', racer: me, car },
      { type: 'jump', racer: me },
      { type: 'remount', racer: me },
      { type: 'hit', attacker: me, victim: other, damage: 10, weapon: 'fist', fatal: false, dir: 1 },
    ];
    const theirs: SimEvent[] = [
      { type: 'crash', racer: other, cause: 'barrier', fatal: false },
      { type: 'jump', racer: other },
      { type: 'hit', attacker: other, victim: me, damage: 10, weapon: 'fist', fatal: false, dir: 1 },
      { type: 'finish', racer: me },
      { type: 'copSpawn', cop: other },
    ];
    expect(news.read([...mine, ...theirs], me, field, me.health, [], 1 / 60)).toEqual(mine);
  });

  it('is told of a punch by the health the host takes off', () => {
    const { me, other, news, field } = scene();
    me.health = 76;
    const told = news.read([], me, field, 90, [], 1 / 60);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ type: 'hit', attacker: other, victim: me, damage: 14 });
    // The same frame again is not another punch.
    expect(news.read([], me, field, 76, [], 1 / 60)).toEqual([]);
  });

  it('does not take the damage of a crash for one', () => {
    const { me, news, field } = scene();
    news.read([{ type: 'crash', racer: me, cause: 'traffic', fatal: false }], me, field, 90, [], 1 / 60);
    me.health = 60;
    // The host's word for it comes a round trip later.
    for (let i = 0; i < 20; i++) expect(news.read([], me, field, i ? 60 : 90, [], 1 / 60)).toEqual([]);
  });

  it('nor anything when there is nobody near enough to have done it', () => {
    const { me, other, news, field } = scene();
    other.s = 400;
    me.health = 70;
    expect(news.read([], me, field, 90, [], 1 / 60)).toEqual([]);
  });

  it('hears what it has picked up, and not what somebody else has', () => {
    const { world, me, news, field } = scene();
    const [near, far] = world.pickups;
    Object.assign(near!, { s: 800, lateral: 4 });
    Object.assign(far!, { s: 3000 });
    const taken = applyPickups(world.pickups, [near!.id, far!.id]);
    expect(taken).toEqual([near, far]);
    expect(applyPickups(world.pickups, [near!.id, far!.id])).toEqual([]);
    expect(news.read([], me, field, me.health, taken, 1 / 60)).toEqual([
      { type: 'pickup', racer: me, pickup: near, kind: near!.type },
    ]);
  });
});
