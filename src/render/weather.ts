// What the sky is doing: which weather a race has, how it changes the light, the
// rain itself, and a wet road.
//
// Picked from the seed, like the hour, so everybody in a room rides through the
// same storm. It is only weather: nothing in the simulation knows it is raining.

import * as THREE from 'three';
import { behindThings } from './overlay';
import { makeRng } from '../sim/mathx';
import type { SkyPreset } from './palette';

export type WeatherKind = 'clear' | 'overcast' | 'rain' | 'storm' | 'fog';

interface Weather {
  /** Races out of a hundred. */
  odds: number;
  /** 0 dry to 1 streaming. */
  wet: number;
  /** How hard it is coming down, 0..1. */
  rain: number;
  thunder: boolean;
  /** What becomes of the hour's own light. */
  change: null | {
    photo: string;
    /** Compass bearing of the brightest part of that photograph. */
    bearing: number;
    /** Brightness of the sky, against the hour's own. */
    sky: number;
    sun: number;
    ambient: number;
    /** Added to the hour's fog, per metre, and the grey its colour is pulled to. */
    fog: number;
    grey: number;
    pull: number;
    night: number;
    exposure: number;
    mist: { density: number; lift: number; shafts: number; glow: number };
  };
}

export const WEATHERS: Record<WeatherKind, Weather> = {
  clear: { odds: 45, wet: 0, rain: 0, thunder: false, change: null },
  overcast: {
    odds: 13, wet: 0.12, rain: 0, thunder: false,
    change: {
      photo: 'overcast', bearing: 227.72, sky: 0.62, sun: 0.3, ambient: 1.6, fog: 0.0009, grey: 0x9aa3ae, pull: 0.75,
      night: 0.25, exposure: 1.25, mist: { density: 0.0016, lift: 22, shafts: 0.02, glow: 0.5 },
    },
  },
  rain: {
    odds: 19, wet: 1, rain: 0.65, thunder: false,
    change: {
      photo: 'overcast', bearing: 227.72, sky: 0.4, sun: 0.16, ambient: 1.45, fog: 0.0024, grey: 0x7f8993, pull: 0.85,
      night: 0.7, exposure: 1.42, mist: { density: 0.0042, lift: 26, shafts: 0.015, glow: 0.55 },
    },
  },
  storm: {
    odds: 11, wet: 1, rain: 1, thunder: true,
    change: {
      photo: 'storm', bearing: 166.52, sky: 0.2, sun: 0.09, ambient: 1.15, fog: 0.0034, grey: 0x4f5862, pull: 0.9,
      night: 1, exposure: 1.6, mist: { density: 0.0058, lift: 30, shafts: 0.01, glow: 0.5 },
    },
  },
  fog: {
    odds: 12, wet: 0.3, rain: 0, thunder: false,
    change: {
      photo: 'mist', bearing: 179.94, sky: 0.5, sun: 0.22, ambient: 1.6, fog: 0.0062, grey: 0xaab2b9, pull: 0.8,
      night: 0.75, exposure: 1.2, mist: { density: 0.013, lift: 9, shafts: 0.05, glow: 0.62 },
    },
  },
};

/** For looking at one on purpose: `?weather=storm`. */
function asked(): WeatherKind | null {
  if (typeof window === 'undefined') return null;
  const kind = new URLSearchParams(window.location.search).get('weather');
  return kind && kind in WEATHERS ? (kind as WeatherKind) : null;
}

export function pickWeather(seed: number): WeatherKind {
  const kind = asked();
  if (kind) return kind;
  // Its own stream: the hour is the seed's remainder, and sharing that would
  // give each hour only the one kind.
  let roll = makeRng((seed ^ 0x3ea7) >>> 0)() * 100;
  for (const [name, { odds }] of Object.entries(WEATHERS)) {
    roll -= odds;
    if (roll < 0) return name as WeatherKind;
  }
  return 'clear';
}

const blended = (a: number, b: number, t: number): number =>
  new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

