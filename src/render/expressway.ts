// Expressways: a barrier down the middle, a lane more each way, lamps in a row
// and boards over the lanes.
//
// The tarmac is laid with the rest of the road, only wider. This is the paint on
// it, since there are more lines than anywhere else, and what stands on it. Made
// in sections a few hundred metres long, each one piece of each material, so the
// far end costs nothing until you can see it.

import * as THREE from 'three';
import type { DividedSection } from '../sim/biomes';
import { TRACK } from '../sim/config';
import type { Track } from '../sim/track';
import { PAINT, tinted } from './closures';
import { CONCRETE_TILE, type Masonry } from './masonry';
import { drawn, painted, type Spot, type Works } from './paving';
import type { SignYard } from './roadsigns';
import { gantryBoard, laneSignal, roadBegins } from './signfaces';

export const SECTION = 260;
const LAMP_EVERY = 46;
const LAMP_HIGH = 10.5;
const LAMP_REACH = 2.5;
const GANTRY_EVERY = 390;
/** Underside of a gantry's beam, well over the tallest lorry. */
const HEADROOM = 5.9;

/** A concrete barrier with a sloped foot both sides, walked over from the left. */
const BARRIER: [number, number][] = [
  [-0.31, -0.2], [-0.31, 0.07], [-0.18, 0.32], [-0.1, 0.86], [0.1, 0.86], [0.18, 0.32], [0.31, 0.07], [0.31, -0.2],
];

/** The whole of an expressway, widening and narrowing included. */
export const reach = (d: DividedSection, track: Track): { from: number; to: number } => ({
  from: d.from - TRACK.medianRamp, to: Math.min(track.length, d.to + TRACK.medianRamp),
});

export const expressways = (track: Track): DividedSection[] => track.divided.filter((d) => d.expressway);

/** Where the barrier starts and stops. */
export function barrierSpan(track: Track, d: DividedSection): { from: number; to: number } {
  let { from, to } = reach(d, track);
  while (from < to && !track.barrierAt(from)) from += 1;
  while (to > from && !track.barrierAt(to)) to -= 1;
  return { from, to };
}

function lampSpots(track: Track, d: DividedSection): number[] {
  const { from, to } = barrierSpan(track, d);
  const out: number[] = [];
  for (let s = from + 14; s < to - 8; s += LAMP_EVERY) out.push(s);
  return out;
}

/** Under every lamp there is, for the few real lights to be moved between. */
export function expresswayLamps(track: Track): THREE.Vector3[] {
  return expressways(track).flatMap((d) => lampSpots(track, d).flatMap((s) => [-1, 1].map((side) => {
    const p = track.toWorld(s, side * LAMP_REACH);
    return new THREE.Vector3(p.x, p.y + LAMP_HIGH - 0.15, p.z);
  })));
}

export interface ExpresswayKit {
  track: Track;
  masonry: Masonry;
  works: Works;
  yard: SignYard;
  extra: { plastic: THREE.Material; lamp: THREE.Material };
}

/** Build the part of an expressway between two places on it. */
export function buildExpressway(kit: ExpresswayKit, d: DividedSection, from: number, to: number): void {
  const { track, masonry, works } = kit;
  const at = (s: number, lateral: number, up = 0): Spot => {
    const p = track.toWorld(s, lateral);
    return { x: p.x, y: p.y + up, z: p.z };
  };
  /** A line along the road, wherever `lateral` puts it. */
  const along = (a: number, b: number, lateral: (s: number) => number, step = 4, up = PAINT): Spot[] => {
    const out: Spot[] = [];
    for (let s = a; s < b - 0.01; s += step) out.push(at(s, lateral(s), up));
    out.push(at(b, lateral(b), up));
    return out;
  };

  // --- lines --------------------------------------------------------------------
  for (const side of [-1, 1]) {
    works.add(masonry.yellow, painted(along(from, to, (s) => side * (track.medianAt(s) + 0.25)), 0.14));
    works.add(masonry.paint, painted(along(from, to, (s) => side * (track.edgeAt(s, side) - 0.3)), 0.18));
    for (let s = Math.ceil(from / 12) * 12; s + 3 <= to; s += 12) {
      works.add(masonry.paint, painted(along(s, s + 3, (x) => track.laneAt(side * 4.5, x), 3), 0.15));
      // Between the second lane and the third, once there is a third.
      if (track.expresswayAt(s) < 0.6) continue;
      const middle = (x: number): number =>
        (track.laneAt(side * TRACK.laneCentres[3], x) + track.laneAt(side * 11.25, x)) / 2;
      works.add(masonry.paint, painted(along(s, s + 3, middle, 3), 0.15));
    }
  }

  // --- down the middle ------------------------------------------------------------
  const span = barrierSpan(track, d);
  const [a, b] = [Math.max(from, span.from + 3), Math.min(to, span.to - 3)];
  if (b > a) works.add(masonry.concrete, drawn(along(a, b, () => 0, 6, 0), BARRIER, CONCRETE_TILE), true);
  for (const [end, way] of [[span.from, 1], [span.to, -1]] as const) {
    if (end < from || end >= to) continue;
    // Something to hit that is not the end of a concrete wall.
    for (let i = 0; i < 3; i++) {
      const p = at(end + way * (0.4 + i * 1.05), 0);
      const drum = new THREE.CylinderGeometry(0.42, 0.45, 1, 14);
      drum.translate(p.x, p.y + 0.5, p.z);
      works.add(kit.extra.plastic, tinted(drum, i % 2 ? DARK : WARN), true);
    }
  }
  for (const s of lampSpots(track, d)) if (s >= from && s < to) lampPost(kit, s);

  // --- over the lanes ---------------------------------------------------------------
  let n = 0;
  for (let s = d.from + 40; s < d.to - 60; s += GANTRY_EVERY / 2) {
    const way = n % 2 ? -1 : 1;
    if (s >= from && s < to) gantry(kit, s, way, Math.round(d.from) + n);
    n++;
  }
  for (const [s, begins] of [[reach(d, track).from + 12, true], [reach(d, track).to - 12, false]] as const) {
    if (s < from || s >= to) continue;
    const lateral = track.limitAt(s, 1) + 1.1;
    kit.yard.pole(s, lateral, 3.9);
    kit.yard.add(begins ? 'fast-road' : 'fast-road-ends', () => roadBegins(begins), {
      s, lateral, height: 3.1, width: 1.5, tall: 1.5,
    });
  }
}

