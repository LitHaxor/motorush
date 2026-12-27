// Lakes, the sea and the flooded paddies.
//
// Still water is mostly a mirror, so the nearest lake or stretch of sea gets a
// real one: the scene drawn a second time from below the surface, at a fraction
// of the size, and only while there is water close enough to see it in. The
// ripples are two copies of one baked texture sliding over each other.

import * as THREE from 'three';
import { makeNoise } from '../sim/noise';
import type { Track } from '../sim/track';
import { PADDY, paddyLevel, ROW, type Ground } from './ground';
import type { SkyPreset } from './palette';
import { ribbonGeometry } from './roadmesh';

/** Things too small, too many or too near the road to be worth reflecting. */
export const UNREFLECTED = 1;
export function hideFromMirror(root: THREE.Object3D): void {
  root.traverse((o) => o.layers.set(UNREFLECTED));
}

/** Past this the mirror is not drawn and the water reflects plain sky. */
const MIRROR_REACH = 240;
const MIRROR_SIZE = [768, 432] as const;

/** One tile of ripples: which way the surface leans, and up. */
export function bakeRipples(size: number): Uint8Array<ArrayBuffer> {
  const layers = [4, 9, 17, 34].map((cells, i) => ({
    cells, noise: makeNoise(0x3a7e + i, cells), amp: [1, 0.55, 0.3, 0.16][i]!,
  }));
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (const { cells, noise, amp } of layers) {
        height[y * size + x]! += amp * noise.at((x / size) * cells, (y / size) * cells);
      }
    }
  }
  const px = new Uint8Array(size * size * 4);
  const n = new THREE.Vector3();
  const at = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const steep = size / 14;
      n.set((at(x - 1, y) - at(x + 1, y)) * steep, (at(x, y - 1) - at(x, y + 1)) * steep, 1).normalize();
      px.set([n.x, n.y, n.z, 1].map((v) => Math.round((v * 0.5 + 0.5) * 255)), (y * size + x) * 4);
    }
  }
  return px;
}

const reflected = new THREE.Vector3();
const target = new THREE.Vector3();
const facing = new THREE.Vector3();
const plane = new THREE.Plane();
const clip = new THREE.Vector4();
const q = new THREE.Vector4();

/**
 * Point `mirror` at what a level surface shows `camera`, with everything below
 * the surface cut off, and return the matrix that finds a point on the water in
 * the picture it takes.
 */
export function mirrorCamera(
  camera: THREE.PerspectiveCamera, level: number, mirror: THREE.PerspectiveCamera,
  out = new THREE.Matrix4(),
): THREE.Matrix4 {
  reflected.setFromMatrixPosition(camera.matrixWorld);
  camera.getWorldDirection(facing);
  target.copy(reflected).add(facing);
  reflected.y = 2 * level - reflected.y;
  target.y = 2 * level - target.y;
  mirror.position.copy(reflected);
  mirror.up.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
  mirror.up.y *= -1;
  mirror.up.negate();
  mirror.lookAt(target);
  mirror.near = camera.near;
  mirror.far = camera.far;
  mirror.updateMatrixWorld();
  mirror.projectionMatrix.copy(camera.projectionMatrix);

  out.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  out.multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);

  // Tilt the near plane onto the surface (Lengyel's oblique clipping), or the
  // lake bed gets into the picture.
  plane.set(new THREE.Vector3(0, 1, 0), -level).applyMatrix4(mirror.matrixWorldInverse);
  clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
  const e = mirror.projectionMatrix.elements;
  q.set((Math.sign(clip.x) + e[8]!) / e[0]!, (Math.sign(clip.y) + e[9]!) / e[5]!, -1, (1 + e[10]!) / e[14]!);
  clip.multiplyScalar(2 / clip.dot(q));
  e[2] = clip.x;
  e[6] = clip.y;
  e[10] = clip.z + 1;
  e[14] = clip.w;
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  return out;
}

