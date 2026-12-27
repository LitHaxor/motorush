// The land beside the road: its shape, and the mesh it is drawn as.
//
// The two are kept together because they are not the same thing. The shape is a
// smooth function; the mesh runs straight between a limited number of points,
// and on a mountainside that is metres away. Everything that stands on the
// ground asks this file where the ground is, and gets the drawn one.
//
// Built in sections a hundred-odd metres long, so the ones behind you cost
// nothing, and only the steep ones are cut finely enough to carry a cliff.

import * as THREE from 'three';
import { TRACK } from '../sim/config';
import { clamp, makeRng } from '../sim/mathx';
import { makeNoise } from '../sim/noise';
import { smoothstep } from '../sim/centreline';
import { BIOME, blendAt, coastAt, type BiomeSegment } from '../sim/biomes';
import { groundworks, type SideRoad } from './groundworks';
import { valleys } from './valley';
import type { Track } from '../sim/track';

/**
 * How far the ground is built behind the start line. The grid sits at s=0 and
 * the chase camera a few metres behind that, so without a run-up the bottom of
 * the screen during the countdown is just open sky.
 */
export const START_RUNUP = 120;

/** Height above the road surface at a point beside it. */
export type ElevateFn = (s: number, lateral: number) => number;

// ------------------------------------------------------------------- shape

/**
 * 0 on the verge, 1 once you are `over` metres past `from`. Squared, so the
 * ground beside the road stays flat and the landscape climbs further out.
 */
const rise = (lateral: number, from: number, over: number): number => {
  const t = Math.min(1, Math.max(0, Math.abs(lateral) - from) / over);
  return t * t;
};

/**
 * How a paddy is laid out: terraces stepping down away from the road, flooded to
 * just over their beds, with a bund round each.
 */
export const PADDY = { near: 16, wide: 26, drop: 0.7, tiers: 4, bed: 0.25, water: 0.17, bund: 0.9 };

/** Stepped paddy terraces: flat platforms falling away from the road. */
function paddyProfile(lateral: number): number {
  const d = Math.max(0, Math.abs(lateral) - PADDY.near);
  return -Math.floor(d / PADDY.wide) * PADDY.drop - PADDY.bed;
}

/** Ground falling away into the sea on one side of the road. */
function coastProfile(lateral: number, side: number, drop: number): number {
  const out = lateral * side; // positive on the seaward side
  if (out <= 0) {
    // Inland: a low bank rising away from the road.
    return Math.min(4, Math.max(0, -out - 18) * 0.12);
  }
  // Beach, then seabed.
  const beach = Math.max(0, out - 16);
  return -Math.min(drop + 3, beach * 0.22);
}

/**
 * Terrain height for the whole track, blended between biomes. Returns an
 * offset from the road surface, so 0 is level with the tarmac.
 */
export function makeTerrainElevation(biomes: readonly BiomeSegment[], seed: number): ElevateFn {
  const land = makeNoise(seed ^ 0x1a4d);
  const rock = makeNoise(seed ^ 0xc4a6);
  /** Folding noise at zero turns its smooth crossings into sharp crests. */
  const crest = (s: number, lateral: number): number =>
    1 - 2 * Math.abs(rock.at(s / 210, lateral / 330));

  // The mesh asks for a whole row at one `s` before moving on, and what country
  // it is in does not change across the row.
  const survey = (s: number) => ({
    s,
    city: blendAt(biomes, s, 'city'),
    hills: blendAt(biomes, s, 'hills'),
    paddy: blendAt(biomes, s, 'paddy'),
    jungle: blendAt(biomes, s, 'jungle'),
    mountain: blendAt(biomes, s, 'mountain'),
    village: blendAt(biomes, s, 'village'),
    coast: coastAt(biomes, s),
  });
  let here = survey(0);

  return (s, lateral) => {
    if (here.s !== s) here = survey(s);
    const { city, hills, paddy, jungle, mountain, village, coast } = here;

    const rolling = rise(lateral, 16, 45)
      * (land.at(s / 230, lateral / 300) * 18 + land.at(s / 90 + 40, lateral / 260 + 7) * 6);

    // Country rolling, flattened through town, the paddies and the village.
    let h = rolling * (1 - city) * (1 - paddy * 0.9) * (1 - village * 0.55);

    // Hills: the same land, considerably louder, with a line of crests on it.
    if (hills > 0) {
      h += (rolling * 1.4 + crest(s, lateral) * 20 * rise(lateral, 18, 40)) * hills;
    }

    // Jungle sits in a shallow valley, which closes the sightlines in.
    if (jungle > 0) {
      const d = Math.max(0, Math.abs(lateral) - 15);
      h += Math.min(1, d / 30) * 6 * jungle;
    }

    // Mountains: steep walls rising close to the road, so it reads as a pass
    // cut through rather than open hills.
    if (mountain > 0) {
      const d = Math.max(0, Math.abs(lateral) - 20);
      const climb = Math.min(1, d / 55);
      const wall = climb * climb * (52 + rock.along(s / 300 + 60) * 24);
      h += (wall + crest(s, lateral) * 20 * climb) * mountain;
    }

    if (paddy > 0) h += (paddyProfile(lateral) - h) * paddy;
    if (coast.blend > 0 && coast.side !== 0) {
      h += (coastProfile(lateral, coast.side, TRACK.coastDrop) - h) * coast.blend;
    }
    return h;
  };
}

