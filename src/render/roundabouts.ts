// Roundabouts: the ring, the arms, the islands and what stands on them.
//
// Our own half of the road is laid with the rest of the race. This lays the
// other half round the far side, the arms the race does not use, and every verge
// and kerb between them. All four arms are one shape: ours, measured off the road
// as it was really laid, turned round the middle and reflected.

import * as THREE from 'three';
import { smoothstep } from '../sim/centreline';
import { makeRng } from '../sim/mathx';
import { ROUNDABOUT } from '../sim/roundabout';
import type { Ring, Track } from '../sim/track';
import type { Ground } from './ground';
import { sideHalf } from './groundworks';
import { CONCRETE_TILE, SETTS_TILE, type Masonry } from './masonry';
import {
  between, dashes, drawn, filled, KERB, kerbSection, moved, painted, type Spot, type Works,
} from './paving';
import type { PlantSpot } from './plants';
import type { RoadMaterials } from './roadmesh';
import type { SignYard } from './roadsigns';
import { chevronFace, giveWayFace, keepRightFace } from './signfaces';

/** A hair under our own tarmac, which is laid over the top of it. */
const UNDER = -0.012;
const PAINT = 0.014;
const ASPHALT_TILE = 18;
/** The gravel's texture is stretched for the shoulders; this squares it up again. */
const GRAVEL_TILE = [3.6, 14.4] as const;
const LAWN_TILE = 40;
const PAVING_TILE = 8;
const RAIL_OUT = 4.5;
const VERGE_WIDE = 5.1;
const PAVEMENT_WIDE = 8;
/** Kerb of the middle island, just past where a bike is stopped. */
const islandRadius = (ring: Ring): number =>
  ring.radius - ROUNDABOUT.inside - ROUNDABOUT.kerb - 0.08;

type Arm = Ring['arms'][number];
/** Out along an arm, and to the right of somebody coming in by it. */
type Local = readonly [number, number];
interface Rib {
  inner: Local;
  outer: Local;
}

/** One half of an arm, from its far end in to where it runs into the ring. */
function ribs(track: Track, ring: Ring, arm: Arm): Rib[] {
  const [into] = ring.arms.filter((a) => a.use === 'in') as [Arm];
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  const local = (s: number, lateral: number): Local => {
    track.toWorld(s, lateral, p);
    const dx = p.x - ring.x;
    const dz = p.z - ring.z;
    return [dx * into.x + dz * into.z, dx * into.z - dz * into.x];
  };
  const out: Rib[] = [];
  if (arm.use === 'closed') {
    for (let back = arm.length - ring.reach; back > 0; back -= back > 60 ? 6 : 2.5) {
      const u = ring.reach + back;
      out.push({
        inner: [u, ROUNDABOUT.splitter * smoothstep((ROUNDABOUT.opens - back) / ROUNDABOUT.opens)],
        outer: [u, sideHalf(ring, u)],
      });
    }
  } else {
    for (let s = ring.enter - ROUNDABOUT.going; s < ring.enter - 0.5; s += 2.5) {
      out.push({ inner: local(s, track.innerAt(s)), outer: local(s, track.edgeAt(s, 1)) });
    }
  }
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const s = ring.enter + ((ring.on - ring.enter) * i) / steps;
    out.push({ inner: local(s, track.innerAt(s)), outer: local(s, track.edgeAt(s, 1)) });
  }
  return out;
}

export interface RoundaboutKit {
  track: Track;
  ground: Ground;
  road: RoadMaterials;
  masonry: Masonry;
  works: Works;
  yard: SignYard;
  extra: RoundaboutMaterials;
}

export interface RoundaboutMaterials {
  red: THREE.Material;
  white: THREE.Material;
  bronze: THREE.Material;
  rust: THREE.Material;
  pool: THREE.Material;
  spray: THREE.Material;
}

export function roundaboutMaterials(disposables: { dispose(): void }[]): RoundaboutMaterials {
  const made = {
    red: new THREE.MeshStandardMaterial({ color: 0xa81d16, roughness: 0.5 }),
    white: new THREE.MeshStandardMaterial({ color: 0xcfcdc6, roughness: 0.5 }),
    bronze: new THREE.MeshStandardMaterial({ color: 0x4d3a24, roughness: 0.45, metalness: 0.85 }),
    rust: new THREE.MeshStandardMaterial({ color: 0x7c4327, roughness: 0.78, metalness: 0.45 }),
    pool: new THREE.MeshStandardMaterial({ color: 0x12292c, roughness: 0.06, metalness: 0.1 }),
    spray: new THREE.MeshStandardMaterial({
      color: 0xdfeef2, roughness: 0.3, transparent: true, opacity: 0.42, depthWrite: false,
    }),
  };
  disposables.push(...Object.values(made));
  return made;
}

