// What comes out of the back of a motorcycle: hot air, fumes, the nitrous flame,
// and the bangs.
//
// The flame is a volume rather than a picture of one, because the camera sits
// behind the bike and looks straight down the length of it, which is the one
// angle a flat flame cannot be drawn from. Each is a box the shader walks
// through, adding up what burns along the way.
//
// It is drawn by post.ts after the blur, not with the world. Fire covers nothing
// as far as the depth buffer knows, so the blur would take it for the road behind
// it and smear it away at exactly the speed it is there to celebrate.
//
// Three draws, however many bikes are lit: the flames, the metal, and everything
// that is thrown out. All of it is made and used once behind the loading screen,
// and nothing is made after that, so lighting it for the first time costs what it
// costs the hundredth.

import * as THREE from 'three';
import { NITROUS } from '../sim/config';
import { revsAt } from '../sim/engine';
import { clamp, damp, makeRng } from '../sim/mathx';
import { makeNoise } from '../sim/noise';
import { isBoosting, isRiding } from '../sim/racer';
import type { Racer } from '../sim/types';
import type { World } from '../sim/world';
import { Backfire } from './backfire';
import type { BikeRig } from './bikemesh';
import { FLAMES, SHINE } from './headlamps';
import type { ParticleField } from './particles';

/** Straight back and a touch up. */
const OUT = new THREE.Vector3(0, 0.03, 1).normalize();
const JET = { length: 1.6, radius: 0.34 };
/** Eleven bikes on the road at most, with room for four pipes each. */
const MOST_JETS = 44;
const MOST_PUFFS = 260;
/** Bangs in one frame that are worth telling anybody about. */
const MOST_BANGS = 12;
/** Nobody can make out a flame past this, in metres. */
const REACH = 240;
/** Nor what it lights past this. */
const LIT_REACH = 90;

// ------------------------------------------------------------------ shimmer

/** How many patches of hot air the picture is bent by at once. */
export const HOT_SPOTS = 4;

export interface HeatList {
  count: number;
  /** Middle on the screen, radius as a share of its height, and strength. */
  at: THREE.Vector4[];
}

/** Goes in the finishing pass, which knows `texel` and `time`. */
export const SHIMMER = /* glsl */ `
  uniform vec4 heat[${HOT_SPOTS}];
  uniform int heatCount;
  vec2 shimmer(vec2 uv) {
    vec2 shape = vec2(texel.y / texel.x, 1.0);
    vec2 bend = vec2(0.0);
    for (int i = 0; i < heatCount; i++) {
      vec2 d = (uv - heat[i].xy) * shape / heat[i].z;
      float inside = smoothstep(1.0, 0.1, length(d)) * heat[i].w;
      if (inside <= 0.0) continue;
      bend += inside * vec2(
        sin(d.y * 11.0 - time * 13.0 + sin(d.x * 8.0 + time * 6.0) * 1.6),
        0.6 * sin(d.x * 9.0 + time * 9.0 + sin(d.y * 7.0 - time * 8.0) * 1.8));
    }
    return bend / shape;
  }
`;

// ------------------------------------------------------------------ shaders

/** Cells along each side of the block of noise. */
const GRAINS = 32;
const NOISE = /* glsl */ `
  uniform sampler3D grains;
  float noise(vec3 p) {
    vec3 i = floor(p), f = p - i;
    return texture(grains, (i + f * f * (3.0 - 2.0 * f) + 0.5) / ${GRAINS}.0).r;
  }
`;

/** Read rather than worked out: the flame asks for it a hundred times a pixel. */
function bakeGrains(): THREE.Data3DTexture {
  const rng = makeRng(0xf1a3);
  const cells = Uint8Array.from({ length: GRAINS ** 3 }, () => rng() * 256);
  const grains = new THREE.Data3DTexture(cells, GRAINS, GRAINS, GRAINS);
  grains.format = THREE.RedFormat;
  grains.minFilter = THREE.LinearFilter;
  grains.magFilter = THREE.LinearFilter;
  grains.wrapS = THREE.RepeatWrapping;
  grains.wrapT = THREE.RepeatWrapping;
  grains.wrapR = THREE.RepeatWrapping;
  grains.unpackAlignment = 1;
  grains.needsUpdate = true;
  return grains;
}

