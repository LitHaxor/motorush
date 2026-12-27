import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildGround, siteLakes } from '../../src/render/ground';
import { bakeRipples, mirrorCamera } from '../../src/render/water';
import { buildBiomes, buildRoadLayout } from '../../src/sim/biomes';
import { TRACK } from '../../src/sim/config';
import { makeRng } from '../../src/sim/mathx';
import { Track } from '../../src/sim/track';

function world(seed: number) {
  const length = 7600;
  const rng = makeRng(seed);
  const biomes = buildBiomes(length, rng);
  const divided = buildRoadLayout(length, rng, biomes, {
    medianHalfWidth: TRACK.medianHalfWidth, forkHalfWidth: TRACK.forkHalfWidth,
    forkChance: TRACK.forkChance, medianLength: TRACK.medianLength, forkLength: TRACK.forkLength,
    gap: TRACK.medianGap, cityMargin: TRACK.splitBiomeMargin,
  });
  return { biomes, track: new Track({ seed, length, biomes, divided }) };
}

describe('lakes', () => {
  const worlds = Array.from({ length: 24 }, (_, i) => world(i * 31 + 1));

  it('turn up on most roads', () => {
    const counts = worlds.map(({ track, biomes }) => siteLakes(track, biomes).length);
    expect(counts.filter((n) => n > 0).length).toBeGreaterThan(worlds.length * 0.6);
    expect(Math.max(...counts)).toBeLessThanOrEqual(3);
  });

  it('are the same lakes in every browser', () => {
    const { track, biomes } = worlds[3];
    expect(siteLakes(track, biomes)).toEqual(siteLakes(track, biomes));
  });

  it('lie beside level road, or one end would be up a hill', () => {
    for (const { track, biomes } of worlds) {
      for (const lake of siteLakes(track, biomes)) {
        for (let s = lake.s - lake.half; s <= lake.s + lake.half; s += 10) {
          const drop = track.sampleAt(s).y - lake.level;
          expect(drop).toBeGreaterThan(0.5);
          expect(drop).toBeLessThan(5);
        }
      }
    }
  });

  it('hold their water: deep in the middle, dry at the shore', () => {
    for (const { track, biomes } of worlds) {
      const ground = buildGround(track, biomes, null);
      for (const lake of ground.lakes) {
        const height = (s: number, out: number) =>
          track.sampleAt(s).y + ground.heightAt(s, lake.side * out);
        expect(height(lake.s, (lake.near + lake.far) / 2)).toBeLessThan(lake.level - 1);
        // All the way round its edge the land stands clear of it.
        for (let s = lake.s - lake.half - 22; s <= lake.s + lake.half + 22; s += 6) {
          expect(height(s, lake.near - 7), `near shore at ${s}`).toBeGreaterThan(lake.level);
        }
        for (const s of [lake.s - lake.half - 22, lake.s + lake.half + 22]) {
          for (let out = lake.near; out < lake.far; out += 8) {
            expect(height(s, out), `end at ${s}, ${out} out`).toBeGreaterThan(lake.level);
          }
        }
        expect(ground.waterAt(lake.s, lake.side)).toBe(lake.level);
        expect(ground.waterAt(lake.s, -lake.side)).toBe(-Infinity);
      }
    }
  });
});

describe('ripples', () => {
  it('tile without a seam', () => {
    const size = 64;
    const px = bakeRipples(size);
    let edge = 0;
    let inside = 0;
    for (let y = 0; y < size; y++) {
      edge = Math.max(edge, Math.abs(px[y * size * 4] - px[(y * size + size - 1) * 4]));
      for (let x = 1; x < size; x++) {
        inside = Math.max(inside, Math.abs(px[(y * size + x) * 4] - px[(y * size + x - 1) * 4]));
      }
    }
    expect(edge).toBeLessThanOrEqual(inside);
  });

  it('face up on average, so a calm lake is level', () => {
    const px = bakeRipples(64);
    let x = 0;
    let z = 0;
    for (let i = 0; i < px.length; i += 4) {
      x += px[i] / 255 - 0.5;
      z += px[i + 1] / 255 - 0.5;
      expect(px[i + 2]).toBeGreaterThan(127);
    }
    expect(Math.abs(x / (px.length / 4))).toBeLessThan(0.01);
    expect(Math.abs(z / (px.length / 4))).toBeLessThan(0.01);
  });
});

describe('the mirrored view', () => {
  it('sees things where their reflection would be', () => {
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 3000);
    camera.position.set(4, 7, 30);
    camera.lookAt(-10, 3, -80);
    camera.updateMatrixWorld();
    const level = 2;
    const mirror = new THREE.PerspectiveCamera();
    const lookup = mirrorCamera(camera, level, mirror);
    for (const [x, y, z] of [[-10, 9, -60], [5, 20, -120], [-30, 4, -40]]) {
      // Where the reflection of the point is on the real screen...
      const onScreen = new THREE.Vector3(x, 2 * level - y, z).project(camera);
      // ...is where the lookup for the water under it reads the mirrored picture.
      const real = new THREE.Vector3(x, y, z).project(mirror);
      const image = new THREE.Vector3(x, 2 * level - y, z);
      const ray = image.clone().sub(camera.position);
      const water = camera.position.clone().addScaledVector(ray, (level - camera.position.y) / ray.y);
      const read = new THREE.Vector4(water.x, water.y, water.z, 1).applyMatrix4(lookup);
      expect(read.x / read.w).toBeCloseTo(real.x / 2 + 0.5, 4);
      expect(read.y / read.w).toBeCloseTo(real.y / 2 + 0.5, 4);
      expect(Math.abs(onScreen.x)).toBeLessThan(2);
    }
  });

  it('cuts off what is under the water', () => {
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 3000);
    camera.position.set(0, 6, 0);
    camera.lookAt(0, 4, -100);
    camera.updateMatrixWorld();
    const mirror = new THREE.PerspectiveCamera();
    mirrorCamera(camera, 1, mirror);
    const depth = (y: number) => new THREE.Vector3(0, y, -50).project(mirror).z;
    expect(depth(3)).toBeGreaterThan(-1);
    expect(depth(-2)).toBeLessThan(-1);
  });
});
