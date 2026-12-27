import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { behindThings, hidden, INFRONT } from '../../src/render/overlay';
import { ParticleField } from '../../src/render/particles';
import { Rain } from '../../src/render/weather';
import { Air } from '../../src/render/air';
import { SKY_PRESETS } from '../../src/render/palette';

const looks = (root: THREE.Object3D): THREE.ShaderMaterial[] => {
  const all: THREE.ShaderMaterial[] = [];
  root.traverse((o) => { const m = (o as THREE.Mesh).material; if (m) all.push(m as THREE.ShaderMaterial); });
  return all;
};

describe('what goes over the picture', () => {
  it('looks for what is in front of it before it does anything else', () => {
    const shader = hidden(THREE.ShaderLib.sprite!.fragmentShader);
    expect(shader.indexOf('discard')).toBeGreaterThan(shader.indexOf('void main'));
    expect(shader.indexOf('discard')).toBeLessThan(shader.indexOf('diffuseColor'));
    // Only the once, and it says what it reads.
    expect(shader.match(/texelFetch\(nearest/g)).toHaveLength(1);
    expect(shader.indexOf('uniform sampler2D nearest')).toBeLessThan(shader.indexOf('void main'));
  });

  it('reads the same picture of it in every one of them', () => {
    const one = behindThings(new THREE.ShaderMaterial({ fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' }));
    expect(one.uniforms.nearest).toBe(INFRONT.nearest);
  });

  it('is so of rain, sparks, dust and leaves, which would otherwise be over everything', () => {
    const air = new Air(SKY_PRESETS[0]!);
    for (const root of [new ParticleField().points, new Rain().group, air.group]) {
      const all = looks(root);
      expect(all.length).toBeGreaterThan(0);
      for (const m of all) expect(m.uniforms.hides).toBe(INFRONT.hides);
    }
  });
});
