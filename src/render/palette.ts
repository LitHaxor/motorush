// Time-of-day presets. Each race picks one from its seed, so the same seed
// always looks the same.

import * as THREE from 'three';

export interface SkyPreset {
  key: string;
  label: string;
  zenith: number;
  horizon: number;
  haze: number;
  sun: number;
  sunDir: [number, number, number];
  fog: number;
  fogDensity: number;
  ambient: number;
  ambientIntensity: number;
  hemiGround: number;
  sunIntensity: number;
  exposure: number;
  grass: string;
  grassAccent: string;
  cloud: number;
  cloudAmount: number;
  /**
   * Which photographed sky, the compass bearing of the sun in it, how bright to
   * show it, and how much of our own sun to draw over it.
   */
  photo: { key: string; sun: number; gain: number; disc: number };
  /** How far the lamps are lit, 0 by day to 1. */
  night: number;
  /** How bright the dust in the air shows. */
  motes: number;
  /** Mist lying over the ground, and the shafts the sun makes in it. */
  mist: { density: number; lift: number; shafts: number; glow: number };
  /** Added to the shadows and to the highlights when the picture is finished. */
  grade: { low: [number, number, number]; high: [number, number, number] };
}

export const SKY_PRESETS: SkyPreset[] = [
  {
    key: 'goldenhour',
    label: 'GOLDEN HOUR',
    // Sun still above the rim: the rock is lit rather than silhouetted, and
    // the shadows already carry the violet that takes over at dusk.
    zenith: 0x2b3a78,
    horizon: 0xf2a049,
    haze: 0xd3ac8c,
    sun: 0xffd49a,
    sunDir: [-0.55, 0.122, -0.8],
    fog: 0xc7a184,
    fogDensity: 0.0016,
    ambient: 0x6a6aa4,
    ambientIntensity: 0.55,
    hemiGround: 0x5a3a2e,
    sunIntensity: 2.7,
    exposure: 1.4,
    grass: '#6b6238',
    grassAccent: '#4f4a29',
    cloud: 0xffcfa0,
    cloudAmount: 0.45,
    photo: { key: 'goldenhour', sun: 219.04, gain: 0.5, disc: 1 },
    night: 0.4,
    motes: 1.6,
    mist: { density: 0.0032, lift: 13, shafts: 0.17, glow: 0.3 },
    grade: { low: [-0.004, 0.004, 0.018], high: [0.03, 0.012, -0.022] },
  },
  {
    key: 'highnoon',
    label: 'HIGH NOON',
    // Same canyon at the top of the day. Warmer ground than a temperate
    // midday, so it still reads as red rock country rather than a meadow.
    zenith: 0x2166cc,
    horizon: 0xb8d2e8,
    haze: 0xb9c1cf,
    sun: 0xfff4de,
    sunDir: [0.3, 0.627, -0.48],
    fog: 0xb4bcc8,
    // Light fog only: the reference has a long, clear view down the canyon.
    fogDensity: 0.0012,
    ambient: 0x9cbde0,
    ambientIntensity: 0.78,
    hemiGround: 0x6b4a33,
    sunIntensity: 3.1,
    exposure: 1.62,
    grass: '#6e7540',
    grassAccent: '#555c31',
    cloud: 0xffffff,
    cloudAmount: 0.55,
    photo: { key: 'highnoon', sun: 214.21, gain: 0.95, disc: 1 },
    night: 0,
    motes: 0.35,
    mist: { density: 0.0011, lift: 18, shafts: 0.22, glow: 0.35 },
    grade: { low: [-0.006, 0.002, 0.012], high: [0.012, 0.006, -0.008] },
  },
  {
    key: 'duskrun',
    label: 'CANYON DUSK',
    // Sampled off the splash painting: indigo overhead, a violet band through
    // the middle, and a narrow gold burn sitting right on the horizon. The
    // warm key against cool fill is what makes the rock read as red rock.
    // Band order matters: the shader lays `haze` right on the horizon, fades
    // up into `horizon`, then into `zenith`. Gold has to be the haze or the
    // whole lower sky goes warm and the indigo never shows.
    zenith: 0x24265c,
    horizon: 0x8a5a8e,
    haze: 0x9c7f88,
    sun: 0xffc27a,
    sunDir: [0.62, 0.036, -0.78],
    fog: 0x8f747f,
    // Clear enough to see the far canyon walls, which the old heavy fog ate.
    fogDensity: 0.0015,
    ambient: 0x5a5a96,
    ambientIntensity: 0.62,
    hemiGround: 0x3d2a34,
    sunIntensity: 2.5,
    exposure: 1.5,
    grass: '#5a5236',
    grassAccent: '#423c28',
    cloud: 0xa886b4,
    cloudAmount: 0.5,
    photo: { key: 'duskrun', sun: 229.19, gain: 0.36, disc: 1 },
    night: 1,
    motes: 1.1,
    mist: { density: 0.0036, lift: 10, shafts: 0.17, glow: 0.32 },
    grade: { low: [0.0, -0.004, 0.026], high: [0.034, 0.01, -0.02] },
  },
];

export function pickSky(seed: number): SkyPreset {
  return SKY_PRESETS[Math.abs(seed) % SKY_PRESETS.length];
}

/** The bright daylight look, used as the default. */
export const DEFAULT_SKY = SKY_PRESETS.find((s) => s.key === 'highnoon') ?? SKY_PRESETS[0];

export const sunVector = (p: SkyPreset): THREE.Vector3 =>
  new THREE.Vector3(...p.sunDir).normalize();
