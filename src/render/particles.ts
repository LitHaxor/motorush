// Sparks and dust. One pool, one draw call.
//
// Sparks add light and dust hides what is behind it, which are different ways of
// blending. Written with the colour already multiplied by the opacity, one
// setting does both: a spark says it covers nothing.

import * as THREE from 'three';
import { behindThings } from './overlay';

const MOST = 3000;
const GRAVITY = -14;

interface Particle {
  at: THREE.Vector3;
  going: THREE.Vector3;
  colour: THREE.Color;
  life: number;
  lasts: number;
  size: number;
  drag: number;
  /** A spark is a streak of light that falls and bounces; dust swells and hangs. */
  spark: boolean;
  floor: number;
  spin: number;
}

const VERTEX = /* glsl */ `
  attribute vec3 at;
  attribute vec3 going;
  attribute vec4 look;
  attribute vec3 tint;
  varying vec2 vAt;
  varying vec3 vTint;
  varying vec2 vLook;
  varying float vAway;
  varying vec2 vLens;
  void main() {
    // What it takes to turn a depth back into metres.
    vLens = vec2(projectionMatrix[2][2], projectionMatrix[3][2]);
    vAt = position.xy * 2.0;
    vTint = tint;
    vLook = look.yz;
    vec4 middle = viewMatrix * vec4(at, 1.0);
    vec3 moving = (viewMatrix * vec4(going, 0.0)).xyz;
    vec2 along = look.z > 0.5 && length(moving.xy) > 0.001 ? normalize(moving.xy) : vec2(cos(look.w), sin(look.w));
    vec2 wide = vec2(-along.y, along.x);
    // A streak as long as it travels in a fiftieth of a second.
    float stretch = look.z > 0.5 ? look.x + length(moving.xy) * 0.02 : look.x;
    middle.xy += along * position.x * stretch + wide * position.y * look.x;
    vAway = -middle.z;
    gl_Position = projectionMatrix * middle;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 sunlight;
  uniform float fogDensity;
  uniform vec3 fogColor;
  varying vec2 vAt;
  varying vec3 vTint;
  varying vec2 vLook;
  varying float vAway;
  varying vec2 vLens;
  void main() {
    float r = dot(vAt, vAt);
    if (r > 1.0) discard;
    float fresh = vLook.x;
    if (vLook.y > 0.5) {
      float core = pow(1.0 - r, 2.0);
      // White hot, then the colour of the metal, then gone.
      vec3 heat = mix(vTint, vec3(1.0, 0.92, 0.75), fresh * core);
      gl_FragColor = vec4(heat * core * fresh * 9.0, 0.0);
      return;
    }
    float ragged = 0.75 + 0.25 * sin(vAt.x * 5.0 + vTint.r * 40.0) * sin(vAt.y * 6.0 + fresh * 3.0);
    float cover = pow(1.0 - r, 1.4) * ragged * fresh * min(1.0, (1.0 - fresh) * 8.0) * 0.32 * smoothstep(0.6, 2.4, vAway);
    // Thinner the nearer it is to whatever it hangs in front of, or there is a line
    // across it where it goes into the road.
    if (hides) {
      float behind = vLens.y / (texelFetch(nearest, ivec2(gl_FragCoord.xy), 0).r * 2.0 - 1.0 + vLens.x);
      cover *= smoothstep(0.0, 0.7, behind - vAway);
    }
    float fogged = 1.0 - exp(-fogDensity * fogDensity * vAway * vAway);
    gl_FragColor = vec4(mix(vTint * sunlight, fogColor, fogged) * cover, cover);
  }
`;