/** How far off the solid thing behind this pixel is. */
const BEHIND = /* glsl */ `
  #include <packing>
  uniform sampler2D depths;
  uniform float solid;
  uniform vec2 onePixel;
  uniform vec2 nearFar;
  float behind() {
    if (solid < 0.5) return 1e6;
    return -perspectiveDepthToViewZ(texture2D(depths, gl_FragCoord.xy * onePixel).r, nearFar.x, nearFar.y);
  }
`;

const STEPS = 16;
const JET_VERTEX = /* glsl */ `
  attribute vec2 burning;
  varying vec3 vAt;
  varying vec3 vEye;
  varying float vAway;
  varying float vMetres;
  varying vec2 vBurning;
  void main() {
    mat4 place = modelMatrix * instanceMatrix;
    vec4 at = place * vec4(position, 1.0);
    vAt = position;
    vEye = (inverse(place) * vec4(cameraPosition, 1.0)).xyz;
    vMetres = distance(at.xyz, cameraPosition);
    vBurning = burning;
    vec4 seen = viewMatrix * at;
    vAway = -seen.z;
    gl_Position = projectionMatrix * seen;
  }
`;
const JET_FRAGMENT = /* glsl */ `
  uniform float time;
  varying vec3 vAt;
  varying vec3 vEye;
  varying float vAway;
  varying float vMetres;
  varying vec2 vBurning;
  ${NOISE}
  ${BEHIND}
  // How bright in rgb and how thick in a, which is how much a metre of it hides.
  // It has to hide itself: looked at end on, a flame that only added up would be
  // five times as bright as from the side, and nothing but white. Across the jet
  // p.xy runs to 1 at the side of the box, and p.z from nozzle to tip.
  vec4 burn(vec3 p) {
    float z = p.z / max(vBurning.x, 0.05);
    if (z > 1.0) return vec4(0.0);
    float t = time * 15.0 + vBurning.y;
    // Straight as a rod at the nozzle, all eddies by the end.
    vec3 q = vec3(p.xy * 2.4, z * 4.6 - t);
    vec2 curl = vec2(noise(q), noise(q + 17.3)) - 0.5 + 0.55 * (vec2(noise(q * 2.4 + 5.1), noise(q * 2.4 + 9.7)) - 0.5);
    float r = length(p.xy + curl * z * (0.1 + 0.62 * z));
    float wide = mix(0.15, 0.4, smoothstep(0.02, 0.5, z)) * (1.0 - 0.7 * smoothstep(0.5, 1.0, z));
    float inside = exp(-2.6 * r * r / (wide * wide));
    float ragged = smoothstep(0.12, 0.8, noise(vec3(p.xy * 4.0, z * 7.0 - t * 1.3)) + 0.35 * (1.0 - z));
    float blue = 1.0 - smoothstep(0.2, 0.6, z + (curl.x + curl.y) * 0.25);
    // Gas leaving faster than sound squeezes and spreads as it goes, and glows
    // where it is squeezed.
    float cell = z / 0.088;
    float swell = 1.0 - abs(fract(cell) * 2.0 - 1.0);
    float shocks = smoothstep(0.014, -0.02, r - swell * 0.105) * exp(-z * 3.6) * smoothstep(0.6, 0.45, z);
    float core = exp(-85.0 * r * r) * (1.0 - smoothstep(0.1, 0.52, z));
    float ends = smoothstep(1.0, 0.75, z);
    float cold = inside * blue * 7.0;
    float warm = inside * (1.0 - blue) * ragged * ends * 15.0;
    float white = core * 16.0;
    float shock = shocks * 26.0;
    float thick = cold + warm + white + shock;
    vec3 light = cold * vec3(0.10, 0.58, 3.8) + warm * vec3(3.6, 0.86, 0.07)
      + white * vec3(5.0, 7.0, 13.0) + shock * vec3(15.0, 14.0, 17.0);
    return vec4(light / max(thick, 0.001), thick);
  }
  void main() {
    vec3 ray = vAt - vEye;
    vec3 a = (vec3(-1.0, -1.0, 0.0) - vEye) / ray, b = (vec3(1.0) - vEye) / ray;
    vec3 lo = min(a, b), hi = max(a, b);
    float from = max(max(lo.x, lo.y), max(lo.z, 0.0));
    float till = min(min(hi.x, min(hi.y, hi.z)), behind() / vAway);
    if (till <= from) discard;
    float span = (till - from) / float(${STEPS});
    float metres = span * vMetres;
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 light = vec3(0.0);
    float through = 1.0;
    for (int i = 0; i < ${STEPS}; i++) {
      vec4 here = burn(vEye + ray * (from + span * (float(i) + jitter)));
      float stays = exp(-here.a * metres);
      light += through * (1.0 - stays) * here.rgb;
      through *= stays;
    }
    // A flame is thin enough to see the road through, even where it is brightest.
    gl_FragColor = vec4(light * min(1.0, vBurning.x * 1.4), (1.0 - through) * 0.6);
  }
`;

