import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SKY_PRESETS } from '../../src/render/palette';
import { Rain, soak, underWeather, WEATHERS, type WeatherKind } from '../../src/render/weather';
import { weatherOf } from '../../src/sim/weather';

describe('the weather', () => {
  it('is the same for everybody in a room', () => {
    for (let seed = 0; seed < 50; seed++) expect(weatherOf(seed)).toBe(weatherOf(seed));
  });

  it('is fair more often than not, and everything else in its turn', () => {
    const counts: Record<string, number> = {};
    for (let i = 0; i < 4000; i++) {
      const kind = weatherOf(Math.imul(i + 1, 2654435761) >>> 1);
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    for (const kind of Object.keys(WEATHERS)) expect(counts[kind], kind).toBeGreaterThan(200);
    expect(counts.clear).toBeGreaterThan(1800);
    expect(counts.clear).toBeLessThan(2400);
  });

  it('turns up at every hour, not one kind to each', () => {
    for (let hour = 0; hour < SKY_PRESETS.length; hour++) {
      const seen = new Set<WeatherKind>();
      for (let seed = hour; seed < 600; seed += SKY_PRESETS.length) seen.add(weatherOf(seed));
      expect(seen.size).toBe(Object.keys(WEATHERS).length);
    }
  });

  it('dims the sun, shortens the view, and never goes black', () => {
    for (const hour of SKY_PRESETS) {
      for (const kind of ['overcast', 'rain', 'storm', 'fog'] as const) {
        const sky = underWeather(hour, kind);
        expect(sky.sunIntensity).toBeLessThan(hour.sunIntensity * 0.5);
        expect(sky.fogDensity).toBeGreaterThan(hour.fogDensity);
        expect(sky.ambientIntensity).toBeGreaterThan(0.4);
      }
      // You have to be able to see a car in time to miss it: a good three
      // seconds flat out, by which 3% of it still shows through.
      const { fogDensity } = underWeather(hour, 'fog');
      expect(Math.exp(-((fogDensity * 220) ** 2))).toBeGreaterThan(0.03);
    }
  });

  it('leaves a clear day exactly as it was', () => {
    for (const hour of SKY_PRESETS) expect(underWeather(hour, 'clear')).toEqual(hour);
  });
});

describe('a drop of rain', () => {
  it('never takes light away, even read from off its own edge', () => {
    // With several samples to a pixel, `vAcross` is worked out at the middle of a
    // pixel the drop only clips: well past the 1 it reaches at its edge.
    const [drops] = new Rain().group.children as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
    const falloff = /float a = (.*?) \* smoothstep/.exec(drops!.material.fragmentShader)![1]!;
    const at = new Function('vAcross', 'max', `return ${falloff}`) as (across: number, max: typeof Math.max) => number;
    for (let across = -4; across <= 4; across += 0.25) expect(at(across, Math.max)).toBeGreaterThanOrEqual(0);
    expect(at(0, Math.max)).toBe(1);
  });
});

describe('a wet road', () => {
  it('hooks into the shader three really ships, and says how wet each pixel is', () => {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const shader = { vertexShader, fragmentShader, uniforms: {} as Record<string, THREE.IUniform> };
    const material = new THREE.MeshStandardMaterial();
    soak(material, { wet: { value: 1 }, time: { value: 0 }, falling: { value: 1 } }, new THREE.Texture());
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('gl_FragColor.a = 1.0 - shine');
    expect(shader.fragmentShader).toContain('roughnessFactor = mix(');
    expect(shader.vertexShader).toContain('vSoaked = ');
  });
});
