// Sky dome. A single inverted sphere with a gradient + sun + cheap procedural
// cloud band, parented to the camera so it never gets closer.

import * as THREE from 'three';
import type { SkyPreset } from './palette';
import { download, HASTY, openImage } from './download';

const VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uHaze;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uCloudColor;
  uniform float uCloudAmount;
  uniform float uTime;
  #ifdef PHOTOGRAPHED
    uniform sampler2D uPhoto;
    uniform float uTurn;
    uniform float uGain;
    uniform float uDisc;
    uniform float uFlash;
  #endif

  // Cheap value noise - enough for a soft cloud band, no texture needed.
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.02; a *= 0.5; }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -1.0, 1.0);

    #ifdef PHOTOGRAPHED
      // Stored as the square root over a range of eight, from ten degrees below
      // the horizon to straight up, and turned so its sun is where ours is.
      vec2 at = vec2(atan(dir.z, dir.x) / 6.2831853 + uTurn, (asin(h) + 0.17453) / 1.74533);
      vec3 photo = texture2D(uPhoto, vec2(fract(at.x), max(at.y, 0.004))).rgb;
      vec3 seen = photo * photo * 8.0 * uGain;
      // The land ends in fog, and the sky has to start in the same colour.
      seen = mix(uHaze, seen, smoothstep(-0.03, 0.055, h));
      float toSun = max(dot(dir, normalize(uSunDir)), 0.0);
      seen += uSunColor * pow(toSun, 2600.0) * 26.0 * uDisc;
      gl_FragColor = vec4(seen * (1.0 + uFlash * 5.0) + uFlash * vec3(0.35, 0.4, 0.55), 1.0);
      return;
    #endif

    // Vertical gradient: haze at the horizon easing up into the zenith.
    float t = pow(clamp(h * 1.15 + 0.08, 0.0, 1.0), 0.62);
    vec3 col = mix(uHorizon, uZenith, t);
    col = mix(uHaze, col, smoothstep(-0.02, 0.28, h));

    // Sun disc + broad glow.
    float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
    col += uSunColor * pow(sunDot, 480.0) * 6.0;
    col += uSunColor * pow(sunDot, 7.0) * 0.32;

    // Clouds drift slowly across the upper hemisphere.
    if (h > 0.02) {
      vec2 uv = dir.xz / max(dir.y, 0.12) * 0.55 + vec2(uTime * 0.004, uTime * 0.002);
      float c = fbm(uv * 1.6);
      c = smoothstep(0.52, 0.86, c) * uCloudAmount * smoothstep(0.02, 0.3, h);
      col = mix(col, uCloudColor, c);
    }

    // Linear HDR out: OutputPass applies tone mapping and colour space.
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface SkyHandle {
  mesh: THREE.Mesh;
  /** `flash` is lightning, 0..1. */
  update(time: number, flash?: number): void;
  dispose(): void;
}

/** Photographs of real skies by preset key; see tools/bake/sky.mjs. */
export type SkyPhotos = Map<string, THREE.Texture>;

export async function loadSkies(keys: readonly string[]): Promise<SkyPhotos> {
  const photos: SkyPhotos = new Map();
  await Promise.all(keys.map(async (key) => {
    try {
      const photo = new THREE.Texture(await openImage(await download(`/sky/${key}.webp`, HASTY)));
      photo.needsUpdate = true;
      photo.colorSpace = THREE.NoColorSpace;
      photo.wrapS = THREE.RepeatWrapping;
      // No smaller copies: they would show a seam where the picture meets itself.
      photo.generateMipmaps = false;
      photo.minFilter = THREE.LinearFilter;
      photos.set(key, photo);
    } catch (err) {
      console.warn(`[motorush] no photograph of the ${key} sky, using the painted one`, err);
    }
  }));
  return photos;
}

export function createSky(preset: SkyPreset, photo: THREE.Texture | null = null, radius = 4000): SkyHandle {
  const uniforms = {
    uZenith: { value: new THREE.Color(preset.zenith) },
    uHorizon: { value: new THREE.Color(preset.horizon) },
    uHaze: { value: new THREE.Color(preset.haze) },
    uSunColor: { value: new THREE.Color(preset.sun) },
    uSunDir: { value: new THREE.Vector3(...preset.sunDir).normalize() },
    uCloudColor: { value: new THREE.Color(preset.cloud) },
    uCloudAmount: { value: preset.cloudAmount },
    uTime: { value: 0 },
    uPhoto: { value: photo },
    uGain: { value: preset.photo.gain },
    uDisc: { value: preset.photo.disc },
    uFlash: { value: 0 },
    uTurn: {
      value: preset.photo.sun / 360 - Math.atan2(preset.sunDir[2], preset.sunDir[0]) / (Math.PI * 2),
    },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    defines: photo ? { PHOTOGRAPHED: '' } : {},
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 20), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = 'sky';

  return {
    mesh,
    update(time: number, flash = 0) {
      uniforms.uTime.value = time;
      uniforms.uFlash.value = flash;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

/** The part of three's PMREMGenerator this needs. */
interface Photographer {
  fromScene(scene: THREE.Scene, blur: number, near: number, far: number): THREE.WebGLRenderTarget;
}

/**
 * The sky as a light: what everything that is not in the sun is lit by, and what
 * wet and polished things show.
 *
 * Taken again whenever the hour or the weather changes, with the ground in the
 * bottom half, since what faces down does not see sky, and without the sun's own
 * disc, which has a light to itself and would be counted twice.
 */
export function photographSky(camera: Photographer, sky: SkyHandle, preset: SkyPreset): THREE.WebGLRenderTarget {
  const { uDisc } = (sky.mesh.material as THREE.ShaderMaterial).uniforms;
  const { radius } = (sky.mesh.geometry as THREE.SphereGeometry).parameters;
  const dome = new THREE.Mesh(sky.mesh.geometry, sky.mesh.material);
  dome.name = 'sky';
  dome.frustumCulled = false;
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(radius * 0.9, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: preset.hemiGround, toneMapped: false, fog: false }),
  );
  ground.position.y = -30;
  const scene = new THREE.Scene().add(dome, ground);
  const disc = uDisc!.value as number;
  uDisc!.value = 0;
  try {
    return camera.fromScene(scene, 0, 0.1, radius * 2);
  } finally {
    uDisc!.value = disc;
    ground.geometry.dispose();
    ground.material.dispose();
  }
}
