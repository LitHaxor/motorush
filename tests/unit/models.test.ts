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

describe('traffic', () => {
  for (const type of CAR_TYPES) {
    for (const name of new Set(CAR_MODELS[type.key])) {
      it(`${name} fills the box a ${type.key} is hit by`, () => {
        const body = mesh(read(`traffic/${name}.glb`), 'body');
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
      const { attributes, triangles } = mesh(read(`traffic/${name}.glb`), 'body');
      expect(attributes).toEqual(expect.arrayContaining(['_LAMP', '_AXLE']));
      expect(triangles).toBeLessThan(10_000);
    }
  });
});

describe('the bike', () => {
  const bike = read('bike/bike.glb');

  it('has every part that has to move on its own', () => {
    for (const part of ['body', 'glass', 'steering', 'lower', 'front', 'rear']) mesh(bike, part);
  });

  it('turns its wheels about the axles the game hangs them on', () => {
    for (const [name, axle] of [['front', FRONT_AXLE], ['rear', REAR_AXLE]] as const) {
      const at = bike.nodes.find((n) => n.name === name)!.translation!;
      at.forEach((v, i) => expect(v).toBeCloseTo(axle.getComponent(i), 2));
      const { min, max } = mesh(bike, name);
      // Round about the axle, and touching the road.
      for (const i of [1, 2]) expect(min[i] + max[i]).toBeCloseTo(0, 2);
      expect(axle.y + min[1]).toBeCloseTo(0, 2);
    }
  });

  it('is light enough to have eight of', () => {
    const triangles = bike.meshes.reduce((n, m) => n + mesh(bike, m.name).triangles, 0);
    expect(triangles).toBeLessThan(26_000);
  });
});

describe('the rider', () => {
  it('is skinned to the bones that get solved, where the solver thinks they are', () => {
    const rider = read('people/rider.glb');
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