const VERTEX = /* glsl */ `
  uniform mat4 lookup;
  varying vec3 vAt;
  varying vec4 vMirror;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vAt = world.xyz;
    vMirror = lookup * world;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D ripples;
  uniform sampler2D mirror;
  uniform float mirrored;
  uniform float time;
  uniform float chop;
  uniform vec3 deep;
  uniform vec3 zenith;
  uniform vec3 horizon;
  uniform vec3 haze;
  uniform vec3 sunColor;
  uniform vec3 sunDir;
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vAt;
  varying vec4 vMirror;

  void main() {
    vec3 toEye = cameraPosition - vAt;
    float away = length(toEye);
    toEye /= away;

    // Small ripples going one way and a slower swell going another.
    vec2 lean = (texture2D(ripples, vAt.xz / 7.0 + time * vec2(0.031, 0.019)).xy - 0.5)
      + (texture2D(ripples, vAt.zx / 19.0 - time * vec2(0.012, 0.017)).xy - 0.5) * 1.3
      + (texture2D(ripples, vAt.xz / 61.0 + time * vec2(-0.004, 0.006)).xy - 0.5);
    // Far off they are smaller than a pixel. Left in, they are only sparkle.
    lean *= chop / (1.0 + away * 0.02);
    vec3 normal = normalize(vec3(lean.x, 1.0, lean.y));

    vec3 bounce = reflect(-toEye, normal);
    bounce.y = abs(bounce.y);
    float up = pow(clamp(bounce.y * 1.15 + 0.08, 0.0, 1.0), 0.62);
    vec3 sky = mix(haze, mix(horizon, zenith, up), smoothstep(-0.02, 0.28, bounce.y));
    float sun = max(dot(bounce, sunDir), 0.0);
    sky += sunColor * pow(sun, 7.0) * 0.32;

    vec2 at = vMirror.xy / vMirror.w + lean * vec2(0.3, 0.5);
    // The picture has edges and ripples reach past them.
    vec2 inset = min(at, 1.0 - at);
    float inside = smoothstep(0.0, 0.04, min(inset.x, inset.y));
    vec3 shown = mix(sky, texture2D(mirror, clamp(at, 0.002, 0.998)).rgb, mirrored * inside);

    // Looked straight down on, water is dark and clear; looked across, a mirror.
    float glance = 0.03 + 0.97 * pow(1.0 - max(dot(normal, toEye), 0.0), 4.0);
    vec3 colour = mix(deep, shown, clamp(glance * 1.15, 0.0, 0.96));
    colour += sunColor * (pow(sun, 900.0) * 14.0 + pow(sun, 120.0) * 0.7);

    float fogged = 1.0 - exp(-fogDensity * fogDensity * away * away);
    gl_FragColor = vec4(mix(colour, fogColor, fogged), 1.0);
  }
`;

interface Body {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  /** Height of the surface, or null for paddies, which step down a slope. */
  level: number | null;
}

export interface Water {
  group: THREE.Group;
  update(time: number): void;
  /** Draw the mirror for the nearest water, if any is near. Before the frame. */
  reflect(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setMirror(on: boolean): void;
  /** The same water at another hour, or in other weather. */
  setSky(preset: SkyPreset): void;
  /** Draw the mirror once whether or not there is water in view. */
  prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
}

export function buildWater(track: Track, ground: Ground, preset: SkyPreset): Water {
  const group = new THREE.Group();
  group.name = 'water';

  const size = 256;
  const ripples = new THREE.DataTexture(bakeRipples(size), size, size);
  ripples.wrapS = THREE.RepeatWrapping;
  ripples.wrapT = THREE.RepeatWrapping;
  ripples.magFilter = THREE.LinearFilter;
  ripples.minFilter = THREE.LinearMipmapLinearFilter;
  ripples.generateMipmaps = true;
  ripples.anisotropy = 4;
  ripples.needsUpdate = true;

  const picture = new THREE.WebGLRenderTarget(MIRROR_SIZE[0], MIRROR_SIZE[1], { type: THREE.HalfFloatType });
  const lookup = { value: new THREE.Matrix4() };
  const time = { value: 0 };
  const shared = {
    ripples: { value: ripples },
    mirror: { value: picture.texture },
    lookup,
    time,
    zenith: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    haze: { value: new THREE.Color() },
    sunColor: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3() },
    fogColor: { value: new THREE.Color() },
    fogDensity: { value: 0 },
  };
  /** What each stretch of it is made of, and how much of the horizon is in that. */
  const deeps: { deep: THREE.Color; own: number; share: number }[] = [];
  const setSky = (sky: SkyPreset): void => {
    shared.zenith.value.set(sky.zenith);
    shared.horizon.value.set(sky.horizon);
    shared.haze.value.set(sky.haze);
    // What glitters is as bright as whatever is up there, and the moon is not the sun.
    shared.sunColor.value.set(sky.sun).multiplyScalar(sky.moon ? sky.sunIntensity * 0.4 : 1);
    shared.sunDir.value.set(...sky.sunDir).normalize();
    shared.fogColor.value.set(sky.fog);
    shared.fogDensity.value = sky.fogDensity;
    for (const { deep, own, share } of deeps) deep.set(own).lerp(shared.horizon.value, share).multiplyScalar(0.5);
  };

