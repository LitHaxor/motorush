// The fourth hour: that it is dark, and that it is not too dark to ride in.

import { existsSync, statSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Forecast } from '../../src/forecast';
import { Glare, SPARKS } from '../../src/render/glare';
import type { Shining } from '../../src/render/headlamps';
import { pickSky, SKY_PRESETS, type SkyPreset } from '../../src/render/palette';
import { graded } from '../../src/render/post';
import { underWeather, WEATHERS, type WeatherKind } from '../../src/render/weather';
import { makeRng } from '../../src/sim/mathx';

const hour = (key: string): SkyPreset => SKY_PRESETS.find((s) => s.key === key)!;
const night = hour('night');
const dusk = hour('duskrun');
const KINDS = Object.keys(WEATHERS) as WeatherKind[];

const luma = (c: THREE.Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** How bright something lying on the ground comes out, 0 to 1, with no lamp anywhere near it. */
function shows(sky: SkyPreset, albedo: number): number {
  // Lit from no lower than view.ts will have it.
  const up = new THREE.Vector3(sky.sunDir[0], Math.max(sky.sunDir[1], 0.34), sky.sunDir[2]).normalize().y;
  const light = sky.sunIntensity * up * luma(new THREE.Color(sky.sun)) + sky.ambientIntensity * luma(new THREE.Color(sky.ambient));
  const grey = (albedo / Math.PI) * light * sky.exposure;
  return graded(grey, grey, grey)[1] + sky.grade.low[1];
}
const TARMAC = 0.06;
const PAINT = 0.62;
const CAR = 0.2;

describe('night', () => {
  it('comes round about one race in four, and at the same time for a whole room', () => {
    const rng = makeRng(77);
    const seeds = Array.from({ length: 4000 }, () => Math.floor(rng() * 0xffff));
    const share = seeds.filter((s) => pickSky(s).key === 'night').length / seeds.length;
    expect(share).toBeGreaterThan(0.21);
    expect(share).toBeLessThan(0.29);
    for (const seed of seeds.slice(0, 50)) expect(pickSky(seed)).toBe(pickSky(seed));
  });

  it('is not left out by whatever chooses the next race', () => {
    const forecast = new Forecast(null, makeRng(9));
    const hours = Array.from({ length: 400 }, () => pickSky(forecast.next()).key);
    expect(hours.filter((h) => h === 'night').length / hours.length).toBeGreaterThan(0.18);
    expect(hours.some((h, i) => i > 0 && h === hours[i - 1])).toBe(false);
  });

  it('is darker than dusk, on the ground and overhead, whatever the weather', () => {
    for (const kind of KINDS) {
      const [late, early] = [underWeather(night, kind), underWeather(dusk, kind)];
      for (const albedo of [CAR, PAINT]) expect(shows(late, albedo), kind).toBeLessThan(shows(early, albedo));
      const overhead = (s: SkyPreset): number => s.exposure * luma(new THREE.Color(s.zenith));
      expect(overhead(late), kind).toBeLessThan(overhead(early) * 0.8);
      expect(late.photo.gain * late.exposure, kind).toBeLessThan(early.photo.gain * early.exposure * 0.6);
    }
  });

  it('is blue, whatever is in front of the moon', () => {
    for (const kind of KINDS) {
      const { fog, ambient } = underWeather(night, kind);
      for (const c of [new THREE.Color(fog), new THREE.Color(ambient)]) expect(c.b, kind).toBeGreaterThan(c.r * 1.3);
    }
  });

  it('can be ridden with no lamp in sight: the lines stand out from the road, and neither is lost', () => {
    for (const kind of KINDS) {
      const sky = underWeather(night, kind);
      expect(shows(sky, PAINT), kind).toBeGreaterThan(0.12);
      expect(shows(sky, PAINT), kind).toBeGreaterThan(shows(sky, TARMAC) * 2.5);
      expect(shows(sky, CAR), kind).toBeGreaterThan(0.03);
    }
  });

  it('has every lamp lit, and headlights that do more than at any other hour', () => {
    for (const kind of KINDS) {
      const sky = underWeather(night, kind);
      expect(sky.night).toBe(1);
      for (const other of SKY_PRESETS) if (other !== night) expect(sky.headlights).toBeGreaterThan(other.headlights * 2);
    }
  });

  it('is the only one with a moon, which only shows when nothing is in front of it', () => {
    for (const sky of SKY_PRESETS) expect(sky.moon > 0).toBe(sky === night);
    for (const kind of KINDS) expect(underWeather(night, kind).photo.disc > 0, kind).toBe(kind === 'clear');
    // High enough to clear a hill, low enough to be in the picture.
    const up = THREE.MathUtils.radToDeg(Math.asin(new THREE.Vector3(...night.sunDir).normalize().y));
    expect(up).toBeGreaterThan(9);
    expect(up).toBeLessThan(24);
  });

  it('keeps to itself: the other hours are finished as they were', () => {
    for (const sky of SKY_PRESETS) if (sky !== night) expect(sky.grade.drain ?? 0).toBe(0);
    for (const kind of KINDS) expect(underWeather(night, kind).grade.drain).toBe(night.grade.drain);
  });
});

describe('the photographs of the sky', () => {
  it('are there, one for each hour, and none of them is a long wait', () => {
    for (const { photo } of SKY_PRESETS) {
      const file = new URL(`../../public/sky/${photo.key}.webp`, import.meta.url);
      expect(existsSync(file), photo.key).toBe(true);
      expect(statSync(file).size, photo.key).toBeLessThan(300 * 1024);
    }
  });
});

describe('a lamp pointed at you', () => {
  /** A car or a bike at `z`, pointing up the road or back down it at us. */
  const at = (z: number, coming: boolean, half = 0.6): Shining => ({
    frame: new THREE.Matrix4().makeRotationY(coming ? Math.PI : 0).setPosition(3, 0, z),
    spots: { head: new THREE.Vector3(0, 0.7, -2), half, tail: new THREE.Vector3(0, 0.8, 2) },
    size: new THREE.Vector3(0.9, 1.5, 2.2),
    power: 1,
    brake: 0,
  });
  const me = at(-5, false, 0);
  const eye = new THREE.Vector3(0, 2, 0);
  const lit = (): Glare => {
    const glare = new Glare();
    glare.setLight(1, 0.0014);
    return glare;
  };
  const tint = (glare: Glare, i: number): THREE.Vector3 =>
    new THREE.Vector3().fromBufferAttribute(glare.mesh.geometry.getAttribute('tint'), i);

  it('is a pair of white sparks coming and a pair of red ones going', () => {
    const glare = lit();
    glare.update([me, at(-120, true), at(-90, false)], eye);
    expect(glare.count).toBe(4);
    const [white, red] = [tint(glare, 0), tint(glare, 2)];
    expect(white.z).toBeGreaterThan(white.x * 0.6);
    expect(red.y).toBeLessThan(red.x * 0.2);
    // At the front of the one that is coming and the back of the one that is not.
    const spark = glare.mesh.geometry.getAttribute('spark');
    expect(spark.getZ(0)).toBeCloseTo(-118);
    expect(spark.getZ(2)).toBeCloseTo(-88);
  });

  it('is one to a bike, brighter when it brakes, and none of your own', () => {
    const glare = lit();
    glare.update([me], eye);
    expect(glare.count).toBe(0);
    glare.update([me, at(-40, false, 0)], eye);
    expect(glare.count).toBe(1);
    const cruising = tint(glare, 0).x;
    glare.update([me, { ...at(-40, false, 0), brake: 1 }], eye);
    expect(tint(glare, 0).x).toBeGreaterThan(cruising * 2);
  });

  it('costs nothing by day, and has a limit by night', () => {
    const road = [me, ...Array.from({ length: 60 }, (_, i) => at(-20 - i * 5, i % 2 > 0))];
    const glare = new Glare();
    glare.setLight(0, 0.0012);
    glare.update(road, eye);
    expect(glare.mesh.visible).toBe(false);
    glare.setLight(1, 0.0012);
    glare.update(road, eye);
    expect(glare.count).toBe(SPARKS);
  });
});
