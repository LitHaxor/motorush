// Bridges: that there is something under them to cross, nothing in the way on top,
// and no way off the side.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { World } from '../../src/sim/world';
import { Track } from '../../src/sim/track';
import { BRIDGE, type BridgeKind, type RoadFeature } from '../../src/sim/features';
import { NEUTRAL_INPUT, stepRacer } from '../../src/sim/physics';
import { createRacer, knockDown } from '../../src/sim/racer';
import { TRACK } from '../../src/sim/config';
import { buildGround } from '../../src/render/ground';
import { bridgeLamps, buildBridge } from '../../src/render/bridges';
import { Works } from '../../src/render/paving';
import type { Masonry } from '../../src/render/masonry';
import type { RoadMaterials } from '../../src/render/roadmesh';
import type { SignYard } from '../../src/render/roadsigns';
import type { BiomeSegment } from '../../src/sim/biomes';

const DT = 1 / 60;
const KINDS = ['beam', 'arch', 'cable'] as const;
const span = (kind: BridgeKind): RoadFeature => {
  const length = BRIDGE[kind].length[1];
  const at = 900;
  return {
    kind: 'bridge', from: at - length / 2 - 65, to: at + length / 2 + 65, at, turn: 0, radius: 0, biome: 'hills', arcs: [],
    span: { kind, length, depth: BRIDGE[kind].depth[1] },
  };
};
const biomes: BiomeSegment[] = [{ from: 300, to: 1500, kind: 'hills', side: 0 }];
const road = (kind: BridgeKind): Track => new Track({ seed: 8, length: 1900, biomes, features: [span(kind)] });
const worlds = Array.from({ length: 70 }, (_, i) => new World({ seed: Math.imul(i + 1, 2654435761) >>> 0 }));
const all = worlds.flatMap((w) => w.track.bridges.map((b) => ({ w, b })));

describe('where they are', () => {
  it('is in most races one way or another, and every kind gets built', () => {
    expect(all.length / worlds.length).toBeGreaterThan(0.6);
    for (const kind of KINDS) expect(all.some(({ b }) => b.kind === kind), kind).toBe(true);
  });

  it('is on straight, level road, with none of it in a split', () => {
    for (const { w, b } of all) {
      for (let s = b.from - 20; s <= b.to + 20; s += 10) {
        expect(Math.abs(w.track.curvatureAt(s))).toBeLessThan(1e-9);
        expect(w.track.sampleAt(s).y).toBeCloseTo(b.y, 3);
        expect(w.track.medianAt(s)).toBe(0);
      }
    }
  });

  it('is where the valley has somewhere to go', () => {
    for (const { w, b } of all) {
      const mid = w.track.sampleAt(b.feature.at);
      for (let s = 0; s < w.track.length; s += 12) {
        if (s > b.from - 130 && s < b.to + 130) continue;
        const p = w.track.sampleAt(s);
        const along = -Math.sin(mid.heading) * (p.x - mid.x) - Math.cos(mid.heading) * (p.z - mid.z);
        const across = Math.cos(mid.heading) * (p.x - mid.x) - Math.sin(mid.heading) * (p.z - mid.z);
        expect(Math.abs(along) < (b.to - b.from) / 2 + 80 && Math.abs(across) < 300, `seed ${w.seed}: road at ${s}`).toBe(false);
      }
    }
  });
});

