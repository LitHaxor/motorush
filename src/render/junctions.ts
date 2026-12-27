// Cross streets: a road that comes in from one side or both, its corners, and
// whatever tells you who gives way.
//
// The race goes straight through, so all of our own road is already there. This
// is the mouth of each street, the verge taken round the corner into it, and the
// paint. In town there are signals, which are green: the streets are closed off
// for the race and there is nobody coming.

import * as THREE from 'three';
import { smoothstep } from '../sim/centreline';
import { CITY } from '../sim/config';
import { JUNCTION } from '../sim/features';
import { ROUNDABOUT } from '../sim/roundabout';
import type { Junction, Track } from '../sim/track';
import {
  ASPHALT_TILE, barrier, fence, GRAVEL_TILE, PAINT, PAVING_TILE, RAIL_OUT, RED, RISER, tinted, UNDER,
} from './closures';
import type { Ground } from './ground';
import { inTown, mouthHalf, sideHalf, VERGE } from './groundworks';
import { CONCRETE_TILE, type Masonry } from './masonry';
import { between, drawn, kerbSection, moved, painted, type Spot, type Works } from './paving';
import type { RoadMaterials } from './roadmesh';
import type { SignYard } from './roadsigns';
import { giveWayFace, stopFace } from './signfaces';

export interface JunctionMaterials {
  plastic: THREE.Material;
  housing: THREE.Material;
  go: THREE.Material;
  stop: THREE.Material;
  dark: THREE.Material;
}

export function junctionMaterials(disposables: { dispose(): void }[]): Omit<JunctionMaterials, 'plastic'> {
  const lens = (colour: number, strength: number) => new THREE.MeshStandardMaterial({
    color: strength ? colour : 0x15171a, emissive: colour, emissiveIntensity: strength, roughness: 0.35,
  });
  const made = {
    housing: new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.55, metalness: 0.2 }),
    go: lens(0x14e06a, 2.4),
    stop: lens(0xff2314, 2.2),
    dark: lens(0x331a08, 0),
  };
  disposables.push(...Object.values(made));
  return made;
}

export interface JunctionKit {
  track: Track;
  ground: Ground;
  road: RoadMaterials;
  masonry: Masonry;
  works: Works;
  yard: SignYard;
  extra: JunctionMaterials;
}

type Arm = Junction['arms'][number];

