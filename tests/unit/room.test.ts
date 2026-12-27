// What everybody in a room agrees on before the race. The database is a stand-in
// that only remembers what it is told; tests/net and tests/rules have the real one.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from 'firebase/database';
import { difficultyOf, randomSeed } from '../../src/net/lobby';
import { type JoinMode, type OnlineRace, goOnline } from '../../src/net/online';
import type { PeerLink } from '../../src/net/peer';
import type { NetSession } from '../../src/net/session';
import { World } from '../../src/sim/world';
import type { DifficultyKey } from '../../src/sim/types';

const store = vi.hoisted(() => ({
  root: {} as Record<string, any>,
  watching: new Set<() => void>(),
  keys: 0,
  at(path: string): any {
    return path.split('/').reduce((node, key) => node?.[key], this.root as any) ?? null;
  },
  put(path: string, value: unknown): void {
    const keys = path.split('/');
    const last = keys.pop()!;
    let node: any = this.root;
    for (const key of keys) node = node[key] ??= {};
    if (value === null) delete node[last];
    else node[last] = value;
    for (const tell of [...this.watching]) tell();
  },
}));

vi.mock('firebase/database', () => {
  type Ref = { path: string; key: string; by?: string; is?: unknown };
  const at = (path: string): Ref => ({ path, key: path.split('/').at(-1)! });
  const snap = (value: any, key = '') => ({
    key,
    val: () => value,
    child: (name: string) => snap(value?.[name] ?? null, name),
    forEach: (each: (s: unknown) => void) => {
      for (const [k, v] of Object.entries(value ?? {})) each(snap(v, k));
    },
  });
  return {
    ref: (_db: unknown, path: string) => at(path),
    push: (list: Ref) => at(`${list.path}/room${++store.keys}`),
    set: async (r: Ref, value: unknown) => store.put(r.path, value),
    remove: async (r: Ref) => store.put(r.path, null),
    serverTimestamp: () => ++store.keys,
    orderByChild: (by: string) => ({ by }),
    equalTo: (is: unknown) => ({ is }),
    limitToFirst: () => ({}),
    query: (r: Ref, ...parts: object[]) => Object.assign({ ...r }, ...parts),
    get: async (r: Ref) => snap(Object.fromEntries(
      Object.entries(store.at(r.path) ?? {}).filter(([, v]) => (v as any)[r.by!] === r.is),
    )),
    runTransaction: async (r: Ref, change: (was: unknown) => unknown) => {
      const next = change(store.at(r.path));
      if (next !== undefined) store.put(r.path, next);
      return { committed: next !== undefined, snapshot: snap(store.at(r.path)) };
    },
    onValue: (r: Ref, tell: (s: unknown) => void) => {
      const now = () => tell(snap(store.at(r.path)));
      store.watching.add(now);
      now();
      return () => store.watching.delete(now);
    },
    onDisconnect: () => ({ remove: async () => {}, cancel: async () => {} }),
  };
});

const DIFFICULTIES: DifficultyKey[] = ['easy', 'normal', 'hard'];

const silent = (): PeerLink => ({
  peerUid: 'them', state: 'open', send() {}, onMessage() {}, onStateChange() {}, close() {},
});
const enter = async (uid: string, picked: DifficultyKey, mode?: JoinMode): Promise<OnlineRace> =>
  (await goOnline({ db: {} as Database, uid } as unknown as NetSession, uid.toUpperCase(), {
    mode, difficulty: picked, openLink: silent,
  }))!;

beforeEach(() => {
  store.root = {};
  store.watching.clear();
});

describe('the difficulty a room races at', () => {
  it('goes in the seed and comes out of it', () => {
    for (const difficulty of DIFFICULTIES) {
      for (const roll of [0, 0.25, 0.5, 0.999999999]) {
        const seed = randomSeed(difficulty, () => roll);
        expect(Number.isInteger(seed) && seed >= 0 && seed <= 0x7fffffff).toBe(true);
        expect(difficultyOf(seed)).toBe(difficulty);
      }
    }
    expect(randomSeed('hard', () => 0.2)).not.toBe(randomSeed('hard', () => 0.7));
  });

  it.each([
    ['quick', 'hard', 'easy'], ['quick', 'easy', 'normal'], ['code', 'hard', 'normal'], ['code', 'easy', 'hard'],
  ] as const)('is its owner’s, by %s, when they picked %s and the guest %s', async (door, owner, guest) => {
    const host = await enter('host', owner, door === 'code' ? { kind: 'create' } : undefined);
    const other = await enter('guest', guest, door === 'code' ? { kind: 'code', code: host.code } : undefined);
    expect(other.lobbyId).toBe(host.lobbyId);
    expect([host.difficulty, other.difficulty]).toEqual([owner, owner]);

    // Which is what decides whether every car one of them can hit is one the
    // other can see.
    const cars = (room: OnlineRace) =>
      new World({ seed: room.seed, difficulty: room.difficulty }).traffic.cars.map((c) => [c.id, c.s, c.type.key]);
    expect(cars(other)).toEqual(cars(host));
  });

  it('stays as it was for a rematch, on a new road', async () => {
    const host = await enter('host', 'hard');
    const guest = await enter('guest', 'easy');
    const was = host.seed;
    await host.start();
    await host.rematch();
    expect(guest.seed).toBe(host.seed);
    expect(guest.seed).not.toBe(was);
    expect([host.difficulty, guest.difficulty]).toEqual(['hard', 'hard']);
  });

  it('asks nothing new of the database, whose rules turn down any field they do not know', async () => {
    const host = await enter('host', 'hard');
    expect(Object.keys(store.at(`lobbies/${host.lobbyId}`)).sort())
      .toEqual(['code', 'createdAt', 'host', 'open', 'seed', 'slots', 'version']);
  });
});
