import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createSky, photographSky } from '../../src/render/sky';
import { SKY_PRESETS } from '../../src/render/palette';

describe('light from the sky', () => {
  const shoot = () => {
    const sky = createSky(SKY_PRESETS[0]!);
    const seen: { far: number; disc: number; dome: number; ground: boolean }[] = [];
    const result = {} as THREE.WebGLRenderTarget;
    const taken = photographSky({
      fromScene(scene: THREE.Scene, _blur: number, _near: number, far: number) {
        const domes = scene.children.filter((o) => o.name === 'sky') as THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>[];
        seen.push({
          far,
          disc: domes[0]!.material.uniforms.uDisc!.value,
          dome: domes[0]!.geometry.parameters.radius,
          ground: scene.children.length > domes.length,
        });
        return result;
      },
    }, sky, SKY_PRESETS[0]!);
    return { sky, seen: seen[0]!, taken, result };
  };

  it('can see as far as the sky is', () => {
    // It could not, for as long as there had been one: every surface was lit by
    // a picture of nothing, and nobody noticed until all shade was black.
    const { seen, taken, result } = shoot();
    expect(seen.far).toBeGreaterThan(seen.dome);
    expect(taken).toBe(result);
  });

  it('leaves the sun out, which has a light of its own, and puts the ground in', () => {
    const { sky, seen } = shoot();
    expect(seen.disc).toBe(0);
    expect(seen.ground).toBe(true);
    // And gives it back to the sky people look at.
    const { uDisc } = (sky.mesh.material as THREE.ShaderMaterial).uniforms;
    expect(uDisc!.value).toBe(SKY_PRESETS[0]!.photo.disc);
  });
});