/** Scale a ready-made shape's texture coordinates to metres, so stone is stone-sized. */
function sized(geo: THREE.BufferGeometry, across: number, up: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * across) / CONCRETE_TILE, (uv.getY(i) * up) / CONCRETE_TILE);
  return geo;
}

export function buildRoundabout(kit: RoundaboutKit, ring: Ring): void {
  const { track, ground, road, masonry, works, yard } = kit;
  const town = ring.feature.biome === 'city' || ring.feature.biome === 'village';
  const outside = ring.radius + track.halfWidth;

  const heightOn = (arm: Arm, u: number): number => {
    const side = ground.sides.find((s) => s.arm === arm);
    if (!side) return ring.y;
    // The far end goes under the grass, as a road does over a rise.
    return side.heightAt(u) - 1.1 * smoothstep((u - arm.length + 26) / 26);
  };
  const place = (arm: Arm, [u, v]: Local, hand: number, up = 0): Spot => ({
    x: ring.x + arm.x * u + arm.z * v * hand,
    y: heightOn(arm, u) + up,
    z: ring.z + arm.z * u - arm.x * v * hand,
  });
  /** Round the ring from an arm, anticlockwise, which is the way everybody goes. */
  const round = (arm: Arm, angle: number, radius: number, up = 0): Spot =>
    place(arm, [Math.cos(angle) * radius, Math.sin(angle) * radius], 1, up - heightOn(arm, radius) + ring.y);
  const circle = (radius: number, up: number, n = 96): Spot[] =>
    Array.from({ length: n }, (_, i) => round(ring.arms[0]!, (i / n) * Math.PI * 2, radius, up));

  const halves = new Map(ring.arms.map((arm) => [arm, ribs(track, ring, arm)]));
  const line = (arm: Arm, edge: 'inner' | 'outer', hand: number, up = 0): Spot[] =>
    halves.get(arm)!.map((r) => place(arm, r[edge], hand, up));
  /** Whether our own half of the road is this half of this arm. */
  const ours = (arm: Arm, hand: number): boolean =>
    (arm.use === 'in' && hand > 0) || (arm.use === 'out' && hand < 0);
  /** Where the outside of each half meets the outside of the ring, as an angle from the arm. */
  const [lastU, lastV] = halves.get(ring.arms[0]!)!.at(-1)!.outer;
  const mouth = Math.atan2(lastV, lastU);

  // --- tarmac and paint ---------------------------------------------------
  const inside = circle(ring.radius - ROUNDABOUT.inside - ROUNDABOUT.kerb - 0.3, UNDER);
  const rim = circle(outside, UNDER);
  works.add(road.asphalt, between([...inside, inside[0]!], [...rim, rim[0]!], ASPHALT_TILE));
  for (const arm of ring.arms) {
    works.add(road.asphalt, between(line(arm, 'inner', -1, UNDER), line(arm, 'inner', 1, UNDER), ASPHALT_TILE));
    for (const hand of [-1, 1]) {
      if (!ours(arm, hand)) {
        works.add(road.asphalt, between(
          line(arm, 'inner', hand, UNDER), line(arm, 'outer', hand, UNDER), ASPHALT_TILE,
        ));
      }
      // A line along a half, some share of the way across it. Only as far as the
      // ring, unless it is the outside one, which runs on into the ring's own.
      // A side road's stop short of its far end, where it goes under the grass.
      const all = halves.get(arm)!.filter((r) => arm.use !== 'closed' || r.outer[0] < arm.length - 24);
      const meets = all.findIndex((r) => Math.hypot(...r.inner) < outside);
      const paint = (share: number, off: number, part: readonly Rib[]): Spot[] => part.map((r) => {
        const across = [r.outer[0] - r.inner[0], r.outer[1] - r.inner[1]] as const;
        const by = share + off / (Math.hypot(...across) || 1);
        return place(arm, [r.inner[0] + across[0] * by, r.inner[1] + across[1] * by], hand, PAINT);
      });
      const ends = all.slice(0, meets + 1);
      works.add(masonry.paint, painted(paint(1, -0.35, ours(arm, hand) ? all.slice(meets) : all), 0.16));
      if (ours(arm, hand)) continue;
      works.add(masonry.yellow, painted(paint(0, 0.24, ends), 0.13));
      if (arm.use !== 'closed') {
        for (const dash of dashes(paint(0.5, 0, ends), 3, 6)) works.add(masonry.paint, painted(dash, 0.14));
      }
    }
  }
  works.add(masonry.yellow, painted(circle(ring.radius - ROUNDABOUT.inside + 0.28, PAINT), 0.14, true));
  const middle = circle(ring.radius + 3.75, PAINT);
  for (const dash of dashes([...middle, middle[0]!], 2.4, 4.2)) works.add(masonry.paint, painted(dash, 0.14));

  // --- between one arm and the next ------------------------------------------
  const quarter = Math.PI / 2;
  ring.arms.forEach((arm, i) => {
    const next = ring.arms[(i + 1) % ring.arms.length]!;
    // Quarters round from this arm to the next one there is.
    const apart = (() => {
      const turn = Math.atan2(arm.z * next.x - arm.x * next.z, arm.x * next.x + arm.z * next.z);
      return turn > 0.1 ? turn : turn + Math.PI * 2;
    })();
    const bend: Spot[] = [];
    const steps = Math.max(2, Math.round((apart - mouth * 2) / 0.06));
    for (let k = 1; k < steps; k++) bend.push(round(arm, mouth + ((apart - mouth * 2) * k) / steps, outside));

    // Our own way in and out have their verges laid up to where they bend.
    const trim = (a: Arm, hand: number): Rib[] => {
      const all = halves.get(a)!;
      return ours(a, hand) ? all.slice(all.length - 20) : all;
    };
    const kerb = [
      ...trim(arm, 1).map((r) => place(arm, r.outer, 1)),
      ...bend,
      ...trim(next, -1).map((r) => place(next, r.outer, -1)).reverse(),
    ];
    const start = trim(arm, 1).map((r) => ({ arm, u: r.outer[0] }));
    const end = trim(next, -1).map((r) => ({ arm: next, u: r.outer[0] })).reverse();
    const where = [...start, ...bend.map(() => null), ...end];
    /** Verges are as wide as ours by the ring, and a side road's further out. */
    const taper = where.map((w) => (w && w.arm.use === 'closed' ? 1 - 0.68 * smoothstep((w.u - ring.reach - 10) / 40) : 1));

    if (town) {
      works.add(masonry.concrete, drawn(kerb, kerbSection(0.16), CONCRETE_TILE));
      const flags = taper.map((t) => 0.2 + (PAVEMENT_WIDE - 0.2) * Math.max(0.42, t));
      works.add(masonry.paving, between(moved(kerb, 0.2, false, 0.158), moved(kerb, flags, false, 0.158), PAVING_TILE));
      works.add(masonry.concrete, drawn(moved(kerb, flags), [[0, 0.158], [0, -0.5]], CONCRETE_TILE));
    } else {
      works.add(road.gravel, between(
        moved(kerb, -0.3, false, -0.025), moved(kerb, taper.map((t) => VERGE_WIDE * t), false, -0.025), GRAVEL_TILE,
      ));
    }

    // The rail, as far as the barriers across the arms nobody is using.
    const guarded = where.map((w) => !w || w.arm.use !== 'closed' || w.u < ring.reach + 7);
    const from = guarded.indexOf(true);
    const to = guarded.lastIndexOf(true);
    fence(works, road.rail, masonry.steel, moved(kerb, RAIL_OUT).slice(from, to + 1));

    // Lines: the edge of the ring, and give way to whoever is on it.
    const edge = Array.from({ length: steps + 1 }, (_, k) =>
      round(arm, mouth + ((apart - mouth * 2) * k) / steps, outside - 0.32, PAINT));
    works.add(masonry.paint, painted(edge, 0.16));
  });

  for (const arm of ring.arms) {
    buildSplitter(kit, ring, arm, halves.get(arm)!, place, town);
    // Everybody coming in gives way.
    const inner = halves.get(arm)!.find((r) => Math.hypot(...r.inner) < outside)?.inner;
    const from = inner ? Math.atan2(inner[1], inner[0]) + 0.02 : 0.05;
    const across = Array.from({ length: 13 }, (_, k) => round(arm, from + ((mouth - 0.05 - from) * k) / 12, outside + 0.15, PAINT));
    for (const dash of dashes(across, 0.55, 0.4)) works.add(masonry.paint, painted(dash, 0.42));

    const heading = Math.atan2(arm.x, arm.z);
    // Seen from the arm, standing on the island in front of everybody coming in.
    for (const k of [-1, 0, 1]) {
      const at = round(arm, 0.1 + k * 0.105, islandRadius(ring) - 1.3, 0);
      yard.world('ring-chevron', () => chevronFace(false), { ...at, y: at.y + 1.35, facing: heading }, 1.25, 1.5);
      yard.worldPole(at, 1.7);
    }
    const give = place(arm, [ring.reach + 1, 9 + ROUNDABOUT.splitter + 1.1], 1);
    yard.world('give-way', giveWayFace, { ...give, y: give.y + 2.35, facing: heading }, 1.05, 0.95);
    yard.worldPole(give, 2.7);
  }
  for (const arm of ring.arms) if (arm.use === 'closed') closeOff(kit, ring, arm, halves.get(arm)!, place, round);

  buildIsland(kit, ring, circle);
  if (town) {
    for (const arm of ring.arms) {
      if (arm.use !== 'closed') continue;
      const u = ring.reach + 24;
      const half = sideHalf(ring, u) - 0.6;
      for (let v = -half; v < half; v += 1.05) {
        const [a, b, c, d] = [[u, v], [u + 3.2, v], [u, v + 0.5], [u + 3.2, v + 0.5]].map((p) => place(arm, p as unknown as Local, 1, PAINT));
        works.add(masonry.paint, between([a!, b!], [c!, d!], 1));
      }
    }
  }
}

