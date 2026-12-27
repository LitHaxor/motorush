// What a pedestrian is seen to be doing, and whether everything they might be
// asked to do is there to be done.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { moveFor, rateOf } from '../../src/render/crowd';
import { PED, type Pedestrian } from '../../src/sim/pedestrians';

const ped = (p: Partial<Pedestrian>): Pedestrian => ({ id: 1, kind: 'walker', state: 'strolling', speed: 1, ...p }) as Pedestrian;

describe('what somebody is doing', () => {
  it('goes from a dawdle to a hurry as they speed up', () => {
    expect(moveFor(ped({ speed: 0.9 }))).toBe('stroll');
    expect(moveFor(ped({ speed: 1.2 }))).toBe('walk');
    expect(moveFor(ped({ state: 'walking', speed: 2.2 }))).toBe('hurry');
  });

  it('knows when they have been hit', () => {
    expect(moveFor(ped({ state: 'flying' }))).toBe('thrown');
    expect(moveFor(ped({ state: 'down' }))).toBe('lying');
  });

  it('does not have everybody at the kerb doing the same thing', () => {
    expect(new Set([0, 1, 2, 3].map((id) => moveFor(ped({ id, state: 'waiting' })))).size).toBe(3);
    expect(new Set([0, 1, 2, 3].map((id) => moveFor(ped({ id, state: 'cheering', kind: 'spectator' })))).size).toBe(2);
  });

  it('keeps both of the marshal\'s arms for the flag', () => {
    for (let id = 0; id < 6; id++) expect(moveFor(ped({ id, state: 'cheering', kind: 'marshal' }))).toBe('cheer');
  });

  it('never runs a walk at a speed nobody walks', () => {
    for (const build of ['male', 'female'] as const) {
      for (const [lo, hi] of [PED.strollSpeed, PED.walkSpeed]) {
        for (let speed = lo; speed <= hi; speed += 0.05) {
          const rate = rateOf(moveFor(ped({ speed })), build, speed);
          expect(rate).toBeGreaterThan(0.7);
          expect(rate).toBeLessThanOrEqual(1.7);
        }
      }
      expect(rateOf('idle', build, 3)).toBe(1);
    }
  });
});

describe('the files behind it', () => {
  const folder = new URL('../../public/models/people/', import.meta.url);
  const json = (name: string) => {
    const file = readFileSync(new URL(name, folder));
    return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
  };

  it('has every move for both builds, one key to a frame', () => {
    const moves = json('moves.glb');
    for (const build of ['male', 'female']) {
      for (const move of ['idle', 'look', 'phone', 'wave', 'walk', 'stroll', 'hurry', 'cheer', 'thrown', 'lying']) {
        const clip = moves.animations.find((a: { name: string }) => a.name === `${build}_${move}`);
        expect(clip, `${build}_${move}`).toBeTruthy();
        const counts = clip.samplers.map((s: { output: number }) => moves.accessors[s.output].count);
        expect(new Set(counts).size).toBe(1);
      }
    }
  });

  // One that was not a number got as far as the physics, when somebody was knocked
  // down in just that frame of crossing the road, and the game never came back.
  it('has a proper turn for every bone in every frame', async () => {
    await MeshoptDecoder.ready;
    const file = readFileSync(new URL('moves.glb', folder));
    const moves = json('moves.glb');
    const binary = file.subarray(20 + file.readUInt32LE(12) + 8);
    const wrong: string[] = [];
    let turns = 0;
    for (const { name, channels, samplers } of moves.animations) {
      for (const { sampler, target } of channels) {
        const values = moves.accessors[samplers[sampler].output];
        expect(values.componentType).toBe(5126);
        const { byteOffset = 0, byteLength, byteStride, count, mode, filter } =
          moves.bufferViews[values.bufferView].extensions.EXT_meshopt_compression;
        const out = new Uint8Array(count * byteStride);
        MeshoptDecoder.decodeGltfBuffer(out, count, byteStride, binary.subarray(byteOffset, byteOffset + byteLength), mode, filter);
        const parts = values.type === 'VEC4' ? 4 : 3;
        for (let i = 0; i < values.count; i++) {
          const at = new Float32Array(out.buffer, (values.byteOffset ?? 0) + i * byteStride, parts);
          turns++;
          const size = Math.hypot(...at);
          if (!(parts === 4 ? Math.abs(size - 1) < 0.01 : size < 3)) wrong.push(`${name} ${moves.nodes[target.node].name} ${i}`);
        }
      }
    }
    expect(turns).toBeGreaterThan(20_000);
    expect(wrong).toEqual([]);
  });

  it('has people who can be seen near and far, and says whose they are', () => {
    const people = readdirSync(folder).filter((f) => f.endsWith('.glb') && !/rider|moves/.test(f));
    expect(people.length).toBeGreaterThan(10);
    for (const f of people) {
      const g = json(f);
      const triangles = (name: string): number =>
        g.accessors[g.meshes.find((m: { name: string }) => m.name === name).primitives[0].indices].count / 3;
      expect(triangles('person'), f).toBeLessThan(3600);
      expect(triangles('person_far1'), f).toBeLessThan(1400);
      expect(g.asset.copyright).toMatch(/Microsoft.*MIT/);
      expect(['male', 'female']).toContain(g.scenes[0].extras.build);
    }
  });
});
