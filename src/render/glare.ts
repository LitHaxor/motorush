// What a lamp does to the eye it is pointed at.
//
// The lamps on a model are a hand's breadth across. A hundred metres off that is less
// than a dot of the picture, and the brightest thing on a dark road all but goes out:
// what says there is a car there is not the lamp but the light it makes in the eye.
// So each gets a spark that never gets smaller than can be seen, white coming at you
// and red going away, all in one draw.

import * as THREE from 'three';
import type { Shining } from './headlamps';
import { behindThings } from './overlay';

/** Two at the front or two at the back of everybody on the road, and some over. */
export const SPARKS = 64;
/** Metres beyond which one is not worth looking for. */
export const GLARE_REACH = 700;

const HEAD = new THREE.Color(1, 0.93, 0.8);
const TAIL = new THREE.Color(1, 0.05, 0.025);

const VERTEX = /* glsl */ `
  attribute vec4 spark;
  attribute vec3 tint;
  varying vec2 vAt;
  varying vec3 vTint;
  void main() {
    vAt = position.xy * 2.0;
    vTint = tint;
    vec4 seen = viewMatrix * vec4(spark.xyz, 1.0);
    float away = length(seen.xyz);
    // Drawn from a little nearer than it is, or its lower half is under the road.
    seen.xyz *= 1.0 - min(1.6, away * 0.3) / away;
    seen.xy += position.xy * (0.5 + away * 0.02) * spark.w;
    gl_Position = projectionMatrix * seen;
  }
`;

const FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying vec3 vTint;
  void main() {
    float r = length(vAt);
    if (r > 1.0) discard;
    float edge = (1.0 - r) * (1.0 - r);
    // White hot in the middle, and its own colour round about.
    float core = exp(-r * r * 90.0);
    gl_FragColor = vec4(vTint * (0.09 * edge * edge + core) + vec3(dot(vTint, vec3(0.3))) * core * core, 0.0);
  }
`;

export class Glare {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly spark = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS * 4), 4);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(SPARKS * 3), 3);
  private readonly at = new THREE.Vector3();
  private readonly toEye = new THREE.Vector3();
  private fogDensity = 0;
  private strength = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    for (const [name, a] of [['spark', this.spark], ['tint', this.tint]] as const) {
      a.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
    }
    geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(geometry, behindThings(new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })));
    this.mesh.name = 'glare';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
  }

  get count(): number {
    return this.mesh.geometry.instanceCount;
  }

  /** `strength` is 0 by day. */
  setLight(strength: number, fogDensity: number): void {
    this.strength = strength;
    this.fogDensity = fogDensity;
  }

  /** The first in the list is whoever is looking, who does not dazzle themselves. */
  update(vehicles: readonly Shining[], eye: THREE.Vector3): void {
    let count = 0;
    for (let i = 1; i < vehicles.length && this.strength > 0; i++) {
      const { frame, spots, size, brake } = vehicles[i]!;
      const e = frame.elements;
      const long = Math.hypot(e[8]!, e[9]!, e[10]!) || 1;
      this.toEye.set(eye.x - e[12]!, eye.y - e[13]!, eye.z - e[14]!);
      const away = this.toEye.length();
      if (away > GLARE_REACH || away < 1) continue;
      // 1 when it is coming straight at you, -1 when it is going straight away.
      const facing = -(this.toEye.x * e[8]! + this.toEye.y * e[9]! + this.toEye.z * e[10]!) / (long * away);
      const front = facing > 0;
      const square = Math.abs(facing);
      const clear = Math.exp(-((this.fogDensity * away) ** 2) * 0.6);
      const bright = this.strength * clear * (front ? 0.12 + square ** 6 : (0.16 + brake * 0.5) * square);
      if (bright < 0.01) continue;
      const spot = front ? spots.head : spots.tail;
      // A bike has one of each. Behind, a car's are nearly as far apart as it is wide.
      const half = spots.half ? (front ? spots.half : size.x * 0.78) : 0;
      const { r, g, b } = front ? HEAD : TAIL;
      for (const side of half ? [-1, 1] : [0]) {
        if (count >= SPARKS) break;
        this.at.set(spot.x + side * half, spot.y, spot.z).applyMatrix4(frame);
        this.spark.setXYZW(count, this.at.x, this.at.y, this.at.z, front ? 1 : 0.62);
        this.tint.setXYZ(count, r * bright, g * bright, b * bright);
        count++;
      }
    }
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (count) this.spark.needsUpdate = this.tint.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