/** The hour's light with this weather in front of it. */
export function underWeather(hour: SkyPreset, kind: WeatherKind): SkyPreset {
  const { change } = WEATHERS[kind];
  if (!change) return hour;
  // The hour still tells through the cloud: grey by day, violet at dusk.
  const dim = hour.key === 'highnoon' ? 1 : hour.key === 'goldenhour' ? 0.72 : 0.42;
  const grey = new THREE.Color(change.grey).multiplyScalar(dim).getHex();
  const fog = blended(hour.fog, grey, change.pull);
  return {
    ...hour,
    fog,
    haze: fog,
    horizon: blended(hour.horizon, grey, change.pull),
    zenith: blended(hour.zenith, grey, change.pull),
    ambient: blended(hour.ambient, 0xaab4c0, 0.6),
    ambientIntensity: hour.ambientIntensity * change.ambient * (0.6 + dim * 0.4),
    sun: blended(hour.sun, 0xdfe6ee, 0.7),
    sunIntensity: hour.sunIntensity * change.sun,
    fogDensity: hour.fogDensity + change.fog,
    exposure: hour.exposure * change.exposure,
    night: Math.max(hour.night, change.night),
    motes: hour.motes * 0.2,
    photo: { key: change.photo, sun: change.bearing, gain: change.sky * dim, disc: 0 },
    mist: change.mist,
    grade: {
      low: [hour.grade.low[0] - 0.006, hour.grade.low[1], hour.grade.low[2] + 0.008],
      high: [hour.grade.high[0] * 0.3, hour.grade.high[1] * 0.3, hour.grade.high[2] * 0.3 + 0.006],
    },
  };
}

// ---------------------------------------------------------------- wet road

export interface Soaking {
  /** How wet, 0..1. */
  wet: THREE.IUniform<number>;
  time: THREE.IUniform<number>;
  /** How hard it is raining into the puddles. */
  falling: THREE.IUniform<number>;
}

/**
 * Let a road get wet: darker all over, glossy where it is thin and mirror-smooth
 * where it lies in the hollows, with rings where drops land.
 *
 * How shiny each pixel is goes out in the alpha channel, which a solid surface
 * has no other use for. The reflections in post.ts read it from there.
 */
