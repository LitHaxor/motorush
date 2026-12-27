// Bridges: the deck, what holds it up, and what stops you going off it.
//
// The road over one is straight and level, so each is built square, in its own
// space with the road running away down -z, and set down over its valley in one
// go. Three kinds: girders on piers, a pair of steel arches the deck hangs from,
// and a cable-stayed one for the widest rivers.

import * as THREE from 'three';
import type { Bridge, Track } from '../sim/track';
import { BRIDGE } from '../sim/features';
import { TRACK } from '../sim/config';
import type { Ground } from './ground';
import { CONCRETE_TILE, type Masonry } from './masonry';
import { drawn, type Spot, type Works } from './paving';
import type { RoadMaterials } from './roadmesh';
import type { SignYard } from './roadsigns';
import { bridgeName } from './signfaces';

/** Face of the parapet, exactly where a bike is stopped, and the outside of the deck. */
const FACE = TRACK.halfWidth + BRIDGE.kerb;
const EDGE = FACE + 0.5;
const LAMP_EVERY = 38;
const LAMP_HIGH = 8.6;

export interface BridgeKit {
  track: Track;
  ground: Ground;
  road: RoadMaterials;
  masonry: Masonry;
  works: Works;
  yard: SignYard;
  extra: BridgeMaterials & { lamp: THREE.Material };
}

export interface BridgeMaterials {
  /** Painted steelwork, in one of a few colours a railway or a council would choose. */
  girders: THREE.Material[];
  cable: THREE.Material;
}

export function bridgeMaterials(disposables: { dispose(): void }[]): BridgeMaterials {
  const made = {
    girders: [0x35564a, 0x7b3426, 0x7d929d].map((color) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.35 })),
    cable: new THREE.MeshStandardMaterial({ color: 0xc9cdd0, roughness: 0.45, metalness: 0.2 }),
  };
  disposables.push(...made.girders, made.cable);
  return made;
}

/** Where its lamps stand: along the deck, and which side. */
const lampSpots = (b: Bridge): { s: number; side: number }[] => {
  const out: { s: number; side: number }[] = [];
  for (let s = b.from + 16, i = 0; s < b.to - 10; s += LAMP_EVERY / 2, i++) out.push({ s, side: i % 2 ? -1 : 1 });
  return out;
};

export const bridgeLamps = (track: Track): THREE.Vector3[] => track.bridges.flatMap((b) =>
  lampSpots(b).map(({ s, side }) => {
    const p = track.toWorld(s, side * (FACE - 1.4));
    return new THREE.Vector3(p.x, p.y + LAMP_HIGH - 0.1, p.z);
  }));

type Point = readonly [number, number, number];

/** A rectangular member along a path. `wide` is across the bridge, `deep` along its own normal. */
function member(path: readonly Point[], wide: number, deep: number): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const at = path.map((p) => new THREE.Vector3(...p));
  let along = 0;
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const way = new THREE.Vector3();
  const corners = at.map((p, i) => {
    way.subVectors(at[Math.min(at.length - 1, i + 1)]!, at[Math.max(0, i - 1)]!).normalize();
    side.crossVectors(way, Math.abs(way.y) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)).normalize();
    up.crossVectors(side, way);
    const s = side.clone().multiplyScalar(wide / 2);
    const u = up.clone().multiplyScalar(deep / 2);
    return [
      p.clone().sub(s).sub(u), p.clone().add(s).sub(u), p.clone().add(s).add(u), p.clone().sub(s).add(u),
    ];
  });
  for (let f = 0; f < 4; f++) {
    along = 0;
    const across = f % 2 ? deep : wide;
    for (let i = 0; i < at.length; i++) {
      if (i) along += at[i]!.distanceTo(at[i - 1]!);
      const k = position.length / 3;
      for (const c of [corners[i]![f]!, corners[i]![(f + 1) % 4]!]) position.push(c.x, c.y, c.z);
      uv.push(0, along / CONCRETE_TILE, across / CONCRETE_TILE, along / CONCRETE_TILE);
      if (i) index.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A round bar between two points. */
function bar(a: Point, b: Point, thick: number, sides = 6): THREE.BufferGeometry {
  const way = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const long = way.length();
  const geo = new THREE.CylinderGeometry(thick, thick, long, sides, 1, true);
  geo.translate(0, long / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize()));
  geo.translate(...a);
  return geo;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const long = Math.max(w, d);
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * long) / CONCRETE_TILE, (uv.getY(i) * h) / CONCRETE_TILE);
  geo.translate(x, y, z);
  return geo;
}

