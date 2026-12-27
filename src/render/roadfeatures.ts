// Everything built because of what the road is doing: roundabouts, the boards
// round a corner, and the warning before either.
//
// One group for each feature, hidden as a whole once the fog has it.

import * as THREE from 'three';
import type { RoadFeature } from '../sim/features';
import type { Track } from '../sim/track';
import type { DistanceCull } from './cull';
import type { Ground } from './ground';
import { makeMasonry, type MasonryTextures } from './masonry';
import { Works } from './paving';
import type { RoadMaterials } from './roadmesh';
import { SignYard } from './roadsigns';
import { buildRoundabout, roundaboutMaterials } from './roundabouts';
import { chevronFace, roundaboutBoard, speedPlate, warningFace } from './signfaces';

export interface FeatureHandle {
  group: THREE.Group;
  cull: DistanceCull;
  dispose(): void;
}

/** Metres ahead of the first of a bend that its warning stands. */
const WARNED = 115;
/** Chevrons are this far apart round the outside of the bend, over the ground. */
const BOARDS = 6.5;

/** The pace of the slowest part, rounded down to a figure they would print. */
function advised(track: Track, from: number, to: number): number {
  let slowest = Infinity;
  for (let s = from; s <= to; s += 2) slowest = Math.min(slowest, track.pace.cornerAt(s));
  return Math.floor((slowest * 3.6) / 10) * 10;
}

/** A diamond with a speed under it, on both sides so traffic cannot hide it. */
function warn(yard: SignYard, track: Track, s: number, name: string, face: () => THREE.Texture, kmh: number): void {
  for (const side of [-1, 1]) {
    const lateral = side * (track.limitAt(s, side) + 0.7);
    yard.pole(s, lateral, 3.9);
    yard.add(name, face, { s, lateral, height: 3.2, width: 1.75, tall: 1.75 });
    yard.add(`${kmh}`, () => speedPlate(kmh), { s, lateral, height: 1.9, width: 0.85, tall: 0.85 });
  }
}

function buildTurn(track: Track, f: RoadFeature, yard: SignYard): void {
  const arc = f.arcs[0]!;
  const left = f.turn > 0;
  warn(
    yard, track, arc.from - WARNED, left ? 'bend-left' : 'bend-right',
    () => warningFace(left ? 'left' : 'right'), advised(track, arc.from, arc.to),
  );
  const outside = left ? 1 : -1;
  // From where a rider coming in first sees across the bend, round to where
  // the next one would point at nothing.
  let s = arc.from + arc.ease * 0.4;
  while (s < arc.to - arc.ease * 0.3) {
    const lateral = outside * (track.limitAt(s, outside) + 0.55);
    // Facing back to somebody still on the way in, not to the one going by.
    const seen = track.headingAt(Math.max(arc.from - 20, s - f.radius * 0.75));
    yard.pole(s, lateral, 2.3);
    yard.add(left ? 'chevron-left' : 'chevron-right', () => chevronFace(left), {
      s, lateral, height: 1.72, width: 1.15, tall: 1.4, turn: seen - track.headingAt(s),
    });
    s += BOARDS / track.stretch(s, lateral);
  }
}

function signRoundabout(track: Track, f: RoadFeature, yard: SignYard): void {
  const [entry] = f.arcs;
  warn(yard, track, entry!.from - WARNED, 'round', () => warningFace('round'), advised(track, entry!.from, f.arcs[2]!.to));
  // The plan of it, big enough to read at speed, on legs behind the barrier.
  const s = entry!.from - 86;
  const lateral = track.limitAt(s, 1) + 3.9;
  const { arms, way } = f.ring!;
  const pick = Math.round(f.at);
  yard.add(`plan-${pick}`, () => roundaboutBoard(arms, way ? 3 : 2, pick), {
    s, lateral, height: 4.2, width: 6, tall: 3.75, turn: 0.06,
  });
  for (const off of [-2.1, 2.1]) yard.pole(s, lateral + off, 5.9);
}

export function buildRoadFeatures(
  track: Track, ground: Ground, road: RoadMaterials, textures: MasonryTextures,
): FeatureHandle {
  const group = new THREE.Group();
  group.name = 'road-features';
  const disposables: { dispose(): void }[] = [];
  const parts: { group: THREE.Group; x: number; z: number; reach: number }[] = [];
  const masonry = makeMasonry(textures);
  disposables.push(masonry);
  const extra = roundaboutMaterials(disposables);

  for (const f of track.features) {
    const part = new THREE.Group();
    const yard = new SignYard(track);
    if (f.kind === 'turn') buildTurn(track, f, yard);
    const ring = track.rings.find((r) => r.feature === f);
    if (ring) {
      const works = new Works();
      signRoundabout(track, f, yard);
      buildRoundabout({ track, ground, road, masonry, works, yard, extra }, ring);
      part.add(...works.build(disposables));
    }
    part.add(...yard.build(disposables));
    group.add(part);
    const mid = track.sampleAt(f.at);
    parts.push({ group: part, x: mid.x, z: mid.z, reach: f.to - f.from });
  }

  return {
    group,
    cull(x, z, radius) {
      for (const p of parts) p.group.visible = Math.hypot(p.x - x, p.z - z) < radius + p.reach;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
