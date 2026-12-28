import { existsSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import * as THREE from 'three';
import { makeRng } from '../../src/sim/mathx';
import {
  cardMaterials, forest, PLANTS, plantTrees, SPECIES, STACKS, variantsIn, type PlantLibrary, type PlantPictures, type PlantSpot,
} from '../../src/render/plants';

describe('photographed plants', () => {
  it('are all there, with the size of each on record', () => {
    for (const name of new Set(Object.values(SPECIES).flat().map((v) => v.plant))) {
      expect(PLANTS[name], name).toBeGreaterThan(0.2);
      for (const kind of ['c', 'n']) expect(existsSync(`public/plants/${name}_${kind}.webp`), name).toBe(true);
    }
  });

  it('stand in for one another when a picture does not arrive', () => {
    const all = new Map(Object.keys(PLANTS).map((name) => [name, true]));
    expect(variantsIn(all, 'conifer')).toEqual(SPECIES.conifer);
    for (const lost of all.keys()) {
      const rest = new Map([...all].filter(([name]) => name !== lost));
      for (const species of Object.keys(SPECIES) as (keyof typeof SPECIES)[]) {
        const left = variantsIn(rest, species);
        expect(left.length, `${species} without ${lost}`).toBeGreaterThan(0);
        expect(left.some((v) => v.plant === lost)).toBe(false);
      }
    }
  });

  it('hook into the shaders three really ships, for the picture and its shadow', () => {
    const { surface, shadow } = cardMaterials({ colour: new THREE.Texture(), facing: new THREE.Texture(), outline: new THREE.Texture() });
    for (const [material, lib] of [[surface, THREE.ShaderLib.physical], [shadow, THREE.ShaderLib.depth]] as const) {
      const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
      material.onBeforeCompile(shader as never, null as never);
      expect(shader.vertexShader).toContain('toEye');
      expect(shader.vertexShader).not.toContain('#include <begin_vertex>');
      expect(shader.fragmentShader).toContain('discard');
      expect(shader.fragmentShader).toContain('outlineMap');
    }
  });

  it('change from one photograph to the next by leaves, not by pixels', () => {
    // Chosen by where a pixel is on the screen, a near tree half way between two
    // was a mesh of dots with the sky showing through.
    const { surface, shadow } = cardMaterials({ colour: new THREE.Texture(), facing: new THREE.Texture(), outline: new THREE.Texture() });
    for (const [material, lib] of [[surface, THREE.ShaderLib.physical], [shadow, THREE.ShaderLib.depth]] as const) {
      const shader = { vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader, uniforms: {} };
      material.onBeforeCompile(shader as never, null as never);
      const choice = shader.fragmentShader.slice(shader.fragmentShader.indexOf('vec2 cardUv'), shader.fragmentShader.indexOf('discard'));
      expect(choice).toContain('vClump');
      expect(shader.fragmentShader).not.toContain('gl_FragCoord');
    }
  });
});

describe('the stacks their pictures are in', () => {
  it('have every plant in them once, at the size it was photographed', async () => {
    expect(STACKS.flatMap((s) => s.plants).sort()).toEqual(Object.keys(PLANTS).sort());
    for (const { width, height, plants } of STACKS) {
      for (const name of plants) {
        for (const kind of ['c', 'n']) {
          expect(await sharp(`public/plants/${name}_${kind}.webp`).metadata(), name).toMatchObject({ width, height });
        }
      }
    }
  });

  const library: PlantLibrary = new Map(STACKS.flatMap(({ plants }) => {
    const pictures = {
      colour: new THREE.Texture(), facing: new THREE.Texture(), outline: new THREE.Texture(),
    } satisfies PlantPictures;
    return plants.map((name, layer) => [name, { pictures, layer }] as const);
  }));
  const spots = (Object.keys(SPECIES) as (keyof typeof SPECIES)[]).flatMap((species) => SPECIES[species].map((v, i): PlantSpot => ({
    at: new THREE.Vector3(i, 0, 0), height: 12, rot: 1, species, pick: (i + 0.5) / SPECIES[species].length, tint: 1,
  })));

  it('make one mesh each of a wood with every kind of tree in it', () => {
    const { meshes } = plantTrees(library, spots);
    expect(meshes).toHaveLength(STACKS.length);
    expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(spots.length);
  });

  it('have each tree wear its own picture, and stand as tall and face as it did', () => {
    const at = new THREE.Matrix4();
    const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const layers = plantTrees(library, spots).meshes.map((mesh) => Array.from({ length: mesh.count }, (_, i) => {
      mesh.getMatrixAt(i, at);
      at.extractBasis(x, y, z);
      expect(x.length()).toBeCloseTo(y.length(), 4);
      expect(Math.atan2(z.x, z.z)).toBeCloseTo(1, 4);
      // As the shader works it out.
      return Math.floor(z.length() + 0.5) - 1;
    }));
    const wanted = STACKS.map(({ plants }) => Object.values(SPECIES).flat()
      .filter((v) => plants.includes(v.plant)).map((v) => plants.indexOf(v.plant)).sort());
    expect(layers.map((l) => l.sort()).sort()).toEqual(wanted.sort());
  });
});

describe('the forest behind the roadside trees', () => {
  const grow = (seed: number, kind = 'hills') => forest(makeRng(seed), {
    from: 0, to: 3000, kindAt: () => kind, keep: () => true,
  });

  it('is thousands of trees, none of them within reach of a rider', () => {
    const trees = grow(4);
    expect(trees.length).toBeGreaterThan(1500);
    for (const t of trees) expect(Math.abs(t.lateral)).toBeGreaterThan(40);
  });

  it('stands in woods with clearings, not in an even sprinkle', () => {
    const plot = new Array(60).fill(0);
    for (const t of grow(4)) if (t.lateral > 0) plot[Math.min(59, Math.floor(t.s / 50))]++;
    const mean = plot.reduce((a, b) => a + b) / 60;
    expect(Math.max(...plot)).toBeGreaterThan(mean * 1.6);
    expect(Math.min(...plot)).toBeLessThan(mean * 0.5);
  });

  it('does not grow in town or in a paddy', () => {
    expect(grow(4, 'city')).toHaveLength(0);
    expect(grow(4, 'paddy').length).toBeLessThan(grow(4).length / 8);
  });
});
