// What a builder has to hand: walls, solid stuff, signs, things out of the box,
// people to put in it and lamps to light it by. The recipes in buildings.ts and
// houses.ts only ever talk to this.

import * as THREE from 'three';
import type { Rng } from '../../sim/types';
import type { PlantSpot } from '../plants';
import type { TownCar } from './cars';
import type { Person, Pose } from './crowd';
import type { Company } from './districts';
import { Walls, type WallStyle } from './facade';
import type { Field } from './field';
import type { Glow } from './glow';
import { Shape, type Paint } from './shape';
import { Signs, type Cell } from './signs';
import { rgb } from './skins';

/** What the whole of a race's towns share. */
export interface Yard {
  field: Field;
  people: Person[];
  cars: TownCar[];
  glows: Glow[];
  lamps: THREE.Vector3[];
  murmur: THREE.Vector3[];
  /** Where steam or smoke comes up, and how thickly. */
  smoke: { at: THREE.Vector3; kind: 'steam' | 'smoke' }[];
  /** Trees and shrubs, for whoever plants the rest of the country to plant too. */
  plants: PlantSpot[];
  /** Toward the sun, and how high the houses round here generally are. */
  toSun: THREE.Vector3;
  tall: number;
  /** Where each sort of sign went up, so that none is in sight of itself. */
  shown?: Map<string, { n: number; x: number; z: number }[]>;
  /** Whether a thing may stand here: see `Plots.free`. */
  free(x: number, z: number): boolean;
}

/** Set into the road or hung over it, out of anybody's way. */
const HARMLESS = new Set(['manhole', 'bulbs']);

export interface Dress {
  front: WallStyle;
  /** Round the sides. Blank wall if left out. */
  side?: WallStyle;
  back?: WallStyle;
}

/**
 * Everything solid on about one block, in three meshes: its walls, its signs and
 * all the rest. Many builders put into the same one.
 */
export class Bucket {
  readonly walls = new Walls();
  readonly solid = new Shape();
  readonly signs = new Signs();
}

export class Builder {
  readonly walls: Walls;
  readonly solid: Shape;
  readonly signs: Signs;

  x = 0;
  y = 0;
  z = 0;
  yaw = 0;
  /**
   * Off while building on an island, or beside a street that is not the race's:
   * those are on ground that would otherwise be refused, and look after themselves.
   */
  guarded = true;
  /** Which end of a building the race comes at first: 1 for its +x, -1 for the other. */
  oncoming: -1 | 0 | 1 = 0;
  private cos = 1;
  private sin = 0;

  constructor(readonly yard: Yard, readonly rng: Rng, readonly company: Company, bucket: Bucket) {
    this.walls = bucket.walls;
    this.solid = bucket.solid;
    this.signs = bucket.signs;
  }

  /**
   * Everything after this is measured from here: x to the right as you stand
   * looking at the front, y up, z out toward you.
   */
  at(x: number, y: number, z: number, yaw: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
    this.cos = Math.cos(yaw);
    this.sin = Math.sin(yaw);
    this.solid.at(x, y, z, yaw);
    return this;
  }

  point(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(this.x + x * this.cos + z * this.sin, this.y + y, this.z - x * this.sin + z * this.cos);
  }

  paint(p: Paint): Shape {
    // Others build into the same mesh, and leave it measuring from where they were.
    return this.solid.at(this.x, this.y, this.z, this.yaw).paint(p);
  }

  /** A flat wall, its corners given across and up from the point at its foot. */
  wall(
    x: number, y: number, z: number, turn: number, corners: readonly (readonly [number, number])[], style: WallStyle,
    opts: { from?: number; to?: number; start?: number; seed?: number } = {},
  ): void {
    this.walls.add(corners, {
      x: this.x + x * this.cos + z * this.sin, y: this.y + y, z: this.z - x * this.sin + z * this.cos, yaw: this.yaw + turn,
    }, style, { seed: this.rng(), ...opts });
  }

  /**
   * Four walls. The windows are spread to fit each one exactly, so no building
   * ends halfway through a window.
   */
  volume(
    x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, dress: Dress,
    { from = 0, to = Infinity, seed = this.rng() }: { from?: number; to?: number; seed?: number } = {},
  ): void {
    const h = y1 - y0;
    const face = (x: number, z: number, turn: number, w: number, style: WallStyle | undefined): void => {
      const own = style ?? { ...dress.front, windows: 'none' as const };
      const count = Math.max(1, Math.round(w / own.bay));
      this.wall(x, y0, z, turn, [[0, 0], [w, 0], [w, h], [0, h]], { ...own, bay: w / count }, { from, to, seed });
    };
    face(x0, z1, 0, x1 - x0, dress.front);
    face(x1, z1, Math.PI / 2, z1 - z0, dress.side);
    face(x1, z0, Math.PI, x1 - x0, dress.back ?? dress.side);
    face(x0, z0, -Math.PI / 2, z1 - z0, dress.side);
  }