export function buildJunction(kit: JunctionKit, site: Junction): void {
  const { track, ground, road, masonry, works, yard, extra } = kit;
  const town = inTown(site);
  const { at } = site.feature;
  const wide = mouthHalf(site);
  const verge = town ? VERGE.pavement : VERGE.gravel;
  const kerbLine = track.halfWidth;

  for (const arm of site.arms) {
    const side = ground.sides.find((s) => s.arm === arm)!;
    const heightOn = (u: number): number => side.heightAt(u) - 1.1 * smoothstep((u - arm.length + 26) / 26);
    /** `u` out along the street, `v` to the right of somebody coming in by it. */
    const place = (u: number, v: number, up = 0): Spot => ({
      x: site.x + arm.x * u + arm.z * v, y: heightOn(u) + up, z: site.z + arm.z * u - arm.x * v,
    });

    // --- tarmac, from under the edge of ours ---------------------------------
    const outs: number[] = [kerbLine - 0.4];
    for (let u = kerbLine; u < site.reach; u += 0.5) outs.push(u);
    for (let u = site.reach; u < arm.length; u += 6) outs.push(u);
    outs.push(arm.length);
    const edge = (hand: number, up: number): Spot[] => outs.map((u) => place(u, sideHalf(site, u) * hand, up));
    works.add(road.asphalt, between(edge(-1, UNDER), edge(1, UNDER), ASPHALT_TILE));

    // --- the corners ---------------------------------------------------------
    for (const hand of [-1, 1]) {
      // Our kerb, round the corner, and away down the street.
      const line = [place(kerbLine, wide * hand), ...outs.slice(1).map((u) => place(u, sideHalf(site, u) * hand))];
      const turn = kerbLine + verge;
      const taper = [0, ...outs.slice(1)].map((u) => verge * (1 - (town ? 0.5 : 0.68) * smoothstep((u - turn - 8) / 40)));
      // Kerbs have their road on the left, so one side is walked the other way.
      const walk = <T>(list: T[]): T[] => (hand < 0 ? list : [...list].reverse());
      const kerb = walk(line);
      const bend = outs.slice(1).filter((u) => u < turn);
      const corner = [line[0]!, ...bend.map((u) => place(u, sideHalf(site, u) * hand)), place(turn, sideHalf(site, turn) * hand)];
      const heel = corner.map(() => place(turn, wide * hand));
      const rest = [turn, ...outs.filter((u) => u > turn)];
      const inside = rest.map((u) => place(u, sideHalf(site, u) * hand));
      const outside = rest.map((u) => place(
        u, (sideHalf(site, u) + verge * (1 - (town ? 0.5 : 0.68) * smoothstep((u - turn - 8) / 40))) * hand,
      ));
      if (town) {
        const up = (list: Spot[]): Spot[] => list.map((p) => ({ ...p, y: p.y + 0.158 }));
        works.add(masonry.concrete, drawn(kerb, kerbSection(0.16), CONCRETE_TILE));
        works.add(masonry.paving, between(up(corner), up(heel), PAVING_TILE));
        works.add(masonry.paving, between(up(inside), up(outside), PAVING_TILE));
        works.add(masonry.concrete, drawn(moved(kerb, walk(taper)), RISER, CONCRETE_TILE));
        // Its near end, which in a village stands up out of the gravel.
        works.add(masonry.concrete, drawn(walk([line[0]!, heel[0]!]), RISER, CONCRETE_TILE));
      } else {
        const down = (list: Spot[]): Spot[] => list.map((p) => ({ ...p, y: p.y - 0.026 }));
        works.add(road.gravel, between(down(corner), down(heel), GRAVEL_TILE));
        works.add(road.gravel, between(down(inside), down(outside), GRAVEL_TILE));
      }
      const post = ROUNDABOUT.arm + RAIL_OUT;
      fence(works, road.rail, masonry.steel, [
        place(kerbLine + RAIL_OUT, wide * hand), place(kerbLine + RAIL_OUT, post * hand),
        place(kerbLine + RAIL_OUT + 4, post * hand), place(kerbLine + RAIL_OUT + 9, post * hand),
      ]);
    }

    // --- closed for the race -------------------------------------------------
    const across = (ROUNDABOUT.arm + RAIL_OUT) * 2;
    const count = Math.round(across / 2.12);
    const facing = Math.atan2(arm.x, arm.z);
    for (let i = 0; i < count; i++) {
      const p = place(kerbLine + RAIL_OUT + 0.65, -across / 2 + ((i + 0.5) * across) / count);
      const body = barrier();
      body.rotateY(facing);
      body.translate(p.x, p.y, p.z);
      works.add(extra.plastic, i % 2 ? body : tinted(body, RED), true);
    }

    // --- paint, and who gives way ----------------------------------------------
    const lines = outs.filter((u) => u >= site.reach && u < arm.length - 24);
    const stop = kerbLine + RAIL_OUT + (town ? 6.4 : 1.7);
    const along = (v: number): Spot[] => [stop, ...lines.filter((u) => u > stop)].map((u) => place(u, v, PAINT));
    for (const v of [-0.17, 0.17]) works.add(masonry.yellow, painted(along(v), 0.12));
    for (const v of [-1, 1]) works.add(masonry.paint, painted(along(v * (ROUNDABOUT.arm - 0.3)), 0.14));
    works.add(masonry.paint, painted([place(stop, 0.35, PAINT), place(stop, ROUNDABOUT.arm - 0.4, PAINT)], 0.45));
    const board = place(stop + 0.4, ROUNDABOUT.arm + 1.2);
    if (town) {
      zebra(works, masonry, (u, v) => place(kerbLine + RAIL_OUT + 2.2 + u, v, PAINT), ROUNDABOUT.arm - 0.5);
      signal(kit, board, facing, 'stop');
    } else {
      const crossroads = site.arms.length > 1;
      yard.world(
        crossroads ? 'stop' : 'give-way', crossroads ? stopFace : giveWayFace,
        { ...board, y: board.y + 2.35, facing }, 0.95, 0.92, crossroads ? 'eight' : 'triangle',
      );
      yard.worldPole(board, 2.7);
    }
  }

  if (!town) return;
  // --- on our own road, in town --------------------------------------------------
  const ours = (s: number, lateral: number, up = PAINT): Spot => {
    const p = track.toWorld(s, lateral);
    return { x: p.x, y: p.y + up, z: p.z };
  };
  for (const way of [1, -1]) {
    // Stopping short of the crossing, on whichever side that is coming from.
    const s = at - way * (JUNCTION.crossing + CITY.crossingLength + 1.4);
    works.add(masonry.paint, painted([ours(s, way * 0.5), ours(s, way * (kerbLine - 0.6))], 0.5));
    // Over the far corner, where it is what you are looking at.
    const far = at + way * (JUNCTION.crossing + 1.2);
    gantry(kit, ours(far, way * (kerbLine + 5.4), 0), ours(far, way * 2.6, 0), track.headingAt(at) + (way < 0 ? Math.PI : 0));
  }
  // Keep clear.
  const box = ROUNDABOUT.arm;
  const edgeLine = [[-box, 0.5 - kerbLine], [box, 0.5 - kerbLine], [box, kerbLine - 0.5], [-box, kerbLine - 0.5]] as const;
  works.add(masonry.yellow, painted(edgeLine.map(([ds, l]) => ours(at + ds, l)), 0.14, true));
  for (const slant of [-1, 1]) {
    for (let k = -14; k <= 14; k += 2.5) {
      // Where a line on the slant enters and leaves the box.
      const ends: Spot[] = [];
      const reach = kerbLine - 0.5;
      for (const [ds, l] of [[-box, k - box * slant], [box, k + box * slant]] as const) {
        const lateral = Math.max(-reach, Math.min(reach, l));
        ends.push(ours(at + ds + (lateral - l) / slant, lateral));
      }
      const [a, b] = ends as [Spot, Spot];
      const s0 = Math.abs(k + box * slant) - reach;
      if (Math.hypot(a.x - b.x, a.z - b.z) > 0.6 && s0 < box * 2) works.add(masonry.yellow, painted([a, b], 0.1));
    }
  }
}