/** A rail on posts along a line, matching the one the road has. */
function fence(works: Works, rail: THREE.Material, steel: THREE.Material, line: readonly Spot[]): void {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let along = 0;
  let nextPost = 0;
  line.forEach((p, i) => {
    const q = line[i - 1];
    if (q) {
      const gap = Math.hypot(p.x - q.x, p.z - q.z);
      const facing = Math.atan2(p.x - q.x, p.z - q.z);
      while (nextPost <= along + gap) {
        const t = gap ? (nextPost - along) / gap : 0;
        const post = new THREE.BoxGeometry(0.14, 1, 0.14);
        post.rotateY(facing);
        post.translate(q.x + (p.x - q.x) * t, q.y + (p.y - q.y) * t + 0.42, q.z + (p.z - q.z) * t);
        works.add(steel, post, true);
        nextPost += 4;
      }
      along += gap;
      const k = (i - 1) * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    position.push(p.x, p.y + 0.42, p.z, p.x, p.y + 0.95, p.z);
    uv.push(0, along / 4, 1, along / 4);
  });
  if (line.length < 2) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  works.add(rail, geo);
}

type Place = (arm: Arm, at: Local, hand: number, up?: number) => Spot;

/** The island that parts an arm in two where it meets the ring. */
function buildSplitter(
  { masonry, works, yard }: RoundaboutKit, ring: Ring, arm: Arm, half: readonly Rib[], place: Place, town: boolean,
): void {
  const outside = ring.radius + 9 + 0.9;
  const side = half.map((r) => r.inner).filter(([u, v]) => v > 0.5 && Math.hypot(u, v) > outside);
  if (side.length < 3) return;
  const first = side[0]!;
  const nose: Local = [first[0] + 0.9, 0];
  // Clockwise from above, which puts the island on the right of its own kerb.
  const outline = [
    place(arm, nose, 1), ...side.map((p) => place(arm, p, -1)), ...[...side].reverse().map((p) => place(arm, p, 1)),
  ];
  const turning = outline.reduce((sum, p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    return sum + (p.x - ring.x) * (q.z - ring.z) - (q.x - ring.x) * (p.z - ring.z);
  }, 0);
  if (turning < 0) outline.reverse();
  works.add(masonry.concrete, drawn(outline, kerbSection(), CONCRETE_TILE, true));
  works.add(town ? masonry.paving : masonry.setts, filled(moved(outline, 0.2, true, KERB - 0.004), town ? PAVING_TILE : SETTS_TILE));

  const at = place(arm, [first[0] - 1.1, 0], 1);
  const facing = Math.atan2(arm.x, arm.z);
  yard.world('keep-right', keepRightFace, { ...at, y: at.y + 1.25, facing }, 0.8, 0.8);
  yard.worldPole(at, 1.6);
}

/** Barriers across an arm the race does not use. What you see there is what stops you. */
function closeOff(
  { works, extra }: RoundaboutKit, ring: Ring, arm: Arm, half: readonly Rib[], place: Place,
  round: (arm: Arm, angle: number, radius: number, up?: number) => Spot,
): void {
  // Just past the furthest anybody racing by can get.
  const radius = ring.radius + 9 + RAIL_OUT + 0.65;
  const rail = moved(half.map((r) => place(arm, r.outer, 1)), RAIL_OUT);
  const reach = rail.reduce((best, p) => {
    const dx = p.x - ring.x;
    const dz = p.z - ring.z;
    const gap = Math.abs(Math.hypot(dx, dz) - radius);
    return gap < best.gap ? { gap, angle: Math.abs(Math.atan2(dx * arm.z - dz * arm.x, dx * arm.x + dz * arm.z)) } : best;
  }, { gap: Infinity, angle: 0.4 }).angle;
  const count = Math.max(3, Math.round((reach * 2 * radius) / 2.12));
  for (let i = 0; i < count; i++) {
    const angle = -reach + ((i + 0.5) * reach * 2) / count;
    const at = round(arm, angle, radius);
    const body = barrier();
    body.rotateY(Math.atan2(arm.x, arm.z) + angle);
    body.translate(at.x, at.y, at.z);
    works.add(i % 2 ? extra.white : extra.red, body, true);
  }
}

/** A water-filled road barrier, two metres long. */
function barrier(): THREE.BufferGeometry {
  const shape = new THREE.Shape([
    [-0.29, 0], [0.29, 0], [0.29, 0.16], [0.17, 0.42], [0.13, 0.86], [0.09, 0.9], [-0.09, 0.9], [-0.13, 0.86],
    [-0.17, 0.42], [-0.29, 0.16],
  ].map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.98, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
  geo.translate(0, 0, -0.99);
  geo.rotateY(Math.PI / 2);
  return geo;
}

// ---------------------------------------------------------------- the middle

/** Height of the island's lawn at a distance from its middle, over the road. */
function mound(ring: Ring, out: number): number {
  const lawn = islandRadius(ring) - LAWN_FROM;
  return 0.42 + 1.25 * (1 - Math.min(1, (out / lawn) ** 2));
}
/** Kerb and a band of setts before the grass starts. */
const LAWN_FROM = 2.3;

function buildIsland(
  { masonry, road, works, extra }: RoundaboutKit, ring: Ring, circle: (radius: number, up: number, n?: number) => Spot[],
): void {
  const kerbAt = islandRadius(ring);
  const edge = circle(kerbAt, 0).reverse();
  works.add(masonry.concrete, drawn(edge, kerbSection(0.3, 0.36), CONCRETE_TILE, true), true);
  const lawn = kerbAt - LAWN_FROM;
  const close = (line: Spot[]): Spot[] => [...line, line[0]!];
  works.add(masonry.setts, between(close(circle(kerbAt - 0.34, 0.3)), close(circle(lawn, mound(ring, lawn))), SETTS_TILE));
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    const [a, b] = [lawn * (1 - i / rows), lawn * (1 - (i + 1) / rows)];
    works.add(road.lawn, between(close(circle(a, mound(ring, a))), close(circle(Math.max(b, 0.01), mound(ring, b))), LAWN_TILE));
  }

  const top = ring.y + mound(ring, 0);
  const put = (material: THREE.Material, geo: THREE.BufferGeometry, up: number, x = 0, z = 0, turn = 0): void => {
    if (turn) geo.rotateY(turn);
    geo.translate(ring.x + x, top + up, ring.z + z);
    works.add(material, geo, true);
  };
  const facing = Math.atan2(ring.arms[0]!.x, ring.arms[0]!.z);
  const { centre } = ring.feature.ring!;
  if (centre === 0) {
    // An obelisk on steps.
    [5.6, 4.4, 3.2].forEach((w, i) => put(masonry.concrete, sized(new THREE.BoxGeometry(w, 0.4, w), w, 0.4), i * 0.4 - 0.1, 0, 0, facing));
    put(masonry.concrete, sized(new THREE.BoxGeometry(2, 1.9, 2), 2, 1.9), 1.95, 0, 0, facing);
    put(masonry.concrete, sized(new THREE.CylinderGeometry(0.72, 1.12, 9.5, 4, 1), 5, 9.5), 7.6, 0, 0, facing + Math.PI / 4);
    put(masonry.concrete, sized(new THREE.CylinderGeometry(0, 0.72, 1.1, 4, 1), 3, 1.1), 12.9, 0, 0, facing + Math.PI / 4);
    for (let k = 0; k < 4; k++) {
      const plaque = new THREE.BoxGeometry(1.2, 0.85, 0.06);
      plaque.translate(0, 0, 1.02);
      put(extra.bronze, plaque, 2, 0, 0, facing + (k * Math.PI) / 2);
    }
  } else if (centre === 1) {
    // A fountain: a basin, a bowl on a stem, and the water between them.
    const wall = (radius: number): Spot[] => circle(radius, mound(ring, 0), 48).reverse();
    works.add(masonry.concrete, drawn(wall(5.2), [[0, -1], [0, 0.62], [-0.08, 0.66], [-0.08, 0.76], [0.52, 0.76], [0.52, 0.66], [0.44, 0.62], [0.44, 0]], CONCRETE_TILE, true), true);
    works.add(extra.pool, filled(circle(4.8, mound(ring, 0) + 0.5, 48), 4));
    const bowl = new THREE.LatheGeometry([
      [0, -0.6], [0.75, -0.6], [0.6, -0.1], [0.34, 0.5], [0.3, 1.5], [0.5, 1.9], [1.7, 2.35], [1.9, 2.55], [1.78, 2.55], [0.6, 2.2], [0, 2.15],
    ].map(([x, y]) => new THREE.Vector2(x, y)), 32);
    put(masonry.concrete, sized(bowl, 7, 5), 0.5);
    put(extra.pool, new THREE.CircleGeometry(1.7, 32).rotateX(-Math.PI / 2), 2.96);
    const jet = (radius: number, high: number, from: number, wide: number): THREE.BufferGeometry => new THREE.LatheGeometry(
      Array.from({ length: 11 }, (_, i) => {
        const t = i / 10;
        return new THREE.Vector2(radius + wide * t, from + high * 4 * t * (1 - t) - from * t * t);
      }), 40,
    );
    put(extra.spray, jet(1.85, 0.12, 2.5, 0.75), 0.5);
    put(extra.spray, jet(0.05, 1.9, 2.9, 1.1), 0.5);
  } else {
    // Three blades of weathered steel, leaning round each other.
    put(masonry.concrete, sized(new THREE.CylinderGeometry(2.7, 2.9, 0.7, 40), 18, 0.7), 0.15);
    for (let k = 0; k < 3; k++) {
      const shape = new THREE.Shape();
      shape.moveTo(-0.85, 0);
      shape.bezierCurveTo(-1.5, 3.4, -0.9, 6.6, 1.5, 9.6 - k * 1.3);
      shape.bezierCurveTo(0.35, 6.2, 0.2, 3.2, 0.95, 0);
      const blade = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1, curveSegments: 18 });
      blade.translate(0, 0, 0.85);
      put(extra.rust, blade, 0.45, 0, 0, facing + (k * Math.PI * 2) / 3);
    }
  }
}