// ------------------------------------------------------------------- lakes

export interface Lake {
  /** Middle of it along the road, and how far it runs either way. */
  s: number;
  half: number;
  side: -1 | 1;
  /** Its two shores, as distances from the centreline. */
  near: number;
  far: number;
  /** Height of the water in the world. */
  level: number;
}

const LAKES = { most: 3, apart: 900, near: 27, wide: 105, shortest: 60, longest: 120, fall: 3.6 };

/**
 * Where there is room for a lake: open country, a single road, and level enough
 * that the water would not have one end up a hill.
 *
 * Read off the finished road rather than decided with it. Nothing in a race
 * depends on a lake, so nobody has to be sent one.
 */
export function siteLakes(track: Track, biomes: readonly BiomeSegment[]): Lake[] {
  const rng = makeRng((track.seed ^ 0x1a4e) >>> 0);
  const found: (Lake & { fall: number })[] = [];
  for (let s = 260; s < track.length - 500; s += 30) {
    const half = rng.range(LAKES.shortest, LAKES.longest);
    const flip = rng.chance(0.5);
    const from = s - half - 35;
    const to = s + half + 35;
    if (from < 60 || biomes.some((b) => b.from - 50 < to && b.to + 50 > from)) continue;
    if (track.features.some((f) => f.from < to && f.to > from)) continue;
    let low = Infinity;
    let high = -Infinity;
    let bend = 0;
    let split = false;
    for (let at = from; at <= to; at += 10) {
      const { y } = track.sampleAt(at);
      low = Math.min(low, y);
      high = Math.max(high, y);
      bend += track.curvatureAt(at);
      split ||= track.medianAt(at) > 0;
    }
    if (split || high - low > LAKES.fall) continue;
    // On the outside of a bend, where there is room and you ride looking at it.
    const side = Math.abs(bend) < 0.004 ? (flip ? 1 : -1) : bend > 0 ? 1 : -1;
    // And not where the road comes back round behind it.
    let room = Infinity;
    for (let at = from; at <= to; at += 20) room = Math.min(room, track.ownGround(at, side));
    if (room < LAKES.near + LAKES.wide * 1.7) continue;
    let built = false;
    for (let at = from; at <= to; at += 20) {
      for (const out of [LAKES.near, 60, 95, 130]) built ||= track.clearance(at, side * out) < 12;
    }
    if (built) continue;
    found.push({
      s, half, side, near: LAKES.near, far: LAKES.near + LAKES.wide, level: low - 1.3, fall: high - low,
    });
  }
  // The flattest first, since those are the ones that look right.
  found.sort((a, b) => a.fall - b.fall || a.s - b.s);
  const kept: Lake[] = [];
  for (const { fall: _fall, ...lake } of found) {
    if (kept.length === LAKES.most) break;
    if (kept.every((k) => Math.abs(k.s - lake.s) > LAKES.apart)) kept.push(lake);
  }
  return kept.sort((a, b) => a.s - b.s);
}

// ---------------------------------------------------------------- paddies

export interface Paddy {
  from: number;
  to: number;
  /** Fields one after another along the road, each of them level. */
  fields: { from: number; to: number; level: number }[];
}

/** How much of a hill one field takes up, and how long it is where there is none. */
const FIELD = { climb: 1.1, longest: 54 };

/**
 * Cut the paddies into level fields, since the road beside them runs up and down
 * and water does not. Each is as high as the lowest of the road it lies along,
 * and starts and stops on a row of the land, so the two step in the same place.
 */
