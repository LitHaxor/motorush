import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Headlamps, installHeadlamps, LAMPS, lampSpots, projected, sendShine, SHINE, throwBack, type Shining } from '../../src/render/headlamps';

const at = (z: number, x = 0): Shining => ({
  frame: new THREE.Matrix4().makeTranslation(x, 0, z),
  spots: { head: new THREE.Vector3(0, 0.7, -2), half: 0.6, tail: new THREE.Vector3(0, 0.8, 2) },
  size: new THREE.Vector3(0.9, 1.5, 2.2),
  power: 1,
  brake: 0,
});
const eye = new THREE.Vector3(0, 2, 0);
const ahead = new THREE.Vector3(0, 0, -1);
const lit = () => SHINE.at.filter((v) => v.w > 0);

describe('headlights on the road', () => {
  it('goes into the lighting three really ships, once', () => {
    const chunks = {
      declare: THREE.ShaderChunk.lights_physical_pars_fragment,
      apply: THREE.ShaderChunk.lights_fragment_begin,
    };
    const after = projected(chunks);
    expect(after.declare).toContain('uniform sampler2D lampList');
    expect(after.apply).toContain('RE_Direct( lampLight');
    // Before the light off the sky is added up, with everything it reads in scope.
    expect(after.apply.indexOf('lampLight')).toBeGreaterThan(after.apply.indexOf('geometryClearcoatNormal'));
    for (const key of ['declare', 'apply'] as const) {
      expect(after[key].match(/#if/g)?.length).toBe((chunks[key].match(/#if/g)?.length ?? 0) + (key === 'apply' ? 2 : 0));
      expect(after[key].match(/#endif/g)?.length).toBe((chunks[key].match(/#endif/g)?.length ?? 0) + (key === 'apply' ? 2 : 0));
    }
    expect(projected(after)).toEqual(after);
  });

  it('is one small picture shared by every material, sent once a frame', () => {
    // As plain numbers it was sent again for every material on every draw, which
    // took longer than anything else in a city.
    installHeadlamps();
    const one = THREE.UniformsUtils.clone(THREE.ShaderLib.physical!.uniforms).lampList!.value[0] as THREE.DataTexture;
    const two = THREE.UniformsUtils.clone(THREE.ShaderLib.physical!.uniforms).lampList!.value[0] as THREE.DataTexture;
    expect(one).toBe(two);
    new Headlamps().update([at(-10)], eye, ahead, 1);
    SHINE.posts[4]!.set(1, 2, 3, 4);
    const before = one.version;
    sendShine();
    expect(one.version).toBe(before + 1);
    const texel = (x: number, row: number) => [...(one.image.data as unknown as Float32Array).slice((row * one.image.width + x) * 4, (row * one.image.width + x) * 4 + 4)];
    expect(texel(0, 0)).toEqual(SHINE.at[0]!.toArray().map(Math.fround));
    expect(texel(4, 5)).toEqual([1, 2, 3, 4]);
    SHINE.posts[4]!.set(0, 0, 0, 0);
  });

  it('shines the way the vehicle is pointing', () => {
    const turned = { ...at(-20), frame: new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -20) };
    new Headlamps().update([turned], eye, ahead, 1);
    expect(SHINE.toward[0]!.z).toBeCloseTo(1);
    expect(SHINE.at[0]!.z).toBeCloseTo(-18);
    expect(SHINE.tail[0]!.z).toBeCloseTo(-22);
  });

  it('is off by day, and forgets whoever was there before', () => {
    const lamps = new Headlamps();
    lamps.update([at(-10), at(-20), at(-30)], eye, ahead, 1);
    expect(lit()).toHaveLength(3);
    lamps.update([at(-10)], eye, ahead, 1);
    expect(lit()).toHaveLength(1);
    lamps.update([at(-10)], eye, ahead, 0);
    expect(lit()).toHaveLength(0);
    expect(SHINE.tail.every((v) => v.w === 0)).toBe(true);
  });

  it('spends the few it has on the nearest, the rider first', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => at(-5 - i * 6));
    const mine = at(-4);
    new Headlamps().update([mine, ...crowd.reverse()], eye, ahead, 1);
    expect(lit().length).toBeLessThanOrEqual(LAMPS);
    expect(SHINE.at[0]!.z).toBeCloseTo(-6);
    for (const v of lit()) expect(v.z).toBeGreaterThan(-60);
  });

  it('does not waste them on light that falls behind you', () => {
    const following = Array.from({ length: 12 }, (_, i) => at(60 + i * 4));
    const leading = Array.from({ length: 6 }, (_, i) => at(-60 - i * 4));
    new Headlamps().update([at(-4), ...following, ...leading], eye, ahead, 1);
    expect(lit().filter((v) => v.z < -50)).toHaveLength(6);
  });

  it('never has a pool of light switch on in front of you', () => {
    const lamps = new Headlamps();
    const crowd = Array.from({ length: 40 }, (_, i) => at(-i * 14, 3));
    let before = new Map<number, number>();
    for (let z = 0; z > -200; z -= 1) {
      lamps.update([at(z), ...crowd], new THREE.Vector3(0, 2, z + 5), ahead, 1);
      const now = new Map(SHINE.at.slice(1).filter((v) => v.w > 0).map((v) => [v.z, v.w]));
      const full = Math.max(...now.values());
      if (before.size) for (const key of new Set([...before.keys(), ...now.keys()])) {
        expect(Math.abs((now.get(key) ?? 0) - (before.get(key) ?? 0)) / full, `lamp at ${key}`).toBeLessThan(0.16);
      }
      before = now;
    }
  });

  it('is stopped by whatever is next in front, and by nothing beside or behind', () => {
    const lamps = new Headlamps();
    lamps.update([at(0), at(-20), at(-9), at(-9, 9), at(9)], eye, ahead, 1);
    // The rider's own light meets the nearer of the two in front.
    const mine = SHINE.block[0]!;
    expect([mine.x, mine.z]).toEqual([0, -9]);
    expect(mine.w).toBeCloseTo(1.5);
    expect(SHINE.size[0]!.z).toBeCloseTo(0.9);
    // Nothing is in front of the furthest one.
    const last = SHINE.at.findIndex((v) => v.w > 0 && Math.abs(v.z + 22) < 0.01);
    expect(SHINE.block[last]!.w).toBe(0);
  });

  it('burns brighter behind when braking', () => {
    const lamps = new Headlamps();
    lamps.update([at(-10)], eye, ahead, 1);
    const cruising = SHINE.tail[0]!.w;
    lamps.update([{ ...at(-10), brake: 1 }], eye, ahead, 1);
    expect(SHINE.tail[0]!.w).toBeGreaterThan(cruising * 2);
  });

  it('shows more of what is in front when there is less else to see by, and no more red', () => {
    const lamps = new Headlamps();
    lamps.update([at(-10)], eye, ahead, 1);
    const [front, rear] = [SHINE.at[0]!.w, SHINE.tail[0]!.w];
    lamps.update([at(-10)], eye, ahead, 1, 6);
    expect(SHINE.at[0]!.w).toBeCloseTo(front * 6);
    expect(SHINE.tail[0]!.w).toBeCloseTo(rear);
  });

  it('comes back off paint and signs, and off nothing that has not been asked', () => {
    const paint = throwBack(new THREE.MeshStandardMaterial(), 0.5);
    // What three itself put there has to stay, or it is not lit at all.
    expect(paint.defines).toMatchObject({ STANDARD: '', THROWS_BACK: '0.50' });
    const { apply } = projected({
      declare: THREE.ShaderLib.physical!.fragmentShader,
      apply: '#if defined( RE_IndirectDiffuse )',
    });
    const [, only] = /#ifdef THROWS_BACK([\s\S]*?)#endif/.exec(apply)!;
    expect(only).toContain('reflectedLight.directDiffuse += material.diffuseColor');
    expect(apply.match(/THROWS_BACK/g)).toHaveLength(2);
  });

  it('finds the lamps of a car from where its glows are', () => {
    const glows = [new THREE.Vector3(-0.7, 0.65, -2.1), new THREE.Vector3(0.7, 0.65, -2.1)];
    const spots = lampSpots(glows, 4.4);
    expect(spots.head.toArray()).toEqual([0, 0.65, -2.1]);
    expect(spots.half).toBeCloseTo(0.7);
    expect(spots.tail.z).toBeCloseTo(2.2);
  });
});