/** Build one, and hand back the ground under it, which nobody else will have laid. */
export function buildBridge(kit: BridgeKit, b: Bridge): THREE.Mesh[] {
  const { track, ground, road, masonry, works, yard, extra } = kit;
  const length = b.to - b.from;
  const half = length / 2;
  const middle = track.sampleAt(b.feature.at);
  const settle = new THREE.Matrix4().makeRotationY(middle.heading).setPosition(middle.x, b.y, middle.z);
  const add = (material: THREE.Material, geo: THREE.BufferGeometry, cast = false): void =>
    works.add(material, geo.applyMatrix4(settle), cast);
  /** Height of the land under a point of the bridge, over the deck. */
  const land = (x: number, z: number): number => ground.heightAt(b.feature.at - z, x);
  const pick = Math.round(b.feature.at);
  const girder = extra.girders[pick % extra.girders.length]!;

  // Up the road: from +z to -z.
  const line: Spot[] = [];
  const bays = Math.ceil(length / 24);
  for (let i = 0; i <= bays; i++) line.push({ x: 0, y: 0, z: half - (length * i) / bays });

  // --- parapets, and the deck between them -----------------------------------------
  add(masonry.concrete, drawn(line, [
    [FACE, -0.06], [FACE, 0.82], [FACE + 0.07, 0.9], [EDGE - 0.08, 0.9], [EDGE, 0.82], [EDGE, -0.55],
  ], CONCRETE_TILE), true);
  add(masonry.concrete, drawn(line, [
    [-EDGE, -0.55], [-EDGE, 0.82], [0.08 - EDGE, 0.9], [-FACE - 0.07, 0.9], [-FACE, 0.82], [-FACE, -0.06],
  ], CONCRETE_TILE), true);
  // Under it, walked from right to left so that it faces down.
  const ribs = b.kind === 'beam' ? [7.4, 2.5, -2.5, -7.4] : [6, -6];
  const deep = b.kind === 'beam' ? 2.7 : 1.9;
  add(masonry.pier, drawn(line, [
    [EDGE, -0.55], [EDGE, -0.95], [EDGE - 1.6, -1.2],
    ...ribs.flatMap((x): [number, number][] => [[x + 0.85, -1.2], [x + 0.6, -deep], [x - 0.6, -deep], [x - 0.85, -1.2]]),
    [1.6 - EDGE, -1.2], [-EDGE, -0.95], [-EDGE, -0.55],
  ], CONCRETE_TILE), true);
  const posts = Math.round(length / 3.2);
  for (const side of [-1, 1]) {
    const x = side * (FACE + 0.25);
    add(masonry.steel, bar([x, 1.22, half], [x, 1.22, -half], 0.05));
    for (let i = 0; i <= posts; i++) add(masonry.steel, box(0.06, 0.36, 0.09, x, 1.06, half - (length * i) / posts));
  }
  for (const end of [-1, 1]) {
    // The joint you feel, and the wall the end of the deck sits on.
    add(masonry.steel, box(FACE * 2, 0.02, 0.32, 0, 0.012, end * half));
    add(masonry.pier, box(EDGE * 2 + 1.2, 7, 2.2, 0, -4.05, end * (half + 1)));
  }

  if (b.kind === 'beam') piers(add, masonry, half, length, land);
  if (b.kind === 'arch') arches(add, girder, extra.cable, half, length);
  if (b.kind === 'cable') pylons(add, kit, half, length, b, land);

  // --- lamps -----------------------------------------------------------------------
  for (const { s, side } of lampSpots(b)) {
    const z = b.feature.at - s;
    const x = side * (FACE + 0.25);
    add(masonry.steel, bar([x, 0.9, z], [x, LAMP_HIGH, z], 0.07, 8), true);
    add(masonry.steel, bar([x, LAMP_HIGH - 0.1, z], [side * (FACE - 1.1), LAMP_HIGH + 0.05, z], 0.04));
    add(masonry.steel, box(0.8, 0.09, 0.28, side * (FACE - 1.4), LAMP_HIGH + 0.05, z));
    const glass = new THREE.PlaneGeometry(0.66, 0.22);
    glass.rotateX(Math.PI / 2);
    glass.translate(side * (FACE - 1.4), LAMP_HIGH - 0.005, z);
    add(extra.lamp, glass);
  }

  const s = b.from - 22;
  const lateral = track.limitAt(s, 1) + 1.6;
  yard.pole(s, lateral, 2.5);
  yard.add(`bridge-${pick}`, () => bridgeName(pick), { s, lateral, height: 2, width: 2.6, tall: 0.95 });

  return [groundUnder(track, ground, road, b)];
}

