import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildGround, siteLakes, type Ground } from '../../src/render/ground';
import { SKY_PRESETS } from '../../src/render/palette';
import { bakeRipples, buildWater, mirrorCamera } from '../../src/render/water';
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

const worlds = Array.from({ length: 24 }, (_, i) => world(i * 31 + 1));
type Built = (typeof worlds)[number] & { ground: Ground };
let built: Built[] | null = null;
/** The land for every one of them, which is slow enough to want building once. */
const lands = (): Built[] =>
  built ??= worlds.map((w) => ({ ...w, ground: buildGround(w.track, w.biomes, null) }));

describe('lakes', () => {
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
    for (const { track, ground } of lands()) {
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

  it('do not lift the land off the gravel it meets', () => {
    // The bank came right up to the barrier, higher than the road wherever the
    // road dips beside the water, with a slot under it to see the sky through.
    for (const { track, ground } of lands()) {
      for (const { s: at, half, side } of ground.lakes) {
        for (let s = at - half * 2.5; s <= at + half * 2.5; s += 3) {
          const edge = side * (track.limitAt(s, side) + 0.45);
          expect(ground.heightAt(s, edge), `${track.seed} at ${s} m`).toBeLessThan(0.05);
        }
      }
    }
  });
});

describe('the sea', () => {
  /** The rows of every sheet of sea as it is drawn: how far along, how far out and how high. */
  function* drawn({ track, biomes, ground }: Built) {
    const water = buildWater(track, ground, SKY_PRESETS[0]);
    const levels = [...track.seaLevels.values()];
    for (const child of water.group.children) {
      const { geometry } = child as THREE.Mesh;
      const at = geometry.getAttribute('position');
      const level = levels.find((l) => [0, 1, at.count - 1].every((i) => Math.abs(at.getY(i) - l) < 0.001));
      if (level === undefined) continue;
      const rows = [];
      for (let i = 0; i < at.count; i += 2) {
        const s = geometry.getAttribute('uv').getY(i) * 40;
        const road = track.sampleAt(s);
        const out = [0, 1].map((c) => Math.hypot(at.getX(i + c) - road.x, at.getZ(i + c) - road.z));
        rows.push({ s, near: Math.min(...out), far: Math.max(...out), road: road.y });
      }
      const side = biomes.find((b) => b.kind === 'coast' && track.seaLevels.get(b.from) === level)!.side;
      yield { level, rows, side };
    }
  }

  it('never lies across the road', () => {
    // It ran on past the coast at one level while the road dropped away under it.
    let seas = 0;
    for (const one of lands()) {
      for (const { level, rows } of drawn(one)) {
        seas++;
        expect(rows.length * 8).toBeGreaterThan(300);
        for (const { s, road } of rows) expect(level, `${one.track.seed} at ${s} m`).toBeLessThan(road - 0.5);
      }
    }
    expect(seas).toBeGreaterThan(10);
  });

  it('ends at a shore, and not in the air', () => {
    let ends = 0;
    for (const one of lands()) {
      for (const { level, rows, side } of drawn(one)) {
        for (const { s, far, road } of [rows[0], rows[rows.length - 1]]) {
          if (s < 5 || s > one.track.length - 5) continue;
          ends++;
          for (let out = one.track.limitAt(s, side) + 0.5; out < Math.min(far, 200); out += 5) {
            expect(road + one.ground.heightAt(s, side * out), `${one.track.seed} at ${s} m, ${out} out`)
              .toBeGreaterThan(level);
          }
        }
      }
    }
    expect(ends).toBeGreaterThan(20);
  });
});

describe('what glitters on it', () => {
  it('is as bright as what is up there, and the moon is not the sun', () => {
    const { track, ground } = lands()[0];
    const [by, under] = ['highnoon', 'night'].map((key) => {
      const water = buildWater(track, ground, SKY_PRESETS.find((s) => s.key === key)!);
      const { sunColor } = (water.group.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms;
      return sunColor!.value as THREE.Color;
    });
    expect(under!.g).toBeLessThan(by!.g * 0.3);
    expect(under!.g).toBeGreaterThan(0);
  });
});

describe('when the hour changes', () => {
  /** Every colour and number it is drawn with, a list to a stretch of water. */
  const looks = (water: ReturnType<typeof buildWater>): string[] => water.group.children.map((child) => {
    const { uniforms } = (child as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material;
    return JSON.stringify(['zenith', 'horizon', 'haze', 'sunColor', 'sunDir', 'fogColor', 'fogDensity', 'deep'].map((k) => uniforms[k]!.value));
  });

  it('is what it would have been, had it been built then', () => {
    const [noon, night] = ['highnoon', 'night'].map((key) => SKY_PRESETS.find((s) => s.key === key)!);
    for (const { track, ground } of lands().slice(0, 3)) {
      const water = buildWater(track, ground, noon!);
      const before = looks(water);
      water.setSky(night!);
      expect(looks(water)).toEqual(looks(buildWater(track, ground, night!)));
      expect(looks(water)).not.toEqual(before);
      // And back again, with nothing left of the night in it.
      water.setSky(noon!);
      expect(looks(water)).toEqual(before);
    }
  });
});

describe('the mirror', () => {
  it('has haze, not black, where there is nothing to see', () => {
    // Half of the picture is under the water and never drawn. Ripples reach into
    // it all the same.
    const { track, ground } = lands()[0];
    const preset = SKY_PRESETS[0];
    const water = buildWater(track, ground, preset);
    expect(water.group.children.length).toBeGreaterThan(0);
    const clear = { colour: new THREE.Color(0x102030), alpha: 0.5 };
    const cleared: number[] = [];
    const renderer = {
      shadowMap: { autoUpdate: true },
      getRenderTarget: () => null,
      setRenderTarget() {},
      getClearColor: (out: THREE.Color) => out.copy(clear.colour),
      getClearAlpha: () => clear.alpha,
      setClearColor(colour: THREE.Color, alpha: number) {
        clear.colour.copy(colour);
        clear.alpha = alpha;
      },
      clear: () => cleared.push(clear.colour.getHex()),
      render: () => cleared.push(clear.colour.getHex()),
    } as unknown as THREE.WebGLRenderer;
    const camera = new THREE.PerspectiveCamera();
    water.prepare(renderer, new THREE.Scene(), camera);
    expect(cleared).toEqual([preset.haze, preset.haze]);
    // And everything else is cleared to what it was before.
    expect(clear.colour.getHex()).toBe(0x102030);
    expect(clear.alpha).toBe(0.5);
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