export function soak(material: THREE.MeshStandardMaterial, soaking: Soaking, patches: THREE.Texture): void {
  material.defines = { ...material.defines, SOAKED: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, soaking, { hollows: { value: patches } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSoaked;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSoaked = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vSoaked;
uniform sampler2D hollows;
uniform float wet;
uniform float time;
uniform float falling;
// Rings spreading from drops, one to a square, each on its own clock.
vec2 rings(vec2 at) {
  vec2 lean = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 grid = at * (k == 0 ? 3.1 : 4.7) + float(k) * 17.3;
    vec2 cell = floor(grid);
    vec3 dice = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
    vec2 off = fract(grid) - 0.3 - dice.xy * 0.4;
    float age = fract(time * 1.5 + dice.z);
    float d = length(off);
    float ring = sin((d - age * 0.5) * 48.0) * smoothstep(0.09, 0.0, abs(d - age * 0.5)) * (1.0 - age);
    lean += off / max(d, 0.02) * ring * step(dice.z, falling);
  }
  return lean;
}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
float hollow = texture2D(hollows, vSoaked / 23.0).r * 0.55 + texture2D(hollows, vSoaked.yx / 7.3).r * 0.45;
float puddle = smoothstep(0.60 - wet * 0.12, 0.70 - wet * 0.08, hollow) * smoothstep(0.35, 0.8, wet);
float shine = wet * (0.42 + 0.58 * puddle);
diffuseColor.rgb *= mix(1.0, 0.5, wet) * mix(1.0, 0.72, puddle);
roughnessFactor = mix(mix(roughnessFactor, 0.34, wet * 0.85), 0.05, puddle);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
normal = normalize(mix(normal, nonPerturbedNormal, clamp(wet * 0.55 + puddle, 0.0, 1.0)));
float closeBy = smoothstep(26.0, 4.0, vViewPosition.z);
if (falling > 0.0 && closeBy > 0.0) {
  vec2 ringed = rings(vSoaked) * closeBy * (0.25 + 0.75 * puddle);
  normal = normalize(normal + (viewMatrix * vec4(ringed.x, 0.0, ringed.y, 0.0)).xyz * 0.55);
}`)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 1.0 - shine;');
  };
}

// -------------------------------------------------------------------- rain

const DROPS = 14000;
const SPLASHES = 420;

const DROP_VERTEX = /* glsl */ `
  attribute vec4 seed;
  uniform vec3 eye;
  uniform vec3 eyeGoing;
  uniform float time;
  uniform vec3 wind;
  varying float vAlong;
  varying float vAcross;
  varying float vShow;
  const vec3 BOX = vec3(46.0, 24.0, 46.0);
  void main() {
    vec3 going = vec3(wind.x, -9.5 - seed.w * 3.0, wind.z);
    vec3 at = mod(seed.xyz * BOX + going * time - eye + BOX * 0.5, BOX) - BOX * 0.5 + eye;
    // Seen from a moving bike it does not come down, it comes at you: the streak
    // is what the drop does against the eye while the shutter is open.
    vec3 streak = (going - eyeGoing) * 0.017;
    vec3 toEye = normalize(eye - at);
    vec3 side = normalize(cross(streak, toEye)) * (0.0032 + 0.0014 * distance(eye, at) * 0.35);
    vec3 p = at + streak * (position.y - 0.5) + side * position.x * 2.0;
    vAlong = position.y;
    vAcross = position.x * 2.0;
    float away = distance(eye, at);
    vShow = smoothstep(0.7, 2.2, away) * smoothstep(23.0, 14.0, away) * (0.5 + 0.5 * seed.w);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const DROP_FRAGMENT = /* glsl */ `
  uniform vec3 tint;
  varying float vAlong;
  varying float vAcross;
  varying float vShow;
  void main() {
    // A drop is thinner than a pixel, and with several samples to a pixel this is
    // read off its edge as well as on it. Less than none is a black fleck.
    float a = max(0.0, 1.0 - vAcross * vAcross) * smoothstep(0.0, 0.25, vAlong) * smoothstep(1.0, 0.6, vAlong) * vShow;
    gl_FragColor = vec4(tint * a * 0.36, a * 0.12);
  }
`;

const SPLASH_VERTEX = /* glsl */ `
  attribute vec4 landed;
  varying vec2 vAt;
  varying float vAge;
  void main() {
    vAt = position.xy * 2.0;
    vAge = landed.w;
    vec4 seen = viewMatrix * vec4(landed.xyz, 1.0);
    float size = 0.05 + 0.13 * landed.w;
    seen.xy += vec2(position.x * size, (position.y + 0.42) * size * 0.8);
    gl_Position = projectionMatrix * seen;
  }
`;
const SPLASH_FRAGMENT = /* glsl */ `
  uniform vec3 tint;
  varying vec2 vAt;
  varying float vAge;
  void main() {
    // A little crown: an arc thrown up, thinning as it spreads.
    float r = length(vAt * vec2(1.0, 1.25) + vec2(0.0, 0.7));
    float a = smoothstep(0.22, 0.0, abs(r - 0.95)) * step(-0.8, vAt.y) * (1.0 - vAge) * 0.5;
    if (a < 0.01) discard;
    gl_FragColor = vec4(tint * a, a * 0.3);
  }
`;

const premultiplied = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/** Somewhere on the road near the rider for a drop to land. */
export type Landing = (out: THREE.Vector3) => void;

export class Rain {
  readonly group = new THREE.Group();
  private readonly drops: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly splashes: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly landed: THREE.InstancedBufferAttribute;
  private readonly tint = { value: new THREE.Color() };
  private readonly wasAt = new THREE.Vector3(Infinity, 0, 0);
  private readonly spot = new THREE.Vector3();
  private amount = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const strip = quad.clone().translate(0, 0.5, 0);
    const instanced = (from: THREE.BufferGeometry, count: number): THREE.InstancedBufferGeometry => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = from.index;
      geo.setAttribute('position', from.getAttribute('position'));
      geo.instanceCount = count;
      return geo;
    };
    const rng = makeRng(0x9a14);
    const drops = instanced(strip, DROPS);
    drops.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: DROPS * 4 }, () => rng()), 4));
    this.drops = new THREE.Mesh(drops, behindThings(new THREE.ShaderMaterial({
      vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT, side: THREE.DoubleSide, ...premultiplied,
      uniforms: {
        tint: this.tint, eye: { value: new THREE.Vector3() }, eyeGoing: { value: new THREE.Vector3() },
        time: { value: 0 }, wind: { value: new THREE.Vector3(2.2, 0, 1.1) },
      },
    })));

    const crowns = instanced(quad, SPLASHES);
    this.landed = new THREE.InstancedBufferAttribute(new Float32Array(SPLASHES * 4), 4);
    // All at different ages, or they beat like a drum.
    for (let i = 0; i < SPLASHES; i++) this.landed.setXYZW(i, 0, -9999, 0, rng());
    this.landed.setUsage(THREE.DynamicDrawUsage);
    crowns.setAttribute('landed', this.landed);
    this.splashes = new THREE.Mesh(crowns, behindThings(new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERTEX, fragmentShader: SPLASH_FRAGMENT, uniforms: { tint: this.tint }, ...premultiplied,
    })));
    for (const m of [this.drops, this.splashes]) {
      m.frustumCulled = false;
      m.renderOrder = 9;
      this.group.add(m);
    }
    this.group.visible = false;
  }

  set(amount: number, light: THREE.Color): void {
    this.amount = amount;
    this.group.visible = amount > 0;
    this.tint.value.copy(light);
    this.drops.geometry.instanceCount = Math.floor(DROPS * amount);
    this.splashes.geometry.instanceCount = Math.floor(SPLASHES * amount);
    this.drops.material.uniforms.wind!.value.set(1.6 + amount * 3, 0, 0.8 + amount * 1.5);
  }

  update(eye: THREE.Vector3, time: number, dt: number, land: Landing): void {
    if (this.amount <= 0) return;
    const { uniforms } = this.drops.material;
    const going = uniforms.eyeGoing!.value as THREE.Vector3;
    if (dt > 0 && eye.distanceTo(this.wasAt) < 12) going.subVectors(eye, this.wasAt).divideScalar(dt);
    this.wasAt.copy(eye);
    (uniforms.eye!.value as THREE.Vector3).copy(eye);
    uniforms.time!.value = time;

    const { array } = this.landed;
    for (let i = 0; i < this.splashes.geometry.instanceCount; i++) {
      const age = array[i * 4 + 3]! + dt * 5;
      if (age >= 1) {
        land(this.spot);
        this.spot.toArray(array, i * 4);
      }
      array[i * 4 + 3] = age % 1;
    }
    this.landed.needsUpdate = true;
  }

  dispose(): void {
    for (const m of [this.drops, this.splashes]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

// --------------------------------------------------------------- lightning

/** When the sky lights up, how much, and how long until you hear it. */
export class Lightning {
  /** 0 to 1, for everything the sky lights. */
  flash = 0;
  private next = 4;
  private since = 99;
  private strokes: number[] = [];

  /** Returns seconds until the thunder for a strike that has just happened, or null. */
  update(dt: number, active: boolean): number | null {
    this.since += dt;
    let heard: number | null = null;
    this.next -= active ? dt : 0;
    if (active && this.next <= 0) {
      this.next = 5 + Math.random() * 13;
      this.since = 0;
      // Two or three strokes down the same path, a tenth of a second apart.
      this.strokes = [0, 0.09 + Math.random() * 0.06, ...(Math.random() < 0.5 ? [0.26 + Math.random() * 0.1] : [])];
      heard = 0.6 + Math.random() * 3.5;
    }
    this.flash = 0;
    for (const at of this.strokes) {
      const age = this.since - at;
      if (age >= 0) this.flash = Math.max(this.flash, Math.exp(-age * 16));
    }
    if (this.flash < 0.004) this.flash = 0;
    return heard;
  }
}