const PUFF_VERTEX = /* glsl */ `
  attribute vec3 at;
  attribute vec4 look;
  attribute vec3 along;
  varying vec2 vUv;
  varying vec4 vLook;
  varying float vAway;
  varying float vSpark;
  void main() {
    vUv = position.xy * 2.0;
    vLook = look;
    vec4 seen = viewMatrix * vec4(at, 1.0);
    // How fast a spark is moving. A ball of fire has none of its own.
    vec2 going = (viewMatrix * vec4(along, 0.0)).xy;
    vSpark = step(0.001, dot(along, along));
    vec2 streak = vSpark > 0.5 ? normalize(going + vec2(0.0001, 0.0)) : vec2(1.0, 0.0);
    seen.xy += streak * position.x * (look.x + vSpark * length(going) * 0.014)
      + vec2(-streak.y, streak.x) * position.y * look.x;
    vAway = -seen.z;
    gl_Position = projectionMatrix * seen;
  }
`;
const PUFF_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  varying vec4 vLook;
  varying float vAway;
  varying float vSpark;
  ${NOISE}
  ${BEHIND}
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float gap = behind() - vAway;
    float age = vLook.y;
    if (vSpark > 0.5) {
      float left = 1.0 - age;
      float line = pow(1.0 - r, 1.5) * step(0.0, gap);
      gl_FragColor = vec4(mix(vec3(2.4, 0.5, 0.05), vec3(15.0, 9.0, 3.6), left * left) * line * left * vLook.w, 0.0);
      return;
    }
    vec3 q = vec3(vUv * 1.7, vLook.z + age * 1.6);
    float rough = noise(q) * 0.65 + noise(q * 2.3 + 3.0) * 0.35;
    float body = smoothstep(1.0, 0.25, r + (rough - 0.35) * 1.15) * smoothstep(0.0, 0.25, gap);
    float hot = body * pow(1.0 - age, 1.4) * (0.35 + rough);
    // Dull red at the edge of it and at the end of it, yellow-white in the middle.
    vec3 light = mix(vec3(3.0, 0.4, 0.03), vec3(7.6, 2.9, 0.42), smoothstep(0.2, 0.85, hot)) * hot;
    light += vec3(13.0, 9.0, 6.0) * exp(-r * r * 11.0 - age * 9.0) * smoothstep(0.0, 0.25, gap);
    gl_FragColor = vec4(light * vLook.w, body * 0.55 * (1.0 - age));
  }