  thing(
    name: string, x: number, y: number, z: number, turn = 0,
    scale: number | readonly [number, number, number] = 1, tint?: readonly [number, number, number],
  ): void {
    const wx = this.x + x * this.cos + z * this.sin;
    const wz = this.z - x * this.sin + z * this.cos;
    if (this.guarded && !HARMLESS.has(name) && !this.yard.free(wx, wz)) return;
    this.yard.field.add(name, wx, this.y + y, wz, this.yaw + turn, scale, tint);
  }

  /** One of these with none the same within `apart` metres, or failing that the furthest from one. */
  fresh(sort: string, list: readonly number[], apart: number): number {
    const shown = (this.yard.shown ??= new Map<string, { n: number; x: number; z: number }[]>());
    const up = shown.get(sort) ?? [];
    shown.set(sort, up);
    const gap = (n: number): number => up.reduce((least, o) => (o.n === n ? Math.min(least, Math.hypot(o.x - this.x, o.z - this.z)) : least), Infinity);
    const gaps = list.map(gap);
    const good = list.filter((_, i) => gaps[i]! > apart);
    const n = good.length ? this.rng.pick(good) : list[gaps.indexOf(Math.max(...gaps))]!;
    up.push({ n, x: this.x, z: this.z });
    return n;
  }

  sign(cell: Cell, x: number, y: number, z: number, w: number, h: number, turn = 0, glow = 0, screen = 0): void {
    const p = this.point(x, y, z);
    this.signs.add(cell, p.x, p.y, p.z, w, h, this.yaw + turn, glow, screen);
  }

  /** Cloth, `cols` by `rows`, to be read from both sides: see `Signs.cloth`. */
  cloth(cell: Cell, x: number, y: number, z: number, w: number, h: number, turn: number, cols: number, rows: number, loose: (across: number, down: number) => number): void {
    const p = this.point(x, y, z);
    this.signs.cloth(cell, p.x, p.y, p.z, w, h, this.yaw + turn, cols, rows, loose);
  }

  /** `turn` 0 faces out of the building, toward the street. */
  person(pose: Pose, x: number, y: number, z: number, turn = 0, who?: number): void {
    const { rng, company } = this;
    const p = this.point(x, y, z);
    if (this.guarded && !this.yard.free(p.x, p.z)) return;
    this.yard.people.push({
      who: who ?? rng.pick(company.everyone), pose, x: p.x, y: p.y, z: p.z, yaw: this.yaw + turn,
      tall: rng.range(0.94, 1.06), phase: rng.range(0, 60), shade: rng(),
    });
  }

  /** Light falling on what is round here. `colour` is as bright as it is named. */
  glow(x: number, y: number, z: number, colour: number, strength: number): void {
    const [r, g, b] = rgb(colour);
    this.yard.glows.push({ at: this.point(x, y, z), tint: new THREE.Vector3(r, g, b).multiplyScalar(strength), down: false });
  }

  plant(species: PlantSpot['species'], x: number, y: number, z: number, height: number): void {
    const { rng } = this;
    const at = this.point(x, y, z);
    if (this.guarded && !this.yard.free(at.x, at.z)) return;
    this.yard.plants.push({
      at, height, rot: rng() * Math.PI * 2, species, pick: rng(), tint: rng.range(0.85, 1.1) * this.shaded(z),
    });
  }

  /**
   * How much light gets to something growing here. Trees are lit without being
   * shadowed (a card would shade itself), so one behind a building would shine
   * as if it stood in a field.
   */
  private shaded(z: number): number {
    const { toSun, tall } = this.yard;
    const behind = -(toSun.x * this.sin + toSun.z * this.cos);
    if (behind < 0.12 || !tall) return 1;
    // How high the shade of the house behind comes, where this is planted.
    const climbs = (toSun.y / behind) * Math.max(2, z + 6);
    return climbs < tall ? 0.42 : 0.42 + Math.min(0.58, (climbs - tall) / tall);
  }

  smoke(x: number, y: number, z: number, kind: 'steam' | 'smoke' = 'smoke'): void {
    this.yard.smoke.push({ at: this.point(x, y, z), kind });
  }
}