  const bodies: Body[] = [];
  const add = (geometry: THREE.BufferGeometry, level: number | null, deep: THREE.Color, chop: number) => {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...shared, mirrored: { value: 0 }, deep: { value: deep }, chop: { value: chop } },
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.layers.set(UNREFLECTED);
    group.add(mesh);
    bodies.push({ mesh, material, level });
  };
  /** Out to `far`, or as far as this side of the road goes if that is nearer. */
  const strip = (side: number, near: number, far: number) =>
    (side < 0 ? [far, near] : [near, far]).map((d, u) => ({
      lateral: (s: number) => side * Math.min(d, track.ownGround(s, side) + 0.4), u,
    }));
  /** Level water, whatever the road beside it does. */
  const flat = (level: number) => (s: number): number => level - track.sampleAt(s).y;
  const tinted = (own: number, share: number): THREE.Color => {
    const deep = new THREE.Color();
    deeps.push({ deep, own, share });
    return deep;
  };

  for (const { from, to, side, level } of ground.seas) {
    add(ribbonGeometry(track, strip(side, 14, 420), 40, flat(level), 8, from, to),
      level, tinted(0x0b4a63, 0.12), 0.7);
  }
  for (const paddy of ground.paddies) {
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < PADDY.tiers; tier++) {
        const near = PADDY.near + tier * PADDY.wide;
        const bands = strip(side, near + 1.2, near + PADDY.wide - 1.2).map(({ lateral, u }) => ({
          u, lateral: (s: number) => lateral(s) + side * track.medianAt(s),
        }));
        // Row for row with the land under it, so it steps down where that does,
        // under the bund between one field and the next.
        add(ribbonGeometry(
          track, bands, 30, (s) => paddyLevel(paddy, s) - track.sampleAt(s).y - tier * PADDY.drop - PADDY.water,
          ROW, paddy.from, paddy.to,
        ), null, tinted(0x4b5a2e, 0.1), 0.12);
      }
    }
  }
  for (const lake of ground.lakes) {
    const pad = lake.half * 0.12;
    add(
      ribbonGeometry(
        track, strip(lake.side, lake.near - 4, lake.far + 6), 40, flat(lake.level), 8,
        lake.s - lake.half - pad, lake.s + lake.half + pad,
      ),
      lake.level, tinted(0x123c3a, 0.1), 0.2,
    );
  }

  // Rivers, from one far bank to the other and on under the deck. They are a long
  // way down and mostly behind a parapet, so they reflect the sky and nothing else:
  // a mirror would be a second look at the whole scene for something few would see.
  for (const b of track.bridges) {
    const half = (b.to - b.from) / 2 + 95;
    const wide = 262;
    add(
      ribbonGeometry(
        track, [-wide, -90, 90, wide].map((lateral, u) => ({ lateral, u })), 40, flat(b.water), 24,
        Math.max(0, b.feature.at - half), Math.min(track.length, b.feature.at + half),
      ),
      null, tinted(0x1d4238, 0.12), 0.24,
    );
  }

  setSky(preset);

  const camera = new THREE.PerspectiveCamera();
  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const wasClear = new THREE.Color();
  let enabled = true;

  const photograph = (
    renderer: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera, level: number,
  ): void => {
    mirrorCamera(main, level, camera, lookup.value);
    camera.layers.mask = main.layers.mask & ~(1 << UNREFLECTED);
    const before = renderer.getRenderTarget();
    const shadows = renderer.shadowMap.autoUpdate;
    // The shadows are the same ones; there is no call to draw them again.
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(picture);
    // Everything under the surface is cut off, which leaves the bottom half of the
    // picture empty, and near the horizon the ripples reach down into it. Left
    // black it came up as black blotches; what is really there is haze.
    renderer.getClearColor(wasClear);
    const wasAlpha = renderer.getClearAlpha();
    renderer.setClearColor(shared.haze.value, 1);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(before);
    renderer.setClearColor(wasClear, wasAlpha);
    renderer.shadowMap.autoUpdate = shadows;
  };

  return {
    group,
    update(now) {
      time.value = now;
    },
    setMirror(on) {
      enabled = on;
    },
    setSky,
    reflect(renderer, scene, main) {
      let nearest: Body | null = null;
      let closest = MIRROR_REACH;
      frustum.setFromProjectionMatrix(view.multiplyMatrices(main.projectionMatrix, main.matrixWorldInverse));
      for (const body of bodies) {
        body.material.uniforms.mirrored!.value = 0;
        if (!enabled || body.level === null || main.position.y <= body.level) continue;
        const sphere = body.mesh.geometry.boundingSphere!;
        if (!frustum.intersectsSphere(sphere)) continue;
        const gap = sphere.center.distanceTo(main.position) - sphere.radius;
        if (gap < closest) {
          closest = gap;
          nearest = body;
        }
      }
      if (!nearest) return;
      nearest.material.uniforms.mirrored!.value = 1;
      photograph(renderer, scene, main, nearest.level!);
    },
    prepare(renderer, scene, main) {
      if (enabled && bodies.some((b) => b.level !== null)) photograph(renderer, scene, main, main.position.y - 2);
    },
    dispose() {
      for (const { mesh, material } of bodies) {
        mesh.geometry.dispose();
        material.dispose();
      }
      ripples.dispose();
      picture.dispose();
    },
  };
}
