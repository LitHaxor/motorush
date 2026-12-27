import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { facing, penumbraScale, snapToTexels, softened, SHADOW } from '../../src/render/softshadows';

describe('soft shadows', () => {
  it('replaces the filter three really ships, and leaves the rest of the file alone', () => {
    const before = THREE.ShaderChunk.shadowmap_pars_fragment;
    const after = softened(before);
    expect(after).toContain('blockerDepth');
    // Point lights have a filter of their own that ends the same way. It stays.
    const nines = (chunk: string) => chunk.split('* ( 1.0 / 9.0 )').length - 1;
    expect(nines(after)).toBe(nines(before) - 1);
    expect(after).toContain('VSMShadow');
    expect(after.match(/#if/g)!.length).toBe(before.match(/#if/g)!.length + 1);
    expect(after.match(/#endif/g)!.length).toBe(before.match(/#endif/g)!.length + 1);
    // Already done is as good as done.
    expect(softened(after)).toBe(after);
  });

  it('does not look for the sun behind a wall that faces away from it', () => {
    const before = THREE.ShaderChunk.lights_fragment_begin;
    const after = facing(before);
    expect(after).toContain('receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0');
    expect(facing(after)).toBe(after);
  });

  it('reads the map no more often than the filter it replaces', () => {
    expect(SHADOW.search + SHADOW.taps).toBeLessThanOrEqual(16);
  });

  it('blurs by how far away the thing casting it is', () => {
    // The scale turns depth in the map into width on it, so it has to follow
    // the size of the box the sun looks through.
    const small = new THREE.OrthographicCamera(-40, 40, 40, -40, 1, 201);
    const wide = new THREE.OrthographicCamera(-80, 80, 80, -80, 1, 201);
    expect(penumbraScale(small)).toBeCloseTo(penumbraScale(wide) * 2, 9);
  });

  it('moves the sun in whole texels, so standing shadows do not crawl', () => {
    const dir = new THREE.Vector3(0.6, 0.5, -0.7).normalize();
    const texel = 0.06;
    const a = snapToTexels(new THREE.Vector3(10, 2, -400), dir, texel);
    const nudged = snapToTexels(new THREE.Vector3(10.002, 2, -400.001), dir, texel);
    expect(nudged.distanceTo(a)).toBeLessThan(0.01);
    // It still goes where it is told, to within a texel.
    expect(a.distanceTo(new THREE.Vector3(10, 2, -400))).toBeLessThan(texel);
    const x = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const steps = x.dot(snapToTexels(new THREE.Vector3(25, 2, -430), dir, texel).sub(a)) / texel;
    expect(steps).toBeCloseTo(Math.round(steps), 4);
  });
});