describe('riding over one', () => {
  const track = road('beam');
  const [b] = track.bridges;

  it('is narrower than the road, down to a parapet you cannot pass', () => {
    const mid = b!.feature.at;
    expect(track.limitAt(mid, 1)).toBeCloseTo(TRACK.halfWidth + BRIDGE.kerb, 6);
    expect(track.limitAt(b!.from - 80, 1)).toBeCloseTo(TRACK.halfWidth + TRACK.shoulder, 6);
    for (let s = b!.from - 80; s < b!.to + 80; s++) {
      expect(Math.abs(track.limitAt(s + 1, 1) - track.limitAt(s, 1))).toBeLessThan(0.09);
      // Paved right up to it, so the last metre is not gravel in mid air.
      if (s >= b!.from && s <= b!.to) expect(track.isOffRoad(track.limitAt(s, 1) - 0.05, s)).toBe(false);
    }
    for (const side of [-1, 1]) {
      const r = createRacer({ id: 1, speed: 60, lateral: side * 6, s: mid - 20 });
      const events = [];
      for (let t = 0; t < 1.5; t += DT) {
        events.push(...stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 1, steer: side }, DT));
        expect(Math.abs(r.lateral)).toBeLessThanOrEqual(TRACK.halfWidth + BRIDGE.kerb + 1e-6);
      }
      expect(events.some((e) => e.type === 'crash')).toBe(true);
    }
  });

  it('takes in somebody on the verge before it, without throwing them off', () => {
    for (const side of [-1, 1]) {
      const r = createRacer({ id: 1, speed: 38, lateral: side * 13.2, s: b!.from - 90 });
      while (r.s < b!.from + 20) {
        stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.5 }, DT);
        expect(r.state, `at ${r.s}`).toBe('ride');
      }
      expect(Math.abs(r.lateral)).toBeLessThan(TRACK.halfWidth + BRIDGE.kerb);
    }
  });

  it('lets a rider steer off either parapet, anywhere along it', () => {
    for (let s = b!.from - 60; s < b!.to + 40; s += 9) {
      for (const side of [-1, 1]) {
        const r = createRacer({ id: 1, speed: 0, lateral: side * (track.limitAt(s, side) + 0.4), s });
        for (let t = 0; t < 3; t += DT) {
          stepRacer(r, track, { ...NEUTRAL_INPUT, throttle: 0.5, steer: Math.max(-1, Math.min(1, -r.lateral * 0.12)) }, DT);
        }
        expect(r.state, `side ${side} at ${s}`).toBe('ride');
        expect(r.s).toBeGreaterThan(s + 10);
        expect(Math.abs(r.lateral)).toBeLessThan(TRACK.halfWidth);
      }
    }
  });

  it('never throws anybody over the side', () => {
    for (const lateral of [-10.5, -6, 6, 10.5]) {
      const r = createRacer({ id: 1, kind: 'player', speed: 60, lateral, s: b!.feature.at });
      knockDown(r, 1);
      for (let t = 0; t < 14 && r.state === 'down'; t += DT) {
        stepRacer(r, track, NEUTRAL_INPUT, DT);
        if (r.s < b!.to) expect(Math.abs(r.lateral + r.riderLateralThrow)).toBeLessThan(TRACK.halfWidth + BRIDGE.kerb);
      }
      expect(r.state).toBe('ride');
    }
  });
});

describe('what it crosses', () => {
  for (const kind of KINDS) {
    it(`falls away under a ${kind} bridge to a river, and is level at both ends`, () => {
      const track = road(kind);
      const ground = buildGround(track, biomes, null);
      const [b] = track.bridges;
      const land = (s: number, lateral: number) => b!.y + ground.heightAt(s, lateral);
      expect(land(b!.feature.at, 0)).toBeLessThan(b!.water - 1.5);
      expect(b!.y - b!.water).toBeGreaterThan(10);
      for (const s of [b!.from, b!.to]) for (const l of [-15, 0, 15]) expect(Math.abs(land(s, l) - b!.y)).toBeLessThan(0.6);
      // Nothing comes up through the deck, or level with it, once out on it.
      for (let s = b!.from + 25; s < b!.to - 25; s += 5) {
        for (let l = -14; l <= 14; l += 2) expect(land(s, l), `${s}, ${l}`).toBeLessThan(b!.y - 1.2);
      }
      // The same river on both sides of the road, off out of sight.
      for (const l of [-120, 120]) {
        let lowest = Infinity;
        for (let s = b!.from - 60; s < b!.to + 60; s += 4) lowest = Math.min(lowest, land(s, l));
        expect(lowest).toBeLessThan(b!.water - 1);
      }
      expect(ground.waterAt(b!.feature.at, 1)).toBe(b!.water);
    });
  }

  it('has no trees in the way of the view, or through the deck', () => {
    for (const { w, b } of all) {
      for (const o of w.obstacles) {
        if (o.s > b.from && o.s < b.to) expect(Math.abs(o.lateral)).toBeGreaterThan(20);
      }
    }
  });
});

