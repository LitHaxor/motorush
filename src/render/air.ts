// Things floating in the air: dust in the sun, and leaves coming off the trees.
//
// There are always the same few, in a box that goes with the camera. One that
// drifts out of the back comes in at the front, worked out on the graphics card
// from the time alone, so none of them is ever touched once it is made.

import * as THREE from 'three';
import { behindThings } from './overlay';
import { makeRng } from '../sim/mathx';
import type { SkyPreset } from './palette';

const WRAP = /* glsl */ `
  uniform vec3 eye;
  uniform float time;
  uniform vec3 box;
  vec3 drifted(vec3 seed, vec3 wind) {
    return mod(seed * box + wind * time - eye + box * 0.5, box) - box * 0.5 + eye;
  }
`;

const MOTE = {
  vertex: /* glsl */ `
    attribute vec4 seed;
    varying float vShow;
    ${WRAP}
    void main() {
      vec3 at = drifted(seed.xyz, vec3(0.7, 0.12, 0.35) * (0.5 + seed.w));
      at += vec3(sin(time * 0.7 + seed.w * 40.0), sin(time * 0.9 + seed.x * 40.0), cos(time * 0.6 + seed.y * 40.0)) * 0.35;
      vec4 seen = viewMatrix * vec4(at, 1.0);
      float away = -seen.z;
      vShow = smoothstep(0.8, 3.0, away) * smoothstep(box.x * 0.5, box.x * 0.3, away) * (0.4 + 0.6 * sin(time * 1.5 + seed.w * 60.0));
      gl_PointSize = clamp((5.0 + seed.w * 9.0) * 3.4 / away, 1.0, 7.0);
      gl_Position = projectionMatrix * seen;
    }`,
  fragment: /* glsl */ `
    uniform vec3 tint;
    varying float vShow;
    void main() {
      vec2 p = gl_PointCoord * 2.0 - 1.0;
      float a = max(0.0, 1.0 - dot(p, p));
      gl_FragColor = vec4(tint * a * a * max(vShow, 0.0), 0.0);
    }`,
};

const LEAF = {
  vertex: /* glsl */ `
    attribute vec4 seed;
    varying vec2 vAt;
    varying vec3 vTint;
    varying float vLit;
    varying float vAway;
    uniform vec3 toSun;
    uniform float falling;
    ${WRAP}
    mat3 about(vec3 a, float t) {
      float c = cos(t), s = sin(t), o = 1.0 - c;
      return mat3(o * a.x * a.x + c, o * a.x * a.y + a.z * s, o * a.z * a.x - a.y * s,
        o * a.x * a.y - a.z * s, o * a.y * a.y + c, o * a.y * a.z + a.x * s,
        o * a.z * a.x + a.y * s, o * a.y * a.z - a.x * s, o * a.z * a.z + c);
    }
    void main() {
      vAt = position.xy * 2.0;
      float t = time * (1.2 + seed.w * 2.0) + seed.x * 50.0;
      mat3 tumble = about(normalize(seed.zxy - 0.5), t);
      vec3 at = drifted(seed.xyz, vec3(1.6, -0.9 - seed.w * 0.7, 0.8));
      at += vec3(sin(t * 0.8), 0.0, cos(t * 0.7)) * 0.7;
      vec3 facing = tumble * vec3(0.0, 0.0, 1.0);
      vLit = 0.35 + 0.65 * abs(dot(facing, toSun));
      vTint = mix(vec3(0.42, 0.16, 0.03), vec3(0.55, 0.38, 0.05), fract(seed.w * 7.0));
      vec4 seen = viewMatrix * vec4(at + tumble * (position * vec3(0.085, 0.05, 1.0)) * step(seed.w, falling), 1.0);
      vAway = -seen.z;
      gl_Position = projectionMatrix * seen;
    }`,
  fragment: /* glsl */ `
    uniform vec3 sunlight;
    varying vec2 vAt;
    varying vec3 vTint;
    varying float vLit;
    varying float vAway;
    void main() {
      // A pointed oval with a rib down it.
      float edge = abs(vAt.y) - (1.0 - vAt.x * vAt.x) * 0.9;
      if (edge > 0.0 || vAway < 1.0) discard;
      float rib = smoothstep(0.0, 0.12, abs(vAt.y));
      gl_FragColor = vec4(vTint * sunlight * vLit * (0.7 + 0.3 * rib), 1.0);
    }`,
};

export class Air {
  readonly group = new THREE.Group();
  private readonly shared = {
    eye: { value: new THREE.Vector3() },
    time: { value: 0 },
    toSun: { value: new THREE.Vector3() },
    sunlight: { value: new THREE.Color() },
  };
  private readonly falling = { value: 0 };
  private readonly tint = { value: new THREE.Color() };
  private readonly disposables: { dispose(): void }[] = [];

  constructor(preset: SkyPreset) {
    const rng = makeRng(0xa1f);
    const seeds = (count: number): THREE.InstancedBufferAttribute =>
      new THREE.InstancedBufferAttribute(Float32Array.from({ length: count * 4 }, () => rng()), 4);

    const motes = new THREE.BufferGeometry();
    const placed = seeds(1500);
    motes.setAttribute('seed', new THREE.BufferAttribute(placed.array, 4));
    motes.setAttribute('position', new THREE.BufferAttribute(new Float32Array(1500 * 3), 3));
    const moteLook = behindThings(new THREE.ShaderMaterial({
      vertexShader: MOTE.vertex, fragmentShader: MOTE.fragment,
      uniforms: { ...this.shared, box: { value: new THREE.Vector3(44, 14, 44) }, tint: this.tint },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    const dust = new THREE.Points(motes, moteLook);

    const quad = new THREE.PlaneGeometry(1, 1);
    const leaves = new THREE.InstancedBufferGeometry();
    leaves.index = quad.index;
    leaves.setAttribute('position', quad.getAttribute('position'));
    leaves.setAttribute('seed', seeds(420));
    leaves.instanceCount = 420;
    const leafLook = behindThings(new THREE.ShaderMaterial({
      vertexShader: LEAF.vertex, fragmentShader: LEAF.fragment, side: THREE.DoubleSide,
      uniforms: { ...this.shared, box: { value: new THREE.Vector3(56, 16, 56) }, falling: this.falling },
    }));
    const flying = new THREE.Mesh(leaves, leafLook);

    for (const o of [dust, flying]) {
      o.frustumCulled = false;
      this.group.add(o);
    }
    this.disposables.push(motes, moteLook, leaves, leafLook, quad);
    this.setSky(preset);
  }

  setSky(preset: SkyPreset): void {
    this.shared.toSun.value.set(...preset.sunDir).normalize();
    this.shared.sunlight.value.set(preset.sun).multiplyScalar(preset.sunIntensity * 0.9);
    this.tint.value.set(preset.sun).multiplyScalar(preset.motes);
  }

  /** `trees` is how wooded it is here, 0..1. */
  update(eye: THREE.Vector3, time: number, dt: number, trees: number): void {
    this.shared.eye.value.copy(eye);
    this.shared.time.value = time;
    this.falling.value += (trees - this.falling.value) * Math.min(1, dt * 0.6);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