const WARN = new THREE.Color(0xd9a514);
const DARK = new THREE.Color(0x1c1e22);

/** A tube from one point to another. */
function strut(a: Spot, b: Spot, thick: number, sides = 6): THREE.BufferGeometry {
  const from = new THREE.Vector3(a.x, a.y, a.z);
  const way = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
  const long = way.length();
  const geo = new THREE.CylinderGeometry(thick, thick, long, sides, 1, true);
  geo.translate(0, long / 2, 0);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize()));
  geo.translate(from.x, from.y, from.z);
  return geo;
}

/** One tall post on the barrier with an arm over each carriageway. */
function lampPost({ track, masonry, works, extra }: ExpresswayKit, s: number): void {
  const p = track.toWorld(s, 0);
  const post = new THREE.CylinderGeometry(0.075, 0.15, LAMP_HIGH - 0.7, 8, 1, true);
  post.translate(p.x, p.y + 0.7 + (LAMP_HIGH - 0.7) / 2, p.z);
  works.add(masonry.steel, post, true);
  for (const side of [-1, 1]) {
    const elbow = track.toWorld(s, side * 0.05);
    const end = track.toWorld(s, side * (LAMP_REACH - 0.35));
    works.add(masonry.steel, strut(
      { x: elbow.x, y: p.y + LAMP_HIGH - 0.25, z: elbow.z }, { x: end.x, y: p.y + LAMP_HIGH + 0.12, z: end.z }, 0.045,
    ));
    const out = track.toWorld(s, side * LAMP_REACH);
    const head = new THREE.BoxGeometry(0.85, 0.1, 0.3);
    head.rotateY(p.heading);
    head.translate(out.x, p.y + LAMP_HIGH + 0.13, out.z);
    works.add(masonry.steel, head);
    const glass = new THREE.PlaneGeometry(0.7, 0.24);
    glass.rotateX(Math.PI / 2);
    glass.rotateY(p.heading);
    glass.translate(out.x, p.y + LAMP_HIGH + 0.075, out.z);
    works.add(extra.lamp, glass);
  }
}

/** A lattice beam over one carriageway, with boards on it for whoever is coming. */
function gantry({ track, masonry, works, yard }: ExpresswayKit, s: number, way: 1 | -1, pick: number): void {
  const inner = 0;
  const outer = track.pavedAt(s, way) + 0.9;
  const p = track.toWorld(s, 0);
  const cross = (lateral: number, up: number, ds = 0): Spot => {
    const q = track.toWorld(s + ds, way * lateral);
    return { x: q.x, y: p.y + up, z: q.z };
  };
  for (const lateral of [inner, outer]) {
    works.add(masonry.steel, strut(cross(lateral, lateral ? -0.3 : 0.7), cross(lateral, HEADROOM + 1.15), 0.15, 10), true);
  }
  const [low, high] = [HEADROOM, HEADROOM + 1.1];
  for (const ds of [-0.45, 0.45]) {
    for (const up of [low, high]) works.add(masonry.steel, strut(cross(inner, up, ds), cross(outer, up, ds), 0.06), true);
    const bays = 11;
    for (let i = 0; i < bays; i++) {
      const [x0, x1] = [(outer * i) / bays, (outer * (i + 1)) / bays];
      works.add(masonry.steel, strut(cross(x0, i % 2 ? high : low, ds), cross(x1, i % 2 ? low : high, ds), 0.032, 4));
    }
  }
  const facing = track.headingAt(s) + (way > 0 ? 0 : Math.PI);
  // Just proud of the beam, on the side it is read from.
  const board = (lateral: number, up: number): { x: number; y: number; z: number; facing: number } =>
    ({ ...cross(lateral, up, -way * 0.6), facing });
  yard.world(`board-${pick % 6}`, () => gantryBoard(pick % 6), board(track.medianAt(s) + 6.6, HEADROOM + 1.15), 7.6, 3);
  for (const lane of TRACK.express.lanes) {
    yard.world('limit', laneSignal, board(track.medianAt(s) + lane + 0.02, HEADROOM - 0.78), 0.9, 0.9);
  }
}