describe('what is built', () => {
  const stuff = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial();
  const build = (kind: BridgeKind) => {
    const track = road(kind);
    const ground = buildGround(track, biomes, null);
    const [b] = track.bridges;
    const works = new Works();
    const flat = stuff();
    const yard = { pole() {}, add() {} } as unknown as SignYard;
    const masonry = { concrete: stuff(), pier: stuff(), steel: stuff() } as unknown as Masonry;
    const under = buildBridge({
      track, ground, road: { land: flat } as unknown as RoadMaterials, masonry, works, yard,
      extra: { girders: [stuff()], cable: stuff(), lamp: stuff() },
    }, b!);
    return { track, ground, bridge: b!, under, meshes: works.build([]) };
  };

  for (const kind of KINDS) {
    it(`leaves a ${kind} bridge clear to ride through`, () => {
      const { track, bridge, meshes } = build(kind);
      const mid = track.sampleAt(bridge.feature.at);
      const right = [Math.cos(mid.heading), -Math.sin(mid.heading)] as const;
      const v = new THREE.Vector3();
      const steps = new THREE.Vector3();
      for (const mesh of meshes) {
        const at = mesh.geometry.getAttribute('position');
        const index = mesh.geometry.index!;
        for (let i = 0; i < index.count; i += 3) {
          // Along each edge, not only at its ends: a brace is all middle.
          for (let k = 0; k < 3; k++) {
            v.fromBufferAttribute(at, index.getX(i + k));
            steps.fromBufferAttribute(at, index.getX(i + ((k + 1) % 3)));
            for (const t of [0, 0.25, 0.5, 0.75]) {
              const x = v.x + (steps.x - v.x) * t;
              const y = v.y + (steps.y - v.y) * t - bridge.y;
              const z = v.z + (steps.z - v.z) * t;
              const across = Math.abs((x - mid.x) * right[0] + (z - mid.z) * right[1]);
              if (across < TRACK.halfWidth + BRIDGE.kerb - 0.02 && y > 0.05 && y < 6.5) {
                throw new Error(`${kind}: something ${y.toFixed(1)} m up, ${across.toFixed(1)} m across`);
              }
            }
          }
        }
      }
    });
  }

  it('stands on the bed, not in the air', () => {
    for (const kind of ['beam', 'cable'] as const) {
      const { bridge, meshes } = build(kind);
      let lowest = Infinity;
      for (const mesh of meshes) lowest = Math.min(lowest, new THREE.Box3().setFromBufferAttribute(mesh.geometry.getAttribute('position') as THREE.BufferAttribute).min.y);
      expect(lowest).toBeLessThan(bridge.bed + 0.6);
    }
  });

  it('has ground under it all the way across', () => {
    const { bridge, under } = build('beam');
    const box = new THREE.Box3().setFromBufferAttribute(under[0]!.geometry.getAttribute('position') as THREE.BufferAttribute);
    expect(box.min.y).toBeLessThan(bridge.water);
    expect(box.max.y).toBeLessThan(bridge.y + 0.3);
    const normals = under[0]!.geometry.getAttribute('normal');
    for (let i = 0; i < normals.count; i++) expect(normals.getY(i)).toBeGreaterThan(0.3);
  });

  it('is lit over the deck', () => {
    const { track, bridge } = build('arch');
    const lamps = bridgeLamps(track);
    expect(lamps.length).toBeGreaterThan(5);
    for (const at of lamps) expect(at.y - bridge.y).toBeGreaterThan(7);
  });
});