/** Bars across a road, `half` metres either side of its middle. */
function zebra(works: Works, masonry: Masonry, at: (u: number, v: number) => Spot, half: number): void {
  for (let v = -half; v < half - 0.3; v += 1.05) {
    works.add(masonry.paint, between([at(0, v), at(3, v)], [at(0, v + 0.52), at(3, v + 0.52)], 1));
  }
}

/** Three lamps in a black box, one of them lit. Faces +z, hung from its middle. */
function lamps({ works, extra }: JunctionKit, at: Spot, facing: number, lit: 'go' | 'stop'): void {
  const put = (material: THREE.Material, geo: THREE.BufferGeometry, cast = false): void => {
    geo.rotateY(facing);
    geo.translate(at.x, at.y, at.z);
    works.add(material, geo, cast);
  };
  put(extra.housing, new THREE.BoxGeometry(0.4, 1.16, 0.24), true);
  // The board behind it, that makes it stand out from the sky.
  const back = new THREE.BoxGeometry(0.72, 1.5, 0.03);
  back.translate(0, 0, -0.14);
  put(extra.housing, back);
  (['stop', 'dark', 'go'] as const).forEach((kind, i) => {
    const lens = new THREE.CircleGeometry(0.13, 20);
    lens.translate(0, 0.36 - i * 0.36, 0.135);
    put(kind === lit ? extra[kind] : extra.dark, lens);
    const hood = new THREE.CylinderGeometry(0.15, 0.15, 0.2, 14, 1, true, -Math.PI / 2, Math.PI);
    hood.rotateX(Math.PI / 2);
    hood.rotateZ(Math.PI);
    hood.translate(0, 0.36 - i * 0.36, 0.21);
    put(extra.housing, hood);
  });
}

function pole({ works, masonry }: JunctionKit, at: Spot, tall: number, thick = 0.075): void {
  const geo = new THREE.CylinderGeometry(thick * 0.8, thick, tall + 0.4, 10);
  geo.translate(at.x, at.y + tall / 2 - 0.2, at.z);
  works.add(masonry.steel, geo, true);
}

/** A signal on a pole at the kerb. */
function signal(kit: JunctionKit, at: Spot, facing: number, lit: 'go' | 'stop'): void {
  pole(kit, at, 3.1);
  lamps(kit, { ...at, y: at.y + 3 }, facing, lit);
}

/** Signals on an arm over the lanes, and one more down the pole. */
function gantry(kit: JunctionKit, foot: Spot, end: Spot, facing: number): void {
  const high = 6.1;
  pole(kit, foot, high + 0.4, 0.13);
  const dx = end.x - foot.x;
  const dz = end.z - foot.z;
  const long = Math.hypot(dx, dz);
  const bar = new THREE.CylinderGeometry(0.055, 0.1, long, 10);
  bar.rotateZ(Math.PI / 2);
  bar.rotateY(Math.atan2(-dz, dx) + Math.PI);
  bar.translate(foot.x + dx / 2, foot.y + high, foot.z + dz / 2);
  kit.works.add(kit.masonry.steel, bar, true);
  for (const share of [0.55, 0.96]) {
    lamps(kit, { x: foot.x + dx * share, y: foot.y + high - 0.5, z: foot.z + dz * share }, facing, 'go');
  }
  lamps(kit, { ...foot, y: foot.y + 2.9 }, facing, 'go');
}
