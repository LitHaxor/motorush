import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { matte, withMatte } from '../../src/render/matte';

describe('things with no shine', () => {
  it('stands in for the parts three really has', () => {
    const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
    // What it takes the place of, under the names it takes them by.
    for (const name of ['RE_Direct', 'RE_IndirectDiffuse', 'RE_IndirectSpecular']) {
      expect(chunk).toMatch(new RegExp(`#define ${name}\\s+${name}_Physical`));
    }
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('vec3 iblIrradiance');
    expect(THREE.ShaderChunk.lights_fragment_maps).toContain('iblIrradiance += getIBLIrradiance');
    const after = withMatte(chunk);
    expect(after.startsWith(chunk)).toBe(true);
    expect(withMatte(after)).toBe(after);
  });

  it('is only for whoever asks, and keeps what else they asked for', () => {
    const leaf = new THREE.MeshStandardMaterial();
    leaf.defines = { ...leaf.defines, OUTLINE: 'r' };
    expect(matte(leaf).defines).toMatchObject({ STANDARD: '', OUTLINE: 'r', MATTE: '' });
    expect(new THREE.MeshStandardMaterial().defines).not.toHaveProperty('MATTE');
  });
});
