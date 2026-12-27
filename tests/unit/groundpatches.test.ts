import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { bakePatches, isRocky, patchGround, PATCH_TINTS } from '../../src/render/groundpatches';

describe('ground patches', () => {
  it('bakes a tile that meets itself without a seam', () => {
    const size = 64;
    const px = bakePatches(3, size);
    let edge = 0;
    let inside = 0;
    for (let i = 0; i < size; i++) {
      edge = Math.max(edge, Math.abs(px[i * size] - px[i * size + size - 1]));
      edge = Math.max(edge, Math.abs(px[i] - px[(size - 1) * size + i]));
      for (let x = 1; x < size; x++) {
        inside = Math.max(inside, Math.abs(px[i * size + x] - px[i * size + x - 1]));
      }
    }
    // The step across the join is no bigger than any other step.
    expect(edge).toBeLessThanOrEqual(inside);
  });

  it('varies the ground without making it brighter or darker overall', () => {
    const px = bakePatches(3, 128);
    const mean = px.reduce((a, v) => a + v, 0) / px.length / 255;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
    expect(Math.max(...px) - Math.min(...px)).toBeGreaterThan(180);
    const { gravel, grass } = PATCH_TINTS;
    expect([0, 1, 2].reduce((a, i) => a + (gravel.low[i] + gravel.high[i]) / 2, 0) / 3).toBeCloseTo(1, 1);
    // Damp ground is greener than dry. Judged on the turf it is laid over, which is
    // tan, both are a deep green, and neither is the green of a crayon.
    const green = ([r, g]: readonly number[]) => (g! * 0.23) / (r! * 0.31);
    expect(green(grass.low)).toBeGreaterThan(green(grass.high));
    expect(green(grass.high)).toBeGreaterThan(1.6);
    expect(green(grass.low)).toBeLessThan(3);
  });

  it('finds the places it hooks into in the shader three really ships', () => {
    // Injected by text replacement, which does nothing at all - silently - if
    // an upgrade of three renames what it is looking for.
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const shader = { vertexShader, fragmentShader, uniforms: {} as Record<string, THREE.IUniform> };
    const material = new THREE.MeshStandardMaterial();
    patchGround(material, new THREE.Texture(), PATCH_TINTS.grass);
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.vertexShader).toContain('vGround = ');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb *= mix(patchLow');
    expect(shader.uniforms.patchMap).toBeDefined();
    // Grass that shines like a board is grey from the saddle.
    expect(shader.fragmentShader).toContain('material.specularF90 *= sheen');
    expect(shader.uniforms.patchSheen!.value).toBeLessThan(0.3);
  });

  describe('with rock', () => {
    const compiled = (rock: boolean) => {
      const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
      const shader = { vertexShader, fragmentShader, uniforms: {} as Record<string, THREE.IUniform> };
      const material = new THREE.MeshStandardMaterial();
      const tex = new THREE.Texture();
      patchGround(material, tex, PATCH_TINTS.grass, rock ? { map: tex, normalMap: tex, armMap: tex } : null);
      material.onBeforeCompile(shader as never, null as never);
      return { material, shader };
    };

    it('blends colour, surface and relief, each at its own stage', () => {
      const { shader } = compiled(true);
      for (const line of ['diffuseColor.rgb = mix(', 'roughnessFactor = mix(', 'normal = normalize(mix(']) {
        expect(shader.fragmentShader).toContain(line);
      }
      expect(shader.vertexShader).toContain('vRockUv = rockUv');
      expect(Object.keys(shader.uniforms)).toEqual(
        expect.arrayContaining(['rockMap', 'rockNormalMap', 'rockArmMap']),
      );
    });

    it('is never handed the shader built for ground without it', () => {
      // Three reuses a compiled shader between materials that look alike, and
      // these two are written by the same function.
      expect(compiled(true).material.defines).not.toEqual(compiled(false).material.defines);
    });

    it('does without when the photographs did not load', () => {
      expect(compiled(false).shader.uniforms.rockMap).toBeUndefined();
    });
  });

  it('calls a cliff rock and a meadow grass', () => {
    const facing = (degrees: number) => Math.cos((degrees * Math.PI) / 180);
    for (const flat of [0, 10, 25]) expect(isRocky(facing(flat))).toBe(false);
    for (const steep of [45, 60, 80]) expect(isRocky(facing(steep))).toBe(true);
  });
});