export class ParticleField {
  readonly points: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly live: Particle[] = [];
  private readonly spare: Particle[] = [];
  private readonly buffers: Record<'at' | 'going' | 'look' | 'tint', THREE.InstancedBufferAttribute>;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.getAttribute('position'));
    const buffer = (size: number) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(MOST * size), size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      return attribute;
    };
    this.buffers = { at: buffer(3), going: buffer(3), look: buffer(4), tint: buffer(3) };
    for (const [name, attribute] of Object.entries(this.buffers)) geometry.setAttribute(name, attribute);
    geometry.instanceCount = 0;

    this.points = new THREE.Mesh(geometry, behindThings(new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        sunlight: { value: new THREE.Color(1, 1, 1) },
        fogColor: { value: new THREE.Color() },
        fogDensity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    })));
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  /** What dust is lit by, and what it fades into. */
  setLight(light: THREE.Color, fog: THREE.Color, density: number): void {
    const { uniforms } = this.points.material;
    (uniforms.sunlight!.value as THREE.Color).copy(light);
    (uniforms.fogColor!.value as THREE.Color).copy(fog);
    uniforms.fogDensity!.value = density;
  }

  private emit(spark: boolean, at: THREE.Vector3, tint: number, floor: number): Particle {
    if (this.live.length >= MOST) this.spare.push(this.live.shift()!);
    const p = this.spare.pop() ?? {
      at: new THREE.Vector3(), going: new THREE.Vector3(), colour: new THREE.Color(),
      life: 0, lasts: 1, size: 1, drag: 1, spark, floor, spin: 0,
    };
    p.at.copy(at);
    p.colour.set(tint);
    p.spark = spark;
    p.floor = floor;
    p.spin = Math.random() * Math.PI * 2;
    this.live.push(p);
    this.points.geometry.instanceCount = this.live.length;
    return p;
  }

  private start(p: Particle, lasts: number, size: number, drag: number): void {
    p.life = lasts;
    p.lasts = lasts;
    p.size = size;
    p.drag = drag;
  }

  /** Bright metal-on-tarmac sparks from a crash or a heavy hit. */
  sparks(at: THREE.Vector3, count = 22, tint = 0xffb347): void {
    for (let i = 0; i < count; i++) {
      const p = this.emit(true, at, tint, at.y - 0.32);
      const a = Math.random() * Math.PI * 2;
      const speed = 3 + Math.random() * 13;
      p.going.set(Math.cos(a) * speed, 1 + Math.random() * 6, Math.sin(a) * speed);
      this.start(p, 0.35 + Math.random() * 0.8, 0.02 + Math.random() * 0.03, 0.9);
    }
  }

  /** Dust kicked up by a wheel on dirt. */
  dust(at: THREE.Vector3, count = 3, tint = 0xb09878): void {
    for (let i = 0; i < count; i++) {
      const p = this.emit(false, at, tint, -Infinity);
      p.at.x += (Math.random() - 0.5) * 0.6;
      p.at.z += (Math.random() - 0.5) * 0.6;
      p.going.set((Math.random() - 0.5) * 2.2, 0.6 + Math.random() * 1.6, (Math.random() - 0.5) * 2.2);
      this.start(p, 0.9 + Math.random() * 1.3, 0.5 + Math.random() * 0.6, 1.5);
    }
  }

  /**
   * Tyre smoke, or the haze off something hot. `carried` is how fast whatever it
   * came off was going.
   */
  smoke(at: THREE.Vector3, count = 2, tint = 0xc9ccd2, carried?: THREE.Vector3): void {
    for (let i = 0; i < count; i++) {
      const p = this.emit(false, at, tint, -Infinity);
      p.going.set((Math.random() - 0.5) * 1.1, 0.5 + Math.random() * 0.9, (Math.random() - 0.5) * 1.1);
      if (carried) p.going.add(carried);
      this.start(p, 0.7 + Math.random() * 0.8, 0.28 + Math.random() * 0.3, 1.2);
    }
  }

  /** Water a wheel drags up off a wet road. */
  spray(at: THREE.Vector3, speed: number): void {
    const p = this.emit(false, at, 0xd5dce2, -Infinity);
    p.going.set((Math.random() - 0.5) * 2, 0.9 + Math.random() * speed * 0.035, (Math.random() - 0.5) * 2);
    this.start(p, 0.45 + Math.random() * 0.5, 0.25 + Math.random() * 0.3, 1.4);
  }

  /** Warm puff when a pickup is collected. */
  burst(at: THREE.Vector3, tint: number, count = 16): void {
    for (let i = 0; i < count; i++) {
      const p = this.emit(true, at, tint, -Infinity);
      const a = Math.random() * Math.PI * 2;
      const speed = 2 + Math.random() * 5;
      p.going.set(Math.cos(a) * speed, 1.5 + Math.random() * 4, Math.sin(a) * speed);
      this.start(p, 0.45 + Math.random() * 0.45, 0.04 + Math.random() * 0.05, 1.8);
    }
  }

  update(dt: number): void {
    const { at, going, look, tint } = this.buffers;
    let n = 0;
    for (const p of this.live) {
      p.life -= dt;
      if (p.life <= 0) {
        this.spare.push(p);
        continue;
      }
      const slowed = Math.exp(-p.drag * dt);
      p.going.x *= slowed;
      p.going.z *= slowed;
      p.going.y = p.going.y * slowed + (p.spark ? GRAVITY : 0.35) * dt;
      p.at.addScaledVector(p.going, dt);
      if (p.at.y < p.floor) {
        p.at.y = p.floor;
        p.going.y = Math.abs(p.going.y) * 0.42;
        p.going.x *= 0.7;
        p.going.z *= 0.7;
      }
      const fresh = p.life / p.lasts;
      p.at.toArray(at.array, n * 3);
      p.going.toArray(going.array, n * 3);
      look.array[n * 4] = p.spark ? p.size : p.size * (1 + (1 - fresh) * 3.2);
      look.array[n * 4 + 1] = fresh;
      look.array[n * 4 + 2] = p.spark ? 1 : 0;
      look.array[n * 4 + 3] = p.spin;
      p.colour.toArray(tint.array, n * 3);
      this.live[n++] = p;
    }
    this.live.length = n;
    this.points.geometry.instanceCount = n;
    if (n) for (const attribute of Object.values(this.buffers)) attribute.needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