`;

const HOT_VERTEX = /* glsl */ `
  attribute float glowing;
  varying float vDown;
  varying float vHeat;
  void main() {
    vDown = -position.z;
    vHeat = glowing;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const HOT_FRAGMENT = /* glsl */ `
  varying float vDown;
  varying float vHeat;
  void main() {
    // The heat creeps up the pipe from the end the flame comes out of.
    float heat = clamp(vHeat * 1.25 - vDown * 0.95, 0.0, 1.0);
    if (heat <= 0.0) discard;
    // Dull red, then orange, then yellow, the way iron goes.
    gl_FragColor = vec4(vec3(2.6 * heat, 1.5 * heat * heat * heat, 0.5 * pow(heat, 6.0)) * heat, 0.0);
  }
`;

const ADDED = {
  transparent: true,
  depthWrite: false,
  // Colour already multiplied by cover, so one blend does flame and smoke both.
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

// ------------------------------------------------------------------ the pipes

/** One report, for whoever is making the noise. */
export interface Bang {
  strength: number;
  /** Metres from the rider this screen belongs to. */
  distance: number;
}

interface Pipe {
  backfire: Backfire;
  /** Where the bike was last frame. */
  was: THREE.Vector3;
  /** How far out the flame is, 0..1. */
  lit: number;
  /** How hot the metal is, 0..1. */
  heat: number;
  throttle: number;
  speed: number;
  /** Afterglow of the last bang, for the light it throws. */
  flash: number;
  fumes: number;
}

/** A ball of fire or, if it was thrown, a spark. */
interface Puff {
  at: THREE.Vector3;
  going: THREE.Vector3;
  thrown: THREE.Vector3;
  spark: boolean;
  age: number;
  lasts: number;
  size: number;
  power: number;
  seed: number;
}

const flicker = makeNoise(0xf1a3);
const about = (): number => Math.random() - 0.5;

const instanced = (size: number, count: number): THREE.InstancedBufferAttribute => {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(size * count), size);
  attribute.setUsage(THREE.DynamicDrawUsage);
  return attribute;
};

export class Exhausts {
  /** The metal, which is part of the bike and belongs with the world. */
  readonly group = new THREE.Group();
  readonly heat: HeatList = {
    count: 0, at: Array.from({ length: HOT_SPOTS }, () => new THREE.Vector4()),
  };

  /** Flames, fireballs and sparks, which `draw` puts on afterwards. */
  private readonly fire = new THREE.Scene();
  private readonly pipes = new Map<number, Pipe>();
  private readonly bangs: Bang[] = Array.from({ length: MOST_BANGS }, () => ({ strength: 0, distance: 0 }));
  private unheard = 0;
  /** The first `flying` of these are in the air; the rest are waiting. */
  private readonly puffs: Puff[] = Array.from({ length: MOST_PUFFS }, () => ({
    at: new THREE.Vector3(), going: new THREE.Vector3(), thrown: new THREE.Vector3(),
    spark: false, age: 0, lasts: 1, size: 1, power: 1, seed: 0,
  }));
  private flying = 0;
  /** A bike that is on fire, and how fiercely. */
  private readonly blaze = { at: new THREE.Vector3(), going: new THREE.Vector3(), heat: 0, next: 0 };
  /** Nothing has been drawn yet, so nothing has been handed to the graphics card. */
  private unseen = true;

  private readonly grains = bakeGrains();
  private readonly seen = {
    grains: { value: this.grains },
    depths: { value: null as THREE.Texture | null },
    solid: { value: 0 },
    onePixel: { value: new THREE.Vector2(1, 1) },
    nearFar: { value: new THREE.Vector2(0.1, 1000) },
    time: { value: 0 },
  };
  private readonly burning = instanced(2, MOST_JETS);
  private readonly glowing = instanced(1, MOST_JETS);
  private readonly cards = {
    at: instanced(3, MOST_PUFFS), look: instanced(4, MOST_PUFFS), along: instanced(3, MOST_PUFFS),
  };
  private readonly jets: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly hot: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly thrown: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  /** How far off each of the flames in the shared list is. */
  private readonly gaps = new Float64Array(FLAMES);
  private readonly tip = new THREE.Vector3();
  private readonly out = new THREE.Vector3();
  private readonly carried = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private readonly place = new THREE.Matrix4();
  private readonly jetSize = new THREE.Vector3(JET.radius, JET.radius, JET.length);
  private readonly pipeSize = new THREE.Vector3(0.068, 0.068, 0.34);
  private readonly turn = new THREE.Quaternion();

  constructor() {
    const box = new THREE.BoxGeometry(2, 2, 1).translate(0, 0, 0.5);
    box.setAttribute('burning', this.burning);
    this.jets = new THREE.InstancedMesh(box, new THREE.ShaderMaterial({
      vertexShader: JET_VERTEX, fragmentShader: JET_FRAGMENT, uniforms: this.seen, ...ADDED,
    }), MOST_JETS);

    const quad = new THREE.PlaneGeometry(1, 1);
    const cards = new THREE.InstancedBufferGeometry();
    cards.index = quad.index;
    cards.setAttribute('position', quad.getAttribute('position'));
    for (const [name, attribute] of Object.entries(this.cards)) cards.setAttribute(name, attribute);
    this.thrown = new THREE.Mesh(cards, new THREE.ShaderMaterial({
      vertexShader: PUFF_VERTEX, fragmentShader: PUFF_FRAGMENT, uniforms: this.seen, side: THREE.DoubleSide, ...ADDED,
    }));

    // A sleeve just proud of the pipe, and a plug to see glowing inside it.
    const sleeve = new THREE.LatheGeometry([
      new THREE.Vector2(0.02, -0.12), new THREE.Vector2(0.85, -0.1), new THREE.Vector2(0.95, 0),
      new THREE.Vector2(1.04, 0), new THREE.Vector2(1.04, -1),
    ], 20).rotateX(Math.PI / 2);
    sleeve.setAttribute('glowing', this.glowing);
    this.hot = new THREE.InstancedMesh(sleeve, new THREE.ShaderMaterial({
      vertexShader: HOT_VERTEX, fragmentShader: HOT_FRAGMENT, side: THREE.DoubleSide, ...ADDED,
    }), MOST_JETS);

    for (const mesh of [this.jets, this.thrown, this.hot]) mesh.frustumCulled = false;
    // Squashed to nothing until there is something to put there, so that the
    // first frame can draw one of each without anybody seeing it.
    for (const mesh of [this.jets, this.hot]) {
      mesh.instanceMatrix.array.fill(0);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
    }
    cards.instanceCount = 0;
    this.jets.renderOrder = 1;
    this.fire.add(this.thrown, this.jets);
    this.group.add(this.hot);
  }

  /** Hear everything that has gone off since the last time anybody asked. */
  hear(each: (bang: Bang) => void): void {
    for (let i = 0; i < this.unheard; i++) each(this.bangs[i]!);
    this.unheard = 0;
  }

  /** Forget everybody, for a race that is starting over. */
  reset(): void {
    this.pipes.clear();
    this.flying = 0;
    this.unheard = 0;
    this.blaze.heat = 0;
    for (const flame of SHINE.flame) flame.w = 0;
  }

  /** `throttle` is what the player is holding; everybody else's is guessed. */
  update(
    dt: number, time: number, world: World, bikes: ReadonlyMap<number, BikeRig>,
    camera: THREE.PerspectiveCamera, throttle: number, particles: ParticleField,
  ): void {
    this.seen.time.value = time;
    this.heat.count = 0;
    this.jets.count = 0;
    this.hot.count = 0;
    this.gaps.fill(Infinity);
    for (let i = 0; i < FLAMES; i++) SHINE.flame[i]!.w = 0;
    this.stepPuffs(dt);
    this.burn(dt, particles);
    camera.updateMatrixWorld();

    const { racers, cop, localRacer } = world;
    for (let i = 0; i < racers.length; i++) {
      this.ride(racers[i]!, localRacer, dt, time, bikes, camera, throttle, particles);
    }
    if (cop) this.ride(cop, localRacer, dt, time, bikes, camera, throttle, particles);

    if (this.pipes.size > bikes.size) {
      for (const id of this.pipes.keys()) if (!bikes.has(id)) this.pipes.delete(id);
    }
    if (this.unseen) this.hot.count = Math.max(1, this.hot.count);
    if (this.jets.count) this.burning.needsUpdate = this.jets.instanceMatrix.needsUpdate = true;
    if (this.hot.count) this.glowing.needsUpdate = this.hot.instanceMatrix.needsUpdate = true;
  }

  /** A tank goes up here, and what is left burns. */
  blast(at: THREE.Vector3, particles: ParticleField): void {
    const { blaze } = this;
    blaze.heat = 2.4;
    blaze.next = 0;
    for (let i = 0; i < 40; i++) {
      this.tip.copy(at).add(this.spot.set(about(), about() * 0.6 + 0.2, about()).multiplyScalar(1.7));
      const ball = this.puff(0.5 + Math.random() * 0.6, 1.3 + Math.random() * 1.5, 0.7 + Math.random() * 0.4);
      ball.spark = false;
      ball.going.copy(blaze.going).multiplyScalar(0.85)
        .add(this.spot.set(about() * 7, 1 + Math.random() * 5, about() * 7));
    }
    particles.sparks(this.tip.copy(at), 70, 0xffa040);
    for (let i = 0; i < 16; i++) {
      this.tip.copy(at).add(this.spot.set(about() * 2, Math.random() * 1.2, about() * 2));
      particles.smoke(this.tip, 1, 0x26221f, this.spot.set(about() * 5, 2.5 + Math.random() * 3, about() * 5).add(blaze.going));
    }
  }

  /** Where the bike has got to, and the fire with it, before and after there is one. */
  followBlaze(at: THREE.Vector3, dt: number): void {
    const { blaze } = this;
    if (dt > 0) blaze.going.subVectors(at, blaze.at).divideScalar(dt).clampLength(0, 60);
    blaze.at.copy(at);
  }

  private burn(dt: number, particles: ParticleField): void {
    const { blaze } = this;
    if (blaze.heat <= 0) return;
    // Down to a fire that will be there all night.
    blaze.heat = damp(blaze.heat, 0.55, 1.5, dt);
    this.carried.set(0, 0, 0);
    this.out.set(about() * 0.5, 1, about() * 0.5).normalize();
    // Close enough together to be one fire, however long the picture took.
    for (blaze.next -= dt; blaze.next <= 0; blaze.next += 0.013) {
      this.tip.copy(blaze.at).add(this.spot.set(about() * 1.1, about() * 0.3 + 0.1, about() * 1.1));
      const flame = this.puff(0.4 + Math.random() * 0.5, 0.7 + blaze.heat * 0.45 + Math.random() * 0.5, 0.4 + blaze.heat * 0.15);
      flame.spark = false;
      flame.going.copy(blaze.going).multiplyScalar(0.8)
        .add(this.spot.set(about() * 0.9, 1.2 + Math.random() * 2.2, about() * 0.9));
      if (Math.random() < 0.75) continue;
      if (Math.random() < 0.6) {
        particles.smoke(this.tip, 1, 0x1d1b1a, this.spot.set(about() * 0.8, 2 + Math.random() * 1.4, about() * 0.8).addScaledVector(blaze.going, 0.7));
      }
    }
    this.tip.copy(blaze.at);
    this.lightUp(blaze.heat * (0.8 + 0.4 * Math.random()), 0);
  }

  /** One bike, a frame on. */
  private ride(
    r: Racer, me: Racer, dt: number, time: number, bikes: ReadonlyMap<number, BikeRig>,
    camera: THREE.PerspectiveCamera, throttle: number, particles: ParticleField,
  ): void {
    const bike = bikes.get(r.id);
    if (!bike) return;
    const pipe = this.pipeOf(r);
    const bang = this.step(pipe, r, r === me ? throttle : -1, dt);
    const away = bike.root.position.distanceTo(camera.position);
    if (away > REACH) return;

    bike.chassis.updateWorldMatrix(true, false);
    bike.chassis.getWorldQuaternion(this.turn);
    this.out.copy(OUT).applyQuaternion(this.turn);
    // How the bike is moving, which is what everything it lets go of keeps.
    // Taken from where it has been rather than from its speed, because the road
    // goes up and down and the speed does not say so.
    this.carried.subVectors(bike.root.position, pipe.was);
    if (dt > 0 && this.carried.length() < 4) this.carried.divideScalar(dt);
    else this.carried.set(0, 0, 0);
    pipe.was.copy(bike.root.position);
    if (bang > 0 && this.unheard < MOST_BANGS) {
      const report = this.bangs[this.unheard++]!;
      report.strength = bang;
      report.distance = Math.abs(r.s - me.s);
    }

    const tips = bike.exhausts;
    const burn = pipe.lit * (0.88 + 0.16 * flicker.at(time * 21, r.id * 9.7));
    for (let i = 0; i < tips.length; i++) {
      const at = tips[i]!;
      this.tip.copy(at).applyMatrix4(bike.chassis.matrixWorld);
      if (bang > 0) this.goOff(bang / Math.sqrt(tips.length), particles);
      if (burn > 0.02 && this.jets.count < MOST_JETS) {
        this.jets.setMatrixAt(this.jets.count, this.place.compose(this.tip, this.turn, this.jetSize));
        this.burning.setXY(this.jets.count++, burn, (r.id * 7.31 + at.x * 40) % GRAINS);
      }
      if (pipe.heat > 0.02 && this.hot.count < MOST_JETS) {
        this.hot.setMatrixAt(this.hot.count, this.place.compose(this.tip, this.turn, this.pipeSize));
        this.glowing.setX(this.hot.count++, pipe.heat);
      }
      this.smoulder(pipe, r, dt, particles);
    }
    this.lightUp(burn + pipe.flash * 2, r === me ? 0 : away);
    this.shimmerAt(pipe, r, camera);
  }

  private pipeOf(r: Racer): Pipe {
    let pipe = this.pipes.get(r.id);
    if (!pipe) {
      pipe = {
        backfire: new Backfire(), was: new THREE.Vector3(), lit: 0, heat: 0,
        throttle: 0, speed: r.speed, flash: 0, fumes: Math.random(),
      };
      this.pipes.set(r.id, pipe);
    }
    return pipe;
  }

  /**
   * The state of one pipe, a frame on. Hands back how hard it went off, if it did.
   * `held` is the throttle, or less than nothing if nobody can say.
   */
  private step(pipe: Pipe, r: Racer, held: number, dt: number): number {
    const riding = isRiding(r);
    const firing = riding && isBoosting(r);
    // A bike slowing faster than a hill would slow it has had its throttle shut.
    const slowing = dt > 0 ? (pipe.speed - r.speed) / dt : 0;
    pipe.speed = r.speed;
    if (firing) pipe.throttle = 1;
    else pipe.throttle = held < 0 ? damp(pipe.throttle, slowing > 4 ? 0 : 1, 16, dt) : held;

    pipe.lit = damp(pipe.lit, firing ? 1 : 0, firing ? 13 : 17, dt);
    if (pipe.lit < 0.01) pipe.lit = 0;
    pipe.heat = clamp(pipe.heat + (firing ? dt / (NITROUS.burnTime * 0.8) : -dt / 5), 0, 1);
    pipe.flash = damp(pipe.flash, 0, 16, dt);

    const bang = pipe.backfire.step(dt, pipe.throttle, revsAt(r.speed, pipe.throttle, r.gear), firing, riding);
    if (bang > 0) pipe.flash = Math.max(pipe.flash, bang);
    return bang;
  }

  /** The next one free or, if there are none, one that has had its turn. */
  private puff(lasts: number, size: number, power: number): Puff {
    const p = this.puffs[this.flying < MOST_PUFFS ? this.flying++ : 0]!;
    p.at.copy(this.tip);
    p.going.copy(this.carried);
    p.age = 0;
    p.lasts = lasts;
    p.size = size;
    p.power = power;
    p.seed = Math.random() * GRAINS;
    return p;
  }

  /** A fireball or three, and sparks with the bigger ones. */
  private goOff(strength: number, particles: ParticleField): void {
    const balls = strength > 0.55 ? 3 : strength > 0.3 ? 2 : 1;
    for (let i = 0; i < balls; i++) {
      const p = this.puff(
        0.09 + strength * 0.15 + Math.random() * 0.04, (0.2 + strength * 0.75) * (1 - i * 0.16), 0.7 + strength * 0.6,
      );
      p.spark = false;
      p.at.addScaledVector(this.out, 0.06 + i * 0.16 * strength);
      p.going.addScaledVector(this.out, (2 + Math.random() * 3) * (0.5 + strength) * (1 + i * 0.5))
        .add(this.spot.set(about(), about(), about()).multiplyScalar(1.6));
    }
    for (let i = strength > 0.25 ? Math.round(strength * 18) : 1; i > 0; i--) {
      const p = this.puff(0.12 + Math.random() * 0.3, 0.014 + Math.random() * 0.016, 0.6 + Math.random() * 0.7);
      p.spark = true;
      p.thrown.copy(this.out).multiplyScalar(4 + Math.random() * 13)
        .add(this.spot.set(about(), about() + 0.12, about()).multiplyScalar(2 + strength * 5));
    }
    if (strength > 0.6) particles.smoke(this.tip, 1, 0x6b6660, this.spot.copy(this.carried).multiplyScalar(0.8));
  }

  /**
   * Fumes: plain to see ticking over on the grid, and gone by the time there is
   * any wind to take them.
   */
  private smoulder(pipe: Pipe, r: Racer, dt: number, particles: ParticleField): void {
    if (!isRiding(r) || r.speed > 22) return;
    pipe.fumes += dt * (1.6 + pipe.throttle * 4.5) * (1 - r.speed / 22);
    if (pipe.fumes < 1) return;
    pipe.fumes = Math.random() * 0.4;
    this.spot.copy(this.carried).multiplyScalar(0.7).addScaledVector(this.out, 0.9 + pipe.throttle * 2);
    particles.smoke(this.tip, 1, 0x8f939c, this.spot);
  }

  /**
   * Put this one in the list every surface is lit by, if it is one of the nearest.
   * `gap` is how far off it is, and nothing for your own.
   */
  private lightUp(glare: number, gap: number): void {
    const { gaps } = this;
    let i = FLAMES - 1;
    if (glare < 0.03 || gap > LIT_REACH || gap >= gaps[i]!) return;
    for (; i > 0 && gaps[i - 1]! > gap; i--) {
      gaps[i] = gaps[i - 1]!;
      SHINE.flame[i]!.copy(SHINE.flame[i - 1]!);
    }
    gaps[i] = gap;
    // Clear of the bike, or most of what it lights is the rear tyre.
    this.spot.copy(this.tip).addScaledVector(this.out, 0.85);
    SHINE.flame[i]!.set(this.spot.x, this.spot.y + 0.12, this.spot.z, glare * 4.5 * (1 - gap / LIT_REACH));
  }

  /** The hot air standing behind it, as a patch of the screen to bend. */
  private shimmerAt(pipe: Pipe, r: Racer, camera: THREE.PerspectiveCamera): void {
    if (this.heat.count >= HOT_SPOTS || !isRiding(r)) return;
    this.spot.copy(this.tip).addScaledVector(this.out, 0.55);
    this.spot.y += 0.16;
    const away = this.spot.distanceTo(camera.position);
    if (away > 45) return;
    this.spot.project(camera);
    if (this.spot.z > 1) return;
    const strength = 0.0009 + pipe.throttle * 0.0009 + pipe.heat * 0.001 + pipe.lit * 0.0012;
    const wide = (0.75 + pipe.lit * 0.5) * camera.projectionMatrix.elements[5]! * 0.5 / away;
    this.heat.at[this.heat.count++]!.set(this.spot.x * 0.5 + 0.5, this.spot.y * 0.5 + 0.5, wide, strength);
  }

  private stepPuffs(dt: number): void {
    const { puffs } = this;
    const { at, look, along } = this.cards;
    for (let i = 0; i < this.flying;) {
      const p = puffs[i]!;
      p.age += dt / p.lasts;
      if (p.age >= 1) {
        // Swap it for the last one flying, and look at that instead.
        puffs[i] = puffs[--this.flying]!;
        puffs[this.flying] = p;
        continue;
      }
      p.at.addScaledVector(p.going, dt);
      // Out of the pipe small and all at once full size.
      let size = p.size * (0.3 + 0.7 * Math.sqrt(p.age));
      if (p.spark) {
        size = p.size;
        p.thrown.y -= 9.8 * dt;
        p.at.addScaledVector(p.thrown, dt);
        along.setXYZ(i, p.thrown.x, p.thrown.y, p.thrown.z);
      } else {
        along.setXYZ(i, 0, 0, 0);
      }
      at.setXYZ(i, p.at.x, p.at.y, p.at.z);
      look.setXYZW(i, size, p.age, p.seed, p.power);
      i++;
    }
    this.thrown.geometry.instanceCount = this.flying;
    if (this.flying) at.needsUpdate = look.needsUpdate = along.needsUpdate = true;
  }

  /** Burn on top of a finished picture. `depths` is what is in the way, if it can be read. */
  draw(
    renderer: THREE.WebGLRenderer, onto: THREE.WebGLRenderTarget,
    camera: THREE.PerspectiveCamera, depths: THREE.Texture | null,
  ): void {
    const { jets, thrown, seen } = this;
    if (this.unseen) {
      // One of each, too small to see: what it takes to build them is paid now.
      jets.count = Math.max(1, jets.count);
      thrown.geometry.instanceCount = Math.max(1, this.flying);
      this.unseen = false;
    }
    if (!jets.count && !thrown.geometry.instanceCount) return;
    seen.depths.value = depths;
    seen.solid.value = depths ? 1 : 0;
    seen.onePixel.value.set(1 / onto.width, 1 / onto.height);
    seen.nearFar.value.set(camera.near, camera.far);
    const { autoClear } = renderer;
    renderer.autoClear = false;
    renderer.setRenderTarget(onto);
    renderer.render(this.fire, camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    for (const mesh of [this.jets, this.hot, this.thrown]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.jets.dispose();
    this.hot.dispose();
    this.grains.dispose();
  }
}