/**
 * The land under the deck. Everywhere else the road lies on it, so the land
 * starts at the edge of the road and there is a gap where a bridge goes over.
 */
function groundUnder(track: Track, ground: Ground, road: RoadMaterials, b: Bridge): THREE.Mesh {
  const columns = [-13, -10, -6.5, -3, 0, 3, 6.5, 10, 13];
  const rows = Math.ceil((b.to - b.from + 6) / 3);
  const position: number[] = [];
  const uv: number[] = [];
  const rockUv: number[] = [];
  const index: number[] = [];
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  for (let r = 0; r <= rows; r++) {
    const s = b.from - 3 + r * 3;
    // Tucked under the road where the two meet at either end.
    const under = s < b.from || s > b.to ? 0.5 : 0;
    columns.forEach((lateral, c) => {
      track.toWorld(s, lateral, p);
      position.push(p.x, p.y + ground.heightAt(s, lateral) - under, p.z);
      uv.push(p.x / 40, p.z / 40);
      rockUv.push(s / 20, lateral / 20);
      if (r === 0 || c === 0) return;
      const k = r * columns.length + c;
      const n = columns.length;
      index.push(k - n - 1, k - n, k - 1, k - n, k, k - 1);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('rockUv', new THREE.Float32BufferAttribute(rockUv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, road.land);
  mesh.receiveShadow = true;
  return mesh;
}

type Add = (material: THREE.Material, geo: THREE.BufferGeometry, cast?: boolean) => void;

/** Pairs of columns with a beam across the top of each, down to the bed. */
function piers(add: Add, masonry: Masonry, half: number, length: number, land: (x: number, z: number) => number): void {
  const spans = Math.max(3, Math.round(length / 33));
  for (let i = 1; i < spans; i++) {
    const z = half - (length * i) / spans;
    add(masonry.pier, box(19, 1.5, 2, 0, -3.45, z), true);
    for (const x of [-5.4, 5.4]) {
      const foot = land(x, z) - 1.5;
      const tall = -4.2 - foot;
      const column = new THREE.CylinderGeometry(0.95, 1.05, tall, 18, 1, true);
      const uv = column.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 2.2, (uv.getY(k) * tall) / CONCRETE_TILE);
      column.translate(x, foot + tall / 2, z);
      add(masonry.pier, column, true);
      add(masonry.pier, box(4, 1.6, 4, x, foot + 1.4, z));
    }
  }
}

/** Two arches over the parapets, leaning on nothing: the deck ties their feet together. */
function arches(add: Add, girder: THREE.Material, cable: THREE.Material, half: number, length: number): void {
  const rise = length * 0.165;
  const high = (z: number): number => rise * (1 - (z / half) ** 2) - 0.6;
  const x = EDGE + 0.85;
  const steps = 30;
  for (const side of [-1, 1]) {
    const path: Point[] = [];
    for (let i = 0; i <= steps; i++) {
      const z = half - (length * i) / steps;
      path.push([side * x, high(z), z]);
    }
    add(girder, member(path, 1, 1.5), true);
    add(girder, member([[side * x, -0.7, half + 1.5], [side * x, -0.7, -half - 1.5]], 0.9, 1.3), true);
    for (const end of [-1, 1]) add(girder, box(1.7, 2.3, 3.4, side * x, -0.7, end * (half - 0.6)), true);
    const hangers = Math.round(length / 7.4);
    for (let i = 1; i < hangers; i++) {
      const z = half - (length * i) / hangers;
      if (high(z) > 1.6) add(cable, bar([side * x, 0, z], [side * x, high(z) - 0.6, z], 0.05, 5));
    }
  }
  // Braces between the two, wherever there is room to ride under them.
  const clear = 8.2;
  const reach = half * Math.sqrt(Math.max(0, 1 - (clear + 0.6) / rise));
  const braces = Math.max(2, Math.round((reach * 2) / 11));
  for (let i = 0; i <= braces; i++) {
    const z = reach - (reach * 2 * i) / braces;
    add(girder, bar([-x, high(z), z], [x, high(z), z], 0.24, 8), true);
    if (i === braces) continue;
    const next = z - (reach * 2) / braces;
    add(girder, bar([-x, high(z), z], [x, high(next), next], 0.13, 6), true);
    add(girder, bar([x, high(z), z], [-x, high(next), next], 0.13, 6), true);
  }
}

/** Two towers standing in the river, and the deck hung from the tops of them. */
function pylons(
  add: Add, { masonry, extra }: BridgeKit, half: number, length: number, b: Bridge,
  land: (x: number, z: number) => number,
): void {
  const top = length * 0.155 + 8;
  const legAt = (y: number): number => (y > 0 ? 12.7 + ((1.75 - 12.7) * y) / top : 12.7 - y * 0.06);
  for (const end of [-1, 1]) {
    const z = end * length * 0.25;
    const foot = Math.min(land(13, z), land(-13, z)) - 2;
    for (const side of [-1, 1]) {
      add(masonry.concrete, member([
        [side * legAt(foot), foot, z], [side * legAt(-0.1), -0.1, z], [side * legAt(top), top, z],
      ], 1.7, 2.7), true);
      // Fans of cable from the head of the tower to the edges of the deck.
      const reach = length * 0.25 - 5;
      const count = Math.floor(reach / 8.6);
      for (const way of [-1, 1]) {
        for (let i = 1; i <= count; i++) {
          const from = top - 1.5 - (count - i) * 1.7;
          add(extra.cable, bar(
            [side * (legAt(from) + 0.3), from, z], [side * (EDGE + 0.05), 0.35, z + way * (i * (reach / count) + 3)], 0.075, 5,
          ));
        }
      }
    }
    add(masonry.concrete, box(27, 1.7, 2.3, 0, -2.95, z), true);
    const high = top * 0.6;
    add(masonry.concrete, box(legAt(high) * 2, 1.6, 1.9, 0, high, z), true);
    add(masonry.concrete, box(5.2, 3.6, 2.9, 0, top - 0.6, z), true);
    const cap = new THREE.CylinderGeometry(4.6, 5, 4.4, 28);
    for (const side of [-1, 1]) {
      add(masonry.pier, cap.clone().translate(side * 13.6, b.water - b.y - 0.9, z), true);
    }
    cap.dispose();
  }
}
