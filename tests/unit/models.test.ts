// The models that ship, held to what the game believes about them. A car is hit
// by its box in the simulation and seen by its file, and nothing else would
// notice the two drifting apart.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { CAR_TYPES } from '../../src/sim/traffic';
import { CAR_MODELS } from '../../src/render/carmodel';
import { BODY_BONES, PLACES } from '../../src/render/riderbody';
import { FRONT_AXLE, REAR_AXLE } from '../../src/render/fit';

interface Gltf {
  asset: { copyright?: string };
  nodes: { name?: string; mesh?: number; translation?: number[] }[];
  meshes: { name: string; primitives: { attributes: Record<string, number>; indices: number }[] }[];
  accessors: { min?: number[]; max?: number[]; count: number }[];
  materials: unknown[];
  skins: { joints: number[] }[];
  scenes: { extras: { head: number[][]; axles: number[] } }[];
  extensionsRequired?: string[];
}

/** The JSON at the front of a .glb. Positions are stored plain, so it has their bounds. */
function read(path: string): Gltf {
  const file = readFileSync(new URL(`../../public/models/${path}`, import.meta.url));
  return JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as Gltf;
}

function mesh(gltf: Gltf, name: string) {
  const primitive = gltf.meshes.find((m) => m.name === name)!.primitives[0];
  const position = gltf.accessors[primitive.attributes.POSITION];
  const [min, max] = [position.min!, position.max!];
  return {
    min, max,
    size: max.map((v, i) => v - min[i]),
    attributes: Object.keys(primitive.attributes),
    triangles: gltf.accessors[primitive.indices].count / 3,
  };
}

/** Paint and the rest of it, which are the same car kept apart. */
function whole(gltf: Gltf) {
  const [a, b] = [mesh(gltf, 'paint'), mesh(gltf, 'rest')];
  const min = a.min.map((v, i) => Math.min(v, b.min[i]));
  const max = a.max.map((v, i) => Math.max(v, b.max[i]));
  return { min, max, size: max.map((v, i) => v - min[i]), triangles: a.triangles + b.triangles };
}

describe('traffic', () => {
  for (const type of CAR_TYPES) {
    for (const name of new Set(CAR_MODELS[type.key])) {
      it(`${name} fills the box a ${type.key} is hit by`, () => {
        const body = whole(read(`traffic/${name}.glb`));
        const [width, height, length] = body.size;
        expect(Math.abs(length - type.length)).toBeLessThan(0.1);
        // Wing mirrors reach out past it, and so they should.
        expect(width).toBeGreaterThan(type.width - 0.1);
        expect(width).toBeLessThan(type.width + 0.45);
        expect(Math.abs(height - type.height)).toBeLessThan(0.2);
        // Stood on the road, in the middle of itself.
        expect(Math.abs(body.min[1])).toBeLessThan(0.03);
        expect(Math.abs(body.min[2] + body.max[2])).toBeLessThan(0.1);
      });
    }
  }

  it('says where its lamps are, for the beams to come from', () => {
    for (const name of new Set(Object.values(CAR_MODELS).flat())) {
      const { head, axles } = read(`traffic/${name}.glb`).scenes[0].extras;
      expect(head, name).toHaveLength(2);
      const [left, right] = head;
      expect(left[0]).toBeLessThan(-0.3);
      expect(right[0]).toBeCloseTo(-left[0], 1);
      // On the front of it, and in front of the front wheels.
      for (const at of head) expect(at[2]).toBeLessThan(axles[0]);
      expect(axles[1]).toBeGreaterThan(0);
    }
  });

  it('has a file for everything a car can turn out to be, and knows its lamps and axles', () => {
    for (const name of new Set(Object.values(CAR_MODELS).flat())) {
      expect(existsSync(new URL(`../../public/models/traffic/${name}.glb`, import.meta.url)), name).toBe(true);
      const car = read(`traffic/${name}.glb`);
      for (const m of ['paint', 'rest', 'far']) expect(mesh(car, m).attributes, name).toEqual(expect.arrayContaining(['_LAMP', '_AXLE']));
      expect(whole(car).triangles).toBeLessThan(8_000);
      expect(mesh(car, 'far').triangles, name).toBeLessThan(3_500);
    }
  });
});

describe('the bike', () => {
  const bike = read('bike/bike.glb');

  it('is drawn as paint, the rest of it and glass, or all in one from far off', () => {
    for (const m of ['paint', 'rest', 'far']) {
      expect(mesh(bike, m).attributes).toEqual(expect.arrayContaining(['_LAMP', '_PART']));
    }
    mesh(bike, 'glass');
  });

  it('stands on the road, with its axles where the game turns the wheels', () => {
    const { min, max } = whole(bike);
    expect(min[1]).toBeCloseTo(0, 2);
    // Tyres are the furthest forward, and as far in front of the axle as below it.
    expect(FRONT_AXLE.z - min[2]).toBeCloseTo(FRONT_AXLE.y, 1);
    expect(max[2]).toBeGreaterThan(REAR_AXLE.z + REAR_AXLE.y * 0.8);
  });

  it('is light enough to have a grid of, and very light from far off', () => {
    expect(whole(bike).triangles).toBeLessThan(20_000);
    expect(mesh(bike, 'far').triangles).toBeLessThan(5_500);
  });
});

describe('the rider', () => {
  it('is skinned to the bones that get solved, where the solver thinks they are', () => {
    const rider = read('people/rider.glb');
    // In this order, which is the order the skin counts them in.
    expect(rider.skins[0].joints.map((j) => rider.nodes[j].name)).toEqual([...BODY_BONES]);
    for (const bone of BODY_BONES) {
      const at = rider.nodes.find((n) => n.name === bone)!.translation!;
      at.forEach((v, i) => expect(v, bone).toBeCloseTo(PLACES[bone].getComponent(i), 3));
    }
  });
});

describe('credit', () => {
  it('is carried inside every file that asks for it', () => {
    const files = ['bike/bike.glb', 'people/rider.glb', ...new Set(Object.values(CAR_MODELS).flat().map((n) => `traffic/${n}.glb`))];
    for (const f of files) expect(read(f).asset.copyright, f).toMatch(/CC-BY 4\.0.*sketchfab\.com/);
  });
});