/** Planting on the island, for the wood to grow with the rest. */
export function islandPlants(track: Track, ground: Ground): PlantSpot[] {
  const out: PlantSpot[] = [];
  for (const ring of track.rings) {
    const rng = makeRng((track.seed ^ Math.imul(Math.round(ring.feature.at), 0x9e3779b1)) >>> 0);
    const lawn = islandRadius(ring) - LAWN_FROM;
    const count = Math.round(lawn * 2.1);
    for (let i = 0; i < count; i++) {
      const angle = ((i + rng.range(-0.3, 0.3)) / count) * Math.PI * 2;
      const away = lawn - rng.range(1.4, 3);
      out.push({
        at: new THREE.Vector3(ring.x + Math.cos(angle) * away, ring.y + mound(ring, away) - 0.05, ring.z + Math.sin(angle) * away),
        height: rng.range(4.2, 7), rot: rng() * Math.PI * 2, species: 'bush', pick: rng(), tint: rng.range(0.85, 1.15),
      });
    }
    // The ends of the side roads, where they go over the rise and out of sight.
    if (ring.feature.biome === 'city') continue;
    for (const { ring: of, arm, heightAt } of ground.sides) {
      if (of !== ring) continue;
      for (let k = 0; k < 9; k++) {
        const u = arm.length + rng.range(-4, 14);
        const v = (k - 4) * 3.4 + rng.range(-1, 1);
        out.push({
          at: new THREE.Vector3(ring.x + arm.x * u + arm.z * v, heightAt(u) - 0.2, ring.z + arm.z * u - arm.x * v),
          height: rng.range(9, 15), rot: rng() * Math.PI * 2, species: rng.pick(['oak', 'broadleaf', 'conifer'] as const),
          pick: rng(), tint: rng.range(0.8, 1.1),
        });
      }
    }
  }
  return out;
}