export function sitePaddies(track: Track, biomes: readonly BiomeSegment[]): Paddy[] {
  const road = (row: number): number => track.sampleAt(row * ROW - START_RUNUP).y;
  return biomes.filter((b) => b.kind === 'paddy').flatMap((b) => {
    const first = Math.ceil((Math.max(0, b.from) + START_RUNUP) / ROW);
    const last = Math.floor((Math.min(track.length, b.to) + START_RUNUP) / ROW);
    const fields: Paddy['fields'] = [];
    for (let row = first; row <= last;) {
      const start = row;
      let low = road(row);
      let high = low;
      while (++row <= last && (row - start) * ROW <= FIELD.longest) {
        const y = road(row);
        if (Math.max(high, y) - Math.min(low, y) > FIELD.climb) break;
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
      fields.push({ from: start * ROW - START_RUNUP, to: (row - 1) * ROW - START_RUNUP, level: low });
    }
    // None at all, if it starts past the end of the road.
    return fields.length ? [{ from: fields[0].from, to: fields[fields.length - 1].to, fields }] : [];
  });
}

/** What the fields at `s` are level with. */
export function paddyLevel({ fields }: Paddy, s: number): number {
  let i = fields.length - 1;
  while (i > 0 && s < fields[i].from) i--;
  return fields[i].level;
}

// ---------------------------------------------------------------- the sea

/** A stretch of sea: where its water starts and stops along the road. */
export interface Sea {
  from: number;
  to: number;
  side: -1 | 1;
  level: number;
}

/** How far the water runs on past each end of a coast, while the road stays over it. */
const SEA_PAST = 140;
/** How far over the water the road has to be, for the water to go by under it. */
const SEA_UNDER = 1;

/**
 * Where there is sea. The road is only held level along the coast itself, so
 * past either end it can drop below the water, and the water has to have
 * stopped by then: it would otherwise lie across the tarmac at head height.
 */
export function siteSeas(track: Track, biomes: readonly BiomeSegment[]): Sea[] {
  const seas: Sea[] = [];
  for (const { kind, side, from, to } of biomes) {
    const level = track.seaLevels.get(from);
    if (kind !== 'coast' || side === 0 || level === undefined) continue;
    const end = (s: number, way: 1 | -1): number => {
      let past = 0;
      while (past < SEA_PAST && track.sampleAt(s + way * (past + 2)).y > level + SEA_UNDER) past += 2;
      return clamp(s + way * past, 0, track.length);
    };
    seas.push({ from: end(from, -1), to: end(to, 1), side, level });
  }
  return seas;
}

/**
 * The headland each end of the sea runs up against, as heights over the water.
 * Without one the water stops in a straight line with nothing under it, since
 * the country it runs into is as likely as not to lie lower.
 */
const HEADLAND = { back: 14, wander: 10, beach: 0.2, top: 1.4, flat: 45, fall: 0.35 };

// --------------------------------------------------------------- crossroads

/** A part of the road near a point, that is not the part it is measured from. */
interface OtherRoad {
  at: number;
  across: number;
  /** How much say it has, from 1 where it is as near as our own to 0. */
  share: number;
}

/** Half as far away again as our own road, and another has no say. */
const SAY = 1.5;

/**
 * Which other parts of the road have a claim on a piece of ground beside it.
 *
 * A corner puts the road before it and the road after it either side of the
 * same field. Nearly everywhere the answer is none, and that is quick to tell.
 */
function roadsNear(track: Track): (s: number, lateral: number) => readonly OtherRoad[] {
  const every = Math.max(1, Math.round(4 / track.step));
  const spacing = every * track.step;
  const n = Math.floor((track.count - 1) / every) + 1;
  const none: readonly OtherRoad[] = [];
  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  const away = (q: number): number => {
    const dx = track.xs[q * every] - p.x;
    const dz = track.zs[q * every] - p.z;
    return dx * dx + dz * dz;
  };
  return (s, lateral) => {
    const out = Math.abs(lateral);
    if (track.ownGround(s, lateral) > out * (SAY + 0.3)) return none;
    track.toWorld(s, lateral, p);
    const limit = out * SAY;
    const here = Math.round(s / spacing);
    const found: OtherRoad[] = [];
    let before = Infinity;
    let at = away(0);
    for (let q = 0; q < n; q++) {
      const after = q + 1 < n ? away(q + 1) : Infinity;
      // Somewhere the road stops coming nearer and starts going away again,
      // other than where we are standing.
      if (at < limit * limit && at <= before && at < after && Math.abs(q - here) > 3) {
        const curve = before - 2 * at + after;
        const slip = Number.isFinite(curve) && curve > 0 ? clamp((before - after) / (2 * curve), -1, 1) : 0;
        const i = q * every;
        const side = (track.xs[i] - p.x) * track.dz[i] - (track.zs[i] - p.z) * track.dx[i];
        const say = clamp(1 - (Math.sqrt(at) / out - 1) / (SAY - 1), 0, 1);
        found.push({ at: (q + slip) * spacing, across: Math.sign(side || 1) * Math.sqrt(at), share: say * say });
      }
      before = at;
      at = after;
    }
    return found.length ? found : none;
  };
}

// ------------------------------------------------------------ displacement

/** How far in or out each part of the rock photograph stands, -0.5..0.5. */
export interface Relief {
  size: number;
  /** Row by row from the top of the picture, as an image is. */
  depth: Float32Array;
}

/** Read the relief at a texture coordinate, smoothly and with wrapping. */
function reliefAt({ size, depth }: Relief, u: number, v: number): number {
  const x = (u - Math.floor(u)) * size - 0.5;
  // Texture coordinates count up from the bottom, pictures down from the top.
  const y = (Math.ceil(v) - v) * size - 0.5;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const ease = (t: number): number => t * t * (3 - 2 * t);
  const fx = ease(x - ix);
  const fy = ease(y - iy);
  const px = (dx: number, dy: number): number =>
    depth[((iy + dy + size) % size) * size + ((ix + dx + size) % size)]!;
  const top = px(0, 0) + (px(1, 0) - px(0, 0)) * fx;
  const low = px(0, 1) + (px(1, 1) - px(0, 1)) * fx;
  return top + (low - top) * fy;
}

/** How much cliff one rock texture covers, in metres. It is a photo of 20 m. */
export const ROCK_TILE = 20;
/** Metres from the photograph's deepest crack to its proudest bulge. */
const RELIEF_DEPTH = 2.4;
/**
 * Broad buttresses and gullies on top of that. The photograph repeats every
 * twenty metres, and so would a cliff shaped by nothing else.
 */
const BUTTRESS = 1.5;

// -------------------------------------------------------------------- mesh

export const ROW = 3;
const SECTION_ROWS = 40;
/** Rows over which a cliff's extra detail fades in from a plain section. */
const FADE_ROWS = 8;

/** Bands across the land, in metres from the centreline. 0 is the road's edge. */
const PLAIN = [0, 26, 31, 36, 43, 50, 60, 70, 85, 100, 120, 145, 170, 200, 230, 260];
/** The same again with the climb cut finely enough to show relief. */
const STEEP = [...PLAIN, 28.5, 33.5, 38.5, 41, 45.5, 48, 52.5, 55, 57.5, 62.5, 65, 67.5, 73, 76, 80,
  90, 95, 110].sort((a, b) => a - b);
/** Rise over run, across the slope, past which a section is worth cutting finely. */
const STEEP_FROM = 0.55;

export interface GroundSection {
  geometry: THREE.BufferGeometry;
  /** -1 left of the road, 1 right of it. */
  side: -1 | 1;
  rows: number;
  cols: number;
  fromS: number;
  step: number;
  /** Distance from the centreline of column `c`, counted outward, at `s`. */
  laterals(s: number, c: number): number;
}

export interface Ground {
  chunks: GroundSection[];
  lakes: Lake[];
  seas: Sea[];
  paddies: Paddy[];
  /** The roads leading away from the race, and how high they run. */
  sides: SideRoad[];
  /** Level of the water at this place beside the road, or -Infinity if there is none. */
  waterAt(s: number, lateral: number): number;
  heightAt: ElevateFn;
  /** Straight up out of the ground, for things that lie on a slope. */
  normalAt(s: number, lateral: number): THREE.Vector3;
}

/** A stretch of one side, all cut the same way. */
interface Run {
  first: number;
  last: number;
  bands: readonly number[];
  heights: Float32Array;
  /** Where each band falls on each row, in metres from the centreline. */
  out: Float32Array;
  /** Distance over the ground from the road, for laying rock on. */
  up: Float32Array;
}

export function buildGround(
  track: Track,
  biomes: readonly BiomeSegment[],
  relief: Relief | null,
): Ground {
  const shape = makeTerrainElevation(biomes, track.seed);
  /**
   * 0 at the barrier and 1 a few steps back from it. Land banked up round water
   * comes down by this to meet the gravel, or its edge stands over the road with
   * nothing underneath.
   */
  const offRoad = (s: number, lateral: number): number =>
    clamp((Math.abs(lateral) - track.limitAt(s, lateral) - 2) / 8, 0, 1);
  /**
   * The land is shaped by how far it is from the road, and a split moves the
   * road's edge out. Measured from the centreline, a widened road was cut into
   * the hillside with a gap left behind it.
   */
  const rivers = valleys(track);
  const paddies = sitePaddies(track, biomes);
  // Asked for a whole row at one `s` before moving on, as the shape of the land is.
  let row = { s: NaN, over: 0 };
  /** Height of the fields here over the road, which most of them are under. */
  const levelled = (s: number): number => {
    if (row.s === s) return row.over;
    const paddy = paddies.find((p) => s > p.from - BIOME.ramp && s < p.to + BIOME.ramp);
    row = { s, over: paddy ? (paddyLevel(paddy, s) - track.sampleAt(s).y) * blendAt(biomes, s, 'paddy') : 0 };
    return row.over;
  };
  const seas = siteSeas(track, biomes);
  const shore = makeNoise(track.seed ^ 0x5b0e);
  /** The same land with its paddies levelled, and a shore for the sea to end at. */
  const settled: ElevateFn = (s, lateral) => {
    const h = shape(s, Math.sign(lateral) * Math.max(0, Math.abs(lateral) - track.spreadAt(s)));
    const side = lateral < 0 ? -1 : 1;
    const out = Math.abs(lateral);
    let land = h + levelled(s);
    for (const sea of seas) {
      if (sea.side !== side) continue;
      const past = Math.max(sea.from - s, s - sea.to) + HEADLAND.back
        + shore.at(out / 34, sea.level) * HEADLAND.wander;
      if (past < -30 || past > 200) continue;
      const over = Math.min(HEADLAND.top, past * HEADLAND.beach)
        - Math.max(0, past - HEADLAND.flat) * HEADLAND.fall;
      land = Math.max(land, sea.level + over - track.sampleAt(s).y);
    }
    // The road goes on down past it, and the verge with the road.
    return h + (land - h) * offRoad(s, lateral);
  };
  const beside: ElevateFn = (s, lateral) => rivers.cut(s, lateral, settled(s, lateral));
  const joins = roadsNear(track);
  /**
   * And where two parts of the road both have a claim on the ground, somewhere
   * between what each would make of it. Halfway between them the two agree,
   * so the land laid out from one meets the land laid out from the other.
   */
  const dry: ElevateFn = (s, lateral) => {
    const own = beside(s, lateral);
    const near = joins(s, lateral);
    if (!near.length) return own;
    const level = track.sampleAt(s).y;
    let sum = level + own;
    let weight = 1;
    for (const { at, across, share } of near) {
      sum += share * (track.sampleAt(at).y + beside(at, across));
      weight += share;
    }
    return sum / weight - level;
  };

  /**
   * The ground at the centre of each tight corner. Every line square to the road
   * all the way round one comes to that point, each with a height of its own for
   * it, and the land stood there in a comb of thin slats. So near it they are all
   * brought to the one height, the lowest of the lot.
   */
  const hubs = track.features.filter((f) => f.kind === 'turn' && f.biome !== 'city').map((f) => {
    const side = -f.turn;
    const { x, z } = track.toWorld(f.at, side * f.radius);
    let y = Infinity;
    for (let k = -2; k <= 2; k++) {
      const s = f.at + (k * f.radius) / 3;
      y = Math.min(y, track.sampleAt(s).y + dry(s, side * f.radius * 0.97));
    }
    return { x, y, z, side, at: f.at, along: f.radius * 2, reach: f.radius - track.limitAt(f.at, side) - 1 };
  });
  const point = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  const cornered: ElevateFn = (s, lateral) => {
    const h = dry(s, lateral);
    const hub = hubs.find((c) => c.side * lateral > 0 && Math.abs(s - c.at) < c.along);
    if (!hub) return h;
    track.toWorld(s, lateral, point);
    const away = Math.hypot(point.x - hub.x, point.z - hub.z) / hub.reach;
    return h + (hub.y - point.y - h) * (1 - smoothstep((away - 0.15) / 0.85));
  };

  const lakes = siteLakes(track, biomes);
  /** The same land with the lakes dug out of it and their banks smoothed off. */
  const dugOut: ElevateFn = (s, lateral) => {
    const h = cornered(s, lateral);
    const side = lateral < 0 ? -1 : 1;
    const lake = lakes.find((l) => l.side === side && Math.abs(s - l.s) < l.half * 2.5);
    if (!lake) return h;
    const out = Math.abs(lateral);
    const across = (out - (lake.near + lake.far) / 2) / ((lake.far - lake.near) / 2);
    const along = (s - lake.s) / lake.half;
    // 1 at the water's edge, which wanders in and out a little.
    const edge = Math.hypot(across, along) + shore.at(s / 26, out / 26) * 0.06;
    const water = lake.level - track.sampleAt(s).y;
    const near = (1 - clamp((edge - 1.6) / 0.8, 0, 1)) * offRoad(s, lateral);
    const bank = clamp(h, water + 1, water + 1.5 + Math.max(0, edge - 1) * 14);
    const land = h + (bank - h) * near * near * (3 - 2 * near);
    const wet = 1 - clamp((edge - 0.74) / 0.26, 0, 1);
    return land + (water - 2.8 - land) * wet * wet * (3 - 2 * wet);
  };
  /** What the land would be at a point on the map, by the road nearest to it. */
  const natural = (x: number, z: number): number => {
    let best = Infinity;
    let i = 0;
    for (let k = 0; k < track.count; k += 2) {
      const d = (track.xs[k] - x) ** 2 + (track.zs[k] - z) ** 2;
      if (d < best) {
        best = d;
        i = k;
      }
    }
    const side = (track.xs[i] - x) * track.dz[i] - (track.zs[i] - z) * track.dx[i];
    return track.ys[i] + dugOut(i * track.step, Math.sign(side || 1) * Math.sqrt(best));
  };
  const works = groundworks(track, natural);
  const built = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  /** And last of all, flattened wherever something has been built. */
  const elevate: ElevateFn = track.plots.length === 0 ? dugOut : (s, lateral) => {
    const h = dugOut(s, lateral);
    if (track.clearance(s, lateral) > 45) return h;
    track.toWorld(s, lateral, built);
    return works.settle(built.x, built.z, built.y + h) - built.y;
  };
  const buttress = makeNoise(track.seed ^ 0xb077);
  const total = Math.ceil((track.length + START_RUNUP) / ROW);
  const sAt = (row: number): number => Math.min(track.length, row * ROW - START_RUNUP);

  /**
   * Where a band falls at this point: pushed out by a fork, and held in to
   * this bit of road's own ground.
   *
   * Lines square to a curving road all cross at the centre of the curve. Land
   * laid out along them past that point comes back the other way, inside out;
   * and past the halfway point to another part of the road it lands on that.
   * So the last band stops there and the rest close up behind it.
   */
  const LAST = PLAIN[PLAIN.length - 1];
  const reach = (band: number, s: number, side: number): number => {
    const edge = track.limitAt(s, side);
    const first = edge + 0.4;
    const out = band === 0 ? first : Math.max(band, edge + 2);
    const inward = -side * track.curvatureAt(s);
    // A little over the join, or it would show as a crack - but not over the
    // centre of a bend, where a little over is inside out again.
    const end = Math.max(first + 1, Math.min(
      LAST, track.ownGround(s, side) + 0.4, inward > 0 ? 0.985 / inward : LAST,
    ));
    const share = (end - first) / (LAST - first);
    const t = (out - first) / (LAST - first);
    return first + ((end - first) * t) / (share + t * (1 - share));
  };

  /** Height at a distance out, read off one row of a run. */
  const along = (run: Run, row: number, out: number): number => {
    const { bands, heights } = run;
    const start = (row - run.first) * bands.length;
    let c = 1;
    while (c < bands.length - 1 && run.out[start + c] < out) c++;
    const a = run.out[start + c - 1];
    const b = run.out[start + c];
    const t = clamp((out - a) / (b - a), 0, 1);
    return heights[start + c - 1] + (heights[start + c] - heights[start + c - 1]) * t;
  };

  /** Lift rock off the slope it lies on by as much as the photograph stands out. */
  const displace = (run: Run, side: number, photo: Relief, fade: (row: number) => number): void => {
    const cols = run.bands.length;
    const rows = run.last - run.first + 1;
    const flat = run.heights.slice();
    for (let r = 0; r < rows; r++) {
      const s = sAt(run.first + r);
      const last = run.out[r * cols + cols - 1];
      const back = Math.max(0, r - 1);
      const on = Math.min(rows - 1, r + 1);
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        const across = (flat[i + 1] - flat[i - 1])
          / (run.out[i + 1] - run.out[i - 1]);
        const down = (flat[on * cols + c] - flat[back * cols + c]) / ((on - back) * ROW);
        const facing = 1 / Math.sqrt(1 + across * across + down * down);
        const bare = clamp((0.86 - facing) / 0.12, 0, 1);
        if (bare === 0) continue;
        const v = run.up[i];
        const stands = reliefAt(photo, s / ROCK_TILE, v / ROCK_TILE) * RELIEF_DEPTH
          + buttress.at(s / 27, v / 13 + side * 50) * BUTTRESS;
        // Less of it where a bend has squeezed the rows together, or one jumps past
        // the next; and none at the far edge, which some other bit of road's land
        // has to meet without knowing how this one stands out.
        const room = Math.min(1, track.stretch(s, side * run.out[i])) * Math.min(1, (last - run.out[i]) / 6);
        // Out of the slope, expressed as height: the steeper, the more of it.
        run.heights[i] += (stands * bare * room * fade(run.first + r)) / Math.max(0.5, facing);
      }
    }
  };

  const survey = (side: -1 | 1): Run[] => {
    const plain: Run = {
      first: 0, last: total, bands: PLAIN,
      heights: new Float32Array((total + 1) * PLAIN.length),
      out: new Float32Array((total + 1) * PLAIN.length),
      up: new Float32Array(0),
    };
    const steep = new Array<boolean>(Math.ceil(total / SECTION_ROWS)).fill(false);
    for (let row = 0; row <= total; row++) {
      const s = sAt(row);
      const start = row * PLAIN.length;
      for (let c = 0; c < PLAIN.length; c++) {
        const out = reach(PLAIN[c], s, side);
        plain.out[start + c] = out;
        plain.heights[start + c] = elevate(s, side * out);
        if (c === 0) continue;
        const slope = (plain.heights[start + c] - plain.heights[start + c - 1])
          / (out - plain.out[start + c - 1]);
        if (Math.abs(slope) > STEEP_FROM) {
          steep[Math.min(steep.length - 1, Math.floor(row / SECTION_ROWS))] = true;
        }
      }
    }

    const runs: Run[] = [];
    for (let i = 0; i < steep.length;) {
      let j = i + 1;
      while (j < steep.length && steep[j] === steep[i]) j++;
      const first = i * SECTION_ROWS;
      const last = Math.min(total, j * SECTION_ROWS);
      const bands = steep[i] ? STEEP : PLAIN;
      const size = (last - first + 1) * bands.length;
      const run: Run = {
        first, last, bands,
        heights: new Float32Array(size), out: new Float32Array(size), up: new Float32Array(size),
      };

      // Where this meets a plain stretch it has to lie along the plain one's
      // edge, so its own detail comes in over the first few rows.
      const fade = (row: number): number => Math.min(
        first === 0 ? 1 : (row - first) / FADE_ROWS,
        last === total ? 1 : (last - row) / FADE_ROWS,
        1,
      );
      for (let row = first; row <= last; row++) {
        const s = sAt(row);
        const start = (row - first) * bands.length;
        for (let c = 0; c < bands.length; c++) {
          const out = reach(bands[c], s, side);
          run.out[start + c] = out;
          const coarse = along(plain, row, out);
          run.heights[start + c] = steep[i]
            ? coarse + (elevate(s, side * out) - coarse) * fade(row)
            : coarse;
          if (c > 0) {
            run.up[start + c] = run.up[start + c - 1] + Math.hypot(
              out - run.out[start + c - 1], run.heights[start + c] - run.heights[start + c - 1],
            );
          }
        }
      }
      if (steep[i] && relief) displace(run, side, relief, fade);
      runs.push(run);
      i = j;
    }
    return runs;
  };

  const land = { left: survey(-1), right: survey(1) };

  const heightAt: ElevateFn = (s, lateral) => {
    const out = Math.abs(lateral);
    const side = lateral < 0 ? -1 : 1;
    // Inside the first band is road and island.
    if (out < reach(0, s, side)) return elevate(s, lateral);
    const at = clamp((s + START_RUNUP) / ROW, 0, total);
    const row = Math.min(total - 1, Math.floor(at));
    const runs = lateral < 0 ? land.left : land.right;
    const run = runs.find((r) => row < r.last)!;
    const a = along(run, row, out);
    return a + (along(run, row + 1, out) - a) * (at - row);
  };

  const p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  const place = (s: number, lateral: number, height: number): THREE.Vector3 => {
    track.toWorld(s, lateral, p);
    return new THREE.Vector3(p.x, p.y + height, p.z);
  };

  const section = (run: Run, side: -1 | 1, first: number, last: number): GroundSection => {
    const cols = run.bands.length;
    const rows = last - first + 1;
    // One extra row at each end, so the light at a join is worked out from the
    // ground on both sides of it.
    const grid: THREE.Vector3[][] = [];
    for (let row = first - 1; row <= last + 1; row++) {
      const inside = row >= run.first && row <= run.last;
      const s = row > total ? track.length + ROW : row * ROW - START_RUNUP;
      grid.push(run.bands.map((band, c) => {
        const out = reach(band, s, side);
        const height = inside
          ? run.heights[(row - run.first) * cols + c]
          : heightAt(s, side * out);
        return place(inside ? sAt(row) : s, side * out, height);
      }));
    }

    const position = new Float32Array(rows * cols * 3);
    const normal = new Float32Array(rows * cols * 3);
    const uv = new Float32Array(rows * cols * 2);
    const rockUv = new Float32Array(rows * cols * 2);
    const index: number[] = [];
    const down = new THREE.Vector3();
    const across = new THREE.Vector3();
    for (let r = 0; r < rows; r++) {
      const s = sAt(first + r);
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        grid[r + 1][c].toArray(position, i * 3);
        down.subVectors(grid[r + 2][c], grid[r][c]);
        across.subVectors(grid[r + 1][Math.min(cols - 1, c + 1)], grid[r + 1][Math.max(0, c - 1)]);
        across.multiplyScalar(side).cross(down).normalize().toArray(normal, i * 3);
        // By the map rather than by the road, so it neither pinches on the
        // inside of a corner nor jumps where two strips meet.
        uv[i * 2] = position[i * 3] / 40;
        uv[i * 2 + 1] = position[i * 3 + 2] / 40;
        rockUv[i * 2] = s / ROCK_TILE;
        rockUv[i * 2 + 1] = run.up[(first + r - run.first) * cols + c] / ROCK_TILE;
        if (r === rows - 1 || c === cols - 1) continue;
        // Facing up on both sides of the road, though the columns run outward
        // on each and so in opposite directions.
        const [a, b] = side > 0 ? [i, i + 1] : [i + 1, i];
        index.push(a, b, a + cols, b, b + cols, a + cols);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('rockUv', new THREE.BufferAttribute(rockUv, 2));
    geometry.setIndex(index);
    geometry.computeBoundingSphere();
    return {
      geometry, side, rows, cols, fromS: sAt(first), step: ROW,
      laterals: (s, c) => reach(run.bands[c], s, side),
    };
  };

  const chunks: GroundSection[] = [];
  for (const side of [-1, 1] as const) {
    for (const run of side < 0 ? land.left : land.right) {
      for (let row = run.first; row < run.last; row += SECTION_ROWS) {
        chunks.push(section(run, side, row, Math.min(run.last, row + SECTION_ROWS)));
      }
    }
  }

  return {
    chunks,
    lakes,
    seas,
    paddies,
    sides: works.sides,
    waterAt(s, lateral) {
      const side = lateral < 0 ? -1 : 1;
      const bridge = rivers.at(s);
      if (bridge) return bridge.water;
      const lake = lakes.find((l) => l.side === side && Math.abs(s - l.s) < l.half * 1.12);
      if (lake) return lake.level;
      const sea = seas.find((b) => b.side === side && s > b.from && s < b.to);
      if (sea) return sea.level;
      const paddy = paddies.find((p) => s >= p.from && s <= p.to);
      const out = (Math.abs(lateral) - track.medianAt(s) - PADDY.near) / PADDY.wide;
      const tier = Math.floor(out);
      // On a bund between two fields is as dry as beside the road.
      const inset = PADDY.bund / PADDY.wide;
      if (!paddy || tier < 0 || tier >= PADDY.tiers || out - tier < inset || out - tier > 1 - inset) return -Infinity;
      return paddyLevel(paddy, s) - tier * PADDY.drop - PADDY.water;
    },
    heightAt,
    normalAt(s, lateral) {
      const at = (ds: number, dl: number): THREE.Vector3 =>
        place(s + ds, lateral + dl, heightAt(s + ds, lateral + dl));
      const along = at(1, 0).sub(at(-1, 0));
      return at(0, 1).sub(at(0, -1)).cross(along).normalize();
    },
  };
}
