// Everything that happens to the picture between drawing the world and showing
// it: shade in the corners, light in the air, blur from speed, glow, and the
// grade.
//
// One chain rather than a stack of separate effects, because nearly all of it
// needs the same thing - how far away each pixel is - and because the order
// matters. Shade and haze belong to the scene, so they come before the blur; a
// lens glows with what reached it, so bloom comes after; and the grade is last,
// on the finished light.

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { type Exhausts, HOT_SPOTS, SHIMMER } from './exhaust';
import { overlay } from './overlay';
import { BEAMS, type BeamList } from './lights';
import type { SkyPreset } from './palette';

// ------------------------------------------------------------------ movers

/** How many moving things the blur can be told about. */
export const MOVERS = 24;
/** Further than this in a frame and it was put there, it did not travel. */
const JUMP = 12;
/** How much of the bottom of a tyre is given to the road, in metres. */
const TYRE = 0.02;

/**
 * Where each bike and car is and how far it came since the last frame.
 *
 * The blur works out how far a pixel moved from where the camera went, which is
 * right for the road and wrong for the rider the camera is following. A sphere
 * round each thing that moves by itself says which pixels are whose, down to the
 * road it stands on, which climbs and falls and does not go with it.
 */
export class MoverList {
  readonly at = Array.from({ length: MOVERS }, () => new THREE.Vector4());
  readonly moved = Array.from({ length: MOVERS }, () => new THREE.Vector3());
  /** The road under each: how much it climbs a metre east and south, and how far down it is. */
  readonly road = Array.from({ length: MOVERS }, () => new THREE.Vector3());
  count = 0;
  private before = new Map<number, THREE.Vector3>();
  private now = new Map<number, THREE.Vector3>();

  get remembered(): number {
    return this.before.size;
  }

  begin(): void {
    this.count = 0;
    this.now.clear();
  }

  /** `up` is how far `at` is above the road, which climbs by `slope` the way `heading` faces. */
  add(id: number, at: THREE.Vector3, radius: number, up = radius, slope = 0, heading = 0): void {
    this.now.set(id, at.clone());
    if (this.count >= MOVERS) return;
    this.at[this.count]!.set(at.x, at.y, at.z, radius);
    this.road[this.count]!.set(-Math.sin(heading) * slope, -Math.cos(heading) * slope, up - TYRE);
    const moved = this.moved[this.count]!;
    const was = this.before.get(id);
    if (was) moved.subVectors(at, was);
    if (!was || moved.length() > JUMP) moved.set(0, 0, 0);
    this.count++;
  }

  end(): void {
    [this.before, this.now] = [this.now, this.before];
  }
}

// ------------------------------------------------------------------- grade

const AGX_IN = [
  [0.842479062253094, 0.0784335999999992, 0.0792237451477643],
  [0.0423282422610123, 0.878468636469772, 0.0791661274605434],
  [0.0423756549057051, 0.0784336, 0.879142973793104],
] as const;
const AGX_OUT = [
  [1.19687900512017, -0.0980208811401368, -0.0990297440797205],
  [-0.0528968517574562, 1.15190312990417, -0.0989611768448433],
  [-0.0529716355144438, -0.0980434501171241, 1.15107367264116],
] as const;
const EV = [-12.47393, 4.026069] as const;
const LOOK = { power: 1.5, saturation: 1.1 };

const turn = (m: readonly (readonly number[])[], v: readonly number[]): number[] =>
  m.map((row) => row[0]! * v[0]! + row[1]! * v[1]! + row[2]! * v[2]!);

/**
 * What the shader does to one colour, without the tints. AgX rather than ACES:
 * it lets a very bright colour run to white the way film does, where ACES turns
 * a sunset into flat orange.
 */
export function graded(r: number, g: number, b: number): [number, number, number] {
  const curved = turn(AGX_IN, [r, g, b]).map((v) => {
    const x = (Math.min(EV[1], Math.max(EV[0], Math.log2(Math.max(v, 1e-10)))) - EV[0]) / (EV[1] - EV[0]);
    const x2 = x * x;
    const x4 = x2 * x2;
    const y = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
    return Math.max(0, y) ** LOOK.power;
  });
  const luma = 0.2126 * curved[0]! + 0.7152 * curved[1]! + 0.0722 * curved[2]!;
  const out = turn(AGX_OUT, curved.map((v) => luma + (v - luma) * LOOK.saturation));
  return out.map((v) => Math.min(1, Math.max(0, v))) as [number, number, number];
}

const glslMatrix = (m: readonly (readonly number[])[]): string =>
  // Rows here, columns there.
  `mat3(${[0, 1, 2].flatMap((c) => m.map((row) => row[c]!.toFixed(9))).join(', ')})`;


/** The nth of a run of numbers that fill the space between 0 and 1 evenly, however many are taken. */
export function halton(n: number, base: number): number {
  let out = 0;
  let share = 1;
  for (let i = n; i > 0; i = Math.floor(i / base)) {
    share /= base;
    out += share * (i % base);
  }
  return out;
}

/** Where each picture is drawn from, in dots off the middle of one. */
export const NUDGES = Array.from({ length: 8 }, (_, i) => [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5] as const);

// ----------------------------------------------------------------- shaders

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const GRAIN = /* glsl */ `
  // Even noise that is different at every pixel, so what would be bands is dust.
  float grain(vec2 at) { return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))); }
`;

const CARRIED = /* glsl */ `
  uniform vec4 movers[${MOVERS}];
  uniform vec3 moved[${MOVERS}];
  uniform vec3 road[${MOVERS}];
  uniform int moverCount;
  /** Whether what is here is part of something that moves, and not the road under it. */
  bool carried(vec3 here, int i) {
    vec3 off = here - movers[i].xyz;
    return dot(off, off) < movers[i].w * movers[i].w && off.y - dot(road[i].xy, off.xz) > -road[i].z;
  }
`;

const VIEW_AT = /* glsl */ `
  uniform sampler2D depths;
  uniform mat4 unproject;
  vec3 viewAt(vec2 uv) {
    vec4 p = unproject * vec4(uv * 2.0 - 1.0, texture2D(depths, uv).r * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
`;

// Few, since what is shown is the average of the last fifteen frames of them.
const BOUNCES = 2;
const BOUNCE_STEPS = 8;
/**
 * Light that has come off something else first, found by tracing rays through
 * the picture: from each point a few go out over the half of the world it faces.
 * One that meets something brings back that thing's colour, so grass throws green
 * up under a bike and a lit wall warms the pavement; one that gets away saw sky.
 * One more goes toward the sun, for the last hand's breadth of shadow where a tyre
 * or a boot meets the ground, which is finer than the shadow map can hold.
 *
 * Nothing off the screen can be met, which is the price of not having the whole
 * world to trace.
 */
const TRACE = /* glsl */ `
  layout(location = 0) out vec4 light;
  layout(location = 1) out vec4 shade;
  layout(location = 2) out vec4 gloss;
  in vec2 vUv;
  uniform sampler2D scene;
  uniform mat4 project;
  uniform mat3 toView;
  uniform float wet;
  uniform vec3 toSun;
  uniform vec2 texel;
  uniform float frame;
  ${VIEW_AT}
  ${GRAIN}
  /** What a level wet surface at p shows, found by walking across the picture. */
  vec4 mirrored(vec3 p, vec3 up) {
    vec3 ray = reflect(normalize(p), up);
    // A film of water on tarmac is not quite flat, so what is far off is drawn
    // out toward you. That stretch is most of what makes a road look wet.
    float jitter = fract(grain(gl_FragCoord.xy) + frame * 0.61803399);
    ray = normalize(ray + up * (jitter - 0.5) * 0.05);
    float at = 0.25 + jitter * 0.3;
    float was = 0.0;
    for (int i = 0; i < 24; i++) {
      vec3 q = p + ray * at;
      vec4 c = project * vec4(q, 1.0);
      vec2 uv = c.xy / c.w * 0.5 + 0.5;
      if (c.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
      float behind = viewAt(uv).z - q.z;
      if (behind > 0.0 && behind < 0.6 + at * 0.16) {
        // Back up to where it went in.
        float near = was, far = at;
        for (int k = 0; k < 5; k++) {
          float mid = (near + far) * 0.5;
          vec4 m = project * vec4(p + ray * mid, 1.0);
          uv = m.xy / m.w * 0.5 + 0.5;
          if (viewAt(uv).z > (p + ray * mid).z) far = mid; else near = mid;
        }
        vec2 inset = min(uv, 1.0 - uv);
        return vec4(min(texture(scene, uv).rgb, vec3(12.0)), smoothstep(0.0, 0.08, inset.x) * smoothstep(0.0, 0.04, inset.y));
      }
      was = at;
      at *= 1.27;
      at += 0.05;
    }
    return vec4(0.0);
  }
  vec2 seenAt(vec3 q) { vec4 c = project * vec4(q, 1.0); return c.xy / c.w * 0.5 + 0.5; }
  void main() {
    vec3 p = viewAt(vUv);
    float away = -p.z;
    light = vec4(0.0);
    shade = vec4(1.0, 1.0, away, 1.0);
    gloss = vec4(0.0);
    // The road says in its alpha how wet it is. Nothing else writes less than 1.
    if (wet > 0.0 && away < 220.0 && texture(scene, vUv).a < 0.97) {
      gloss = mirrored(p, normalize(toView * vec3(0.0, 1.0, 0.0)));
      gloss.rgb *= gloss.a;
    }
    if (away > 150.0) return;
    vec3 r = viewAt(vUv + vec2(texel.x, 0.0)) - p, l = p - viewAt(vUv - vec2(texel.x, 0.0));
    vec3 u = viewAt(vUv + vec2(0.0, texel.y)) - p, d = p - viewAt(vUv - vec2(0.0, texel.y));
    // Which way the surface faces, from whichever neighbours are on it.
    vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
    vec3 across = normalize(abs(n.y) < 0.9 ? cross(n, vec3(0.0, 1.0, 0.0)) : cross(n, vec3(1.0, 0.0, 0.0)));
    vec3 over = cross(n, across);
    // Different every frame as well as every pixel; the next pass averages them.
    float dice = fract(grain(gl_FragCoord.xy) + frame * 0.61803399);
    float lift = 0.012 + away * 0.0016;
    vec3 from = p + n * lift;

    vec3 gathered = vec3(0.0);
    float open = 0.0;
    for (int i = 0; i < ${BOUNCES}; i++) {
      // Spread by how much light would arrive from each way.
      float e = (float(i) + dice) / float(${BOUNCES});
      float a = 6.2831853 * fract(float(i) * 0.61803399 + dice * 7.0);
      vec3 ray = across * cos(a) * sqrt(e) + over * sin(a) * sqrt(e) + n * sqrt(1.0 - e);
      float at = 0.05 + 0.06 * dice, met = 0.0;
      for (int k = 0; k < ${BOUNCE_STEPS}; k++) {
        vec3 q = from + ray * at;
        vec2 uv = seenAt(q);
        if (q.z > -0.1 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
        float behind = viewAt(uv).z - q.z;
        if (behind > lift && behind < 0.25 + at * 0.9) {
          met = 1.0 - smoothstep(1.5, 6.0, at);
          // A lamp seen by one ray in five is a speckle. Nothing brings back more
          // than a sunlit wall would.
          gathered += min(texture(scene, uv).rgb, vec3(3.0)) * (1.0 - smoothstep(3.0, 7.0, at));
          break;
        }
        at *= 1.72;
      }
      open += 1.0 - met;
    }
    light.rgb = gathered / float(${BOUNCES});
    shade.r = mix(open / float(${BOUNCES}), 1.0, smoothstep(70.0, 150.0, away));

    float facing = dot(n, toSun);
    if (facing > 0.02 && away < 60.0) {
      float reach = 0.35 + away * 0.02;
      for (int k = 0; k < 7; k++) {
        vec3 q = from + toSun * reach * (float(k) + dice) / 7.0;
        vec2 uv = seenAt(q);
        float behind = viewAt(uv).z - q.z;
        if (behind > lift * 0.7 && behind < 0.3 + away * 0.01) { shade.g = smoothstep(35.0, 60.0, away); break; }
      }
    }
  }
`;

/**
 * Smooths the edges, by averaging the picture with the ones before it.
 *
 * Each is drawn from a place a fraction of a dot to one side of the last, so over
 * eight of them every edge has been looked at from eight places. It takes the place
 * of drawing everything at four times the size and folding it down, which cost
 * three to five milliseconds here, and it quiets what that could not: wires, leaves
 * and the sparkle on a wet road.
 */
const STEADY = /* glsl */ `
  layout(location = 0) out vec4 calm;
  /** How far each dot has come across the picture since the last one, for whoever else wants it. */
  layout(location = 1) out vec4 going;
  in vec2 vUv;
  uniform sampler2D scene;
  uniform sampler2D depths;
  uniform sampler2D before;
  uniform mat4 unprojectWorld;
  uniform mat4 wasProjected;
  uniform vec2 texel;
  uniform bool fresh;
  ${CARRIED}
  // Averaged as the eye would see them, or one lamp outweighs seven darks.
  vec3 tame(vec3 c) { return c / (1.0 + max(c.r, max(c.g, c.b))); }
  vec3 wild(vec3 c) { return c / max(0.002, 1.0 - max(c.r, max(c.g, c.b))); }
  // Brightness and two colours, which vary far less together than red, green and blue.
  vec3 apart(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
  vec3 joined(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
  vec3 sharp(vec2 uv) {
    // Read between the dots without softening: it is read again every frame, and
    // what is lost each time adds up.
    vec2 at = uv / texel, middle = floor(at - 0.5) + 0.5, f = at - middle;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
    vec2 t0 = (middle - 1.0) * texel, t3 = (middle + 2.0) * texel, t12 = (middle + w2 / w12) * texel;
    vec4 sum = vec4(tame(texture(before, vec2(t12.x, t0.y)).rgb), 1.0) * (w12.x * w0.y)
      + vec4(tame(texture(before, vec2(t0.x, t12.y)).rgb), 1.0) * (w0.x * w12.y)
      + vec4(tame(texture(before, t12).rgb), 1.0) * (w12.x * w12.y)
      + vec4(tame(texture(before, vec2(t3.x, t12.y)).rgb), 1.0) * (w3.x * w12.y)
      + vec4(tame(texture(before, vec2(t12.x, t3.y)).rgb), 1.0) * (w12.x * w3.y);
    return max(sum.rgb / sum.a, vec3(0.0));
  }
  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy), edge = textureSize(scene, 0) - 1, nearest = ivec2(0);
    vec4 now = texelFetch(scene, at, 0);
    now.rgb = max(now.rgb, vec3(0.0));
    vec3 here = apart(tame(now.rgb)), sum = here, squares = here * here;
    float depth = texelFetch(depths, at, 0).r;
    const ivec2 BESIDE[4] = ivec2[](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
    const ivec2 CORNER[4] = ivec2[](ivec2(1, 1), ivec2(-1, 1), ivec2(1, -1), ivec2(-1, -1));
    for (int i = 0; i < 4; i++) {
      vec3 c = apart(tame(max(texelFetch(scene, clamp(at + BESIDE[i], ivec2(0), edge), 0).rgb, vec3(0.0))));
      sum += c;
      squares += c * c;
      // Whatever is nearest says which way an edge is going, or the outline of a
      // bike stays behind with the road.
      float d = texelFetch(depths, clamp(at + CORNER[i], ivec2(0), edge), 0).r;
      if (d < depth) { depth = d; nearest = CORNER[i]; }
    }
    calm = now;
    going = vec4(0.0);
    vec2 from = vUv + vec2(nearest) * texel;
    vec4 world = unprojectWorld * vec4(from * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec3 spot = world.xyz / world.w;
    for (int i = 0; i < moverCount; i++) if (carried(spot, i)) { spot -= moved[i]; break; }
    vec4 then = wasProjected * vec4(spot, 1.0);
    if (then.w <= 0.0) return;
    vec2 uv = then.xy / then.w * 0.5 + 0.5 + (vUv - from);
    going = vec4(vUv - uv, then.w, 1.0);
    if (fresh || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
    // It may not be anything that is not round about here now. Whatever came out
    // from behind something is thrown away by that, and so is a trail.
    vec3 mean = sum / 5.0, wide = 1.3 * sqrt(max(squares / 5.0 - mean * mean, vec3(0.0))) + 0.0015;
    vec3 was = apart(sharp(uv)), off = (was - mean) / wide;
    float out_ = max(abs(off.x), max(abs(off.y), abs(off.z)));
    if (out_ > 1.0) was = mean + (was - mean) / out_;
    float far = length((uv - vUv) / texel);
    float share = mix(0.09, 0.22, smoothstep(2.0, 60.0, far));
    calm.rgb = wild(clamp(joined(mix(was, here, share)), 0.0, 0.995));
    // How wet it is, for the reflections, has edges as well.
    calm.a = mix(texture(before, uv).a, now.a, 0.25);
  }
`;

/** Averages the traces and the haze over the last dozen frames, following the ground as it goes by. */
const SETTLE = /* glsl */ `
  layout(location = 0) out vec4 light;
  layout(location = 1) out vec4 shade;
  layout(location = 2) out vec4 haze;
  layout(location = 3) out vec4 gloss;
  in vec2 vUv;
  uniform sampler2D newLight;
  uniform sampler2D newShade;
  uniform sampler2D newHaze;
  uniform sampler2D oldHaze;
  uniform sampler2D newGloss;
  uniform sampler2D oldGloss;
  uniform sampler2D oldLight;
  uniform sampler2D oldShade;
  uniform sampler2D going;
  uniform vec2 texel;
  void main() {
    light = texture(newLight, vUv);
    shade = texture(newShade, vUv);
    haze = texture(newHaze, vUv);
    gloss = texture(newGloss, vUv);
    vec4 come = texture(going, vUv);
    vec2 uv = vUv - come.xy;
    if (come.a < 0.5 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return;
    vec4 was = texture(oldShade, uv);
    // Somewhere else now, or it was hidden before: what was there is no use here.
    if (abs(was.b - come.z) > 0.12 + come.z * 0.03) return;
    // And never further from what is here now than the neighbours are.
    vec4 low = shade, high = shade, lowL = light, highL = light, lowH = haze, highH = haze, lowG = gloss, highG = gloss;
    const vec2 ROUND[4] = vec2[](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
    for (int i = 0; i < 4; i++) {
      vec2 by = vUv + ROUND[i] * texel * 1.4;
      vec4 s = texture(newShade, by), g = texture(newLight, by), h = texture(newHaze, by), m = texture(newGloss, by);
      low = min(low, s); high = max(high, s);
      lowL = min(lowL, g); highL = max(highL, g);
      lowH = min(lowH, h); highH = max(highH, h);
      lowG = min(lowG, m); highG = max(highG, m);
    }
    light = mix(light, clamp(texture(oldLight, uv), lowL, highL), 0.94);
    shade.rg = mix(shade.rg, clamp(was.rg, low.rg, high.rg), 0.94);
    haze = mix(haze, clamp(texture(oldHaze, uv), lowH, highH), 0.9);
    gloss = mix(gloss, clamp(texture(oldGloss, uv), lowG, highG), 0.8);
  }
`;

const HAZE_STEPS = 9;
const BEAM_STEPS = 5;
const HAZE = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  uniform sampler2D depths;
  uniform mat4 unprojectWorld;
  uniform vec3 eye;
  uniform sampler2D sunMap;
  uniform mat4 sunMatrix;
  uniform vec3 toSun;
  uniform vec3 sunLight;
  uniform vec3 airLight;
  uniform float density;
  uniform float floorAt;
  uniform float lift;
  uniform float time;
  uniform float frame;
  uniform int beamCount;
  uniform vec3 beamAt[${BEAMS}];
  uniform vec3 beamToward[${BEAMS}];
  uniform vec3 beamTint[${BEAMS}];
  uniform vec3 beamShape[${BEAMS}];
  ${GRAIN}
  float lit(vec3 p) {
    vec4 s = sunMatrix * vec4(p, 1.0);
    s.xyz /= s.w;
    if (any(lessThan(s.xy, vec2(0.0))) || any(greaterThan(s.xy, vec2(1.0))) || s.z > 1.0) return 1.0;
    return step(s.z - 0.002, unpackRGBAToDepth(texture2D(sunMap, s.xy)));
  }
  float puff(vec3 p) {
    vec3 q = p * 0.055 + vec3(time * 0.06, 0.0, time * 0.035);
    return 0.5 + 0.25 * sin(q.x + sin(q.z * 1.7) * 1.3) * sin(q.z * 1.1 + q.y * 2.0) + 0.25 * sin(q.x * 2.3 + q.z * 1.9 + sin(q.y * 3.0 + q.x));
  }
  void main() {
    vec4 far = unprojectWorld * vec4(vUv * 2.0 - 1.0, texture2D(depths, vUv).r * 2.0 - 1.0, 1.0);
    vec3 ray = far.xyz / far.w - eye;
    float away = length(ray);
    ray /= away;
    float end = min(away, 190.0);
    // Close steps near the eye and long ones further off.
    float jitter = fract(grain(gl_FragCoord.xy) + frame * 0.61803399);
    float facing = dot(ray, toSun);
    float g = 0.76;
    float forward = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * facing, 1.5) * 0.0796;
    vec3 gathered = vec3(0.0);
    float through = 1.0;
    float before = 0.0;
    for (int i = 0; i < ${HAZE_STEPS}; i++) {
      float t = (float(i) + jitter) / float(${HAZE_STEPS});
      float at = end * t * (0.35 + 0.65 * t);
      vec3 p = eye + ray * at;
      float thick = density * exp(-max(0.0, p.y - floorAt) / lift) * (0.45 + puff(p));
      float span = at - before;
      before = at;
      float lost = exp(-thick * span);
      gathered += through * (1.0 - lost) * (sunLight * forward * lit(p) * 9.0 + airLight);
      through *= lost;
    }
    // The beams are near and narrow, and the steps above are too long for them.
    // Each gets its own few, spread over the stretch of the ray that is close.
    for (int b = 0; b < beamCount; b++) {
      vec3 to = beamAt[b] - eye;
      float along = dot(to, ray);
      float reach = 2.2 / beamShape[b].z + 1.0;
      if (length(to - ray * along) > reach) continue;
      float from = max(0.0, along - reach);
      float till = min(away, along + reach);
      if (till <= from) continue;
      // Closer together the nearer they are to the lamp, where nearly all of it is.
      // Evenly spread, one dot caught that and the next did not, and against a dark
      // sky it was a weave. A headlight's reaches further, and is nearer to even.
      float gap = max(length(to - ray * along), max(0.3, reach * reach * 0.02));
      float a = atan((from - along) / gap), fan = atan((till - along) / gap) - a;
      float glow = 0.0;
      // The tangent of each angle from the one before it, which is five fewer to work out.
      float each = tan(fan / float(${BEAM_STEPS}));
      float t = tan(a + fan * jitter / float(${BEAM_STEPS}));
      for (int i = 0; i < ${BEAM_STEPS}; i++) {
        vec3 v = eye + ray * (along + gap * t) - beamAt[b];
        float d = length(v);
        float inside = smoothstep(beamShape[b].x, beamShape[b].y, dot(v / max(d, 0.001), beamToward[b]));
        glow += inside * exp(-d * beamShape[b].z) / (1.0 + d * 0.35) * (1.0 + t * t);
        t = (t + each) / (1.0 - t * each);
      }
      gathered += beamTint[b] * glow * gap * fan / float(${BEAM_STEPS}) * (0.03 + density * 14.0);
    }
    gl_FragColor = vec4(gathered, through);
  }
`;

const COMBINE = /* glsl */ `
  varying vec2 vUv;
  uniform mat3 toView;
  uniform float wet;
  uniform sampler2D scene;
  uniform sampler2D light;
  uniform sampler2D shade;
  uniform sampler2D haze;
  uniform sampler2D gloss;
  uniform vec2 halfTexel;
  ${VIEW_AT}
  ${GRAIN}
  void main() {
    vec3 here = viewAt(vUv);
    float away = -here.z;
    // The shade and the haze are half size. In the middle of a surface what the
    // card makes of the four nearest will do.
    vec4 four = texture2D(shade, vUv);
    vec2 open = four.rg;
    vec3 bounced = texture2D(light, vUv).rgb;
    vec4 air = texture2D(haze, vUv);
    vec4 seen = wet > 0.0 ? texture2D(gloss, vUv) : vec4(0.0);
    // At the edge of one, only those at about the same distance count, or the shade
    // of a kerb leaks onto the sky behind it.
    if (abs(four.b - away) > 0.02 + away * 0.012) {
      open = vec2(0.0);
      bounced = vec3(0.0);
      air = seen = vec4(0.0);
      float total = 0.0;
      for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
        vec2 at = vUv + (vec2(x, y) - 0.5) * halfTexel * 1.3;
        vec3 s = texture2D(shade, at).rgb;
        float w = 1.0 / (0.02 + abs(s.b - away) / max(1.0, away * 0.06));
        open += s.rg * w;
        bounced += texture2D(light, at).rgb * w;
        air += texture2D(haze, at) * w;
        if (wet > 0.0) seen += texture2D(gloss, at) * w;
        total += w;
      }
      open /= total;
      bounced /= total;
      air /= total;
      seen /= total;
    }
    vec4 drawn = texture2D(scene, vUv);
    vec3 colour = drawn.rgb;
    float shine = clamp(1.0 - drawn.a, 0.0, 1.0);
    if (wet > 0.0 && shine > 0.03) {
      vec3 up = normalize(toView * vec3(0.0, 1.0, 0.0));
      float glance = (0.04 + 0.96 * pow(1.0 - max(dot(up, -normalize(here)), 0.0), 4.0)) * shine;
      colour = colour * (1.0 - seen.a * glance) + seen.rgb * glance;
    }
    // Shade is the absence of sky light. Something lit hard by the sun barely
    // notices it.
    float bright = dot(colour, vec3(0.2126, 0.7152, 0.0722));
    // What little colour of its own the surface shows, to tint what lands on it.
    vec3 own = colour / (bright + 0.12) * smoothstep(0.0, 0.06, bright + 0.02);
    colour *= mix(open.r, 1.0, smoothstep(0.8, 3.0, bright)) * mix(1.0, open.g, 0.62);
    colour += bounced * own * 0.22;
    gl_FragColor = vec4(colour * air.a + air.rgb, 1.0);
  }
`;

const BLUR_TAPS = 12;
const BLUR = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D picture;
  uniform sampler2D depths;
  uniform sampler2D going;
  uniform float shutter;
  uniform vec2 texel;
  ${CARRIED}
  ${GRAIN}
  void main() {
    float depth = texture2D(depths, vUv).r;
    vec2 step_ = texture2D(going, vUv).xy * shutter;
    float far = length(step_);
    if (far < texel.x * 0.75) { gl_FragColor = texture2D(picture, vUv); return; }
    step_ *= min(far, 0.05) / far;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    float jitter = grain(gl_FragCoord.xy) - 0.5;
    for (int i = 0; i < ${BLUR_TAPS}; i++) {
      float t = (float(i) + 0.5 + jitter) / float(${BLUR_TAPS}) - 0.5;
      vec2 uv = clamp(vUv + step_ * t, vec2(0.001), vec2(0.999));
      // What is in front of this pixel is not part of its streak: a sharp bike
      // must not smear into the road behind it.
      float w = texture2D(depths, uv).r < depth - (1.0 - depth) * 0.35 ? 0.02 : 1.0;
      sum += texture2D(picture, uv).rgb * w;
      total += w;
    }
    gl_FragColor = vec4(sum / total, 1.0);
  }
`;

const FINISH = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D picture;
  uniform sampler2D glow;
  uniform bool glows;
  uniform vec2 texel;
  uniform float exposure;
  uniform float rush;
  uniform float rain;
  uniform float time;
  uniform vec3 low;
  uniform vec3 high;
  uniform float drain;
  ${SHIMMER}
  ${GRAIN}
  const mat3 INTO = ${glslMatrix(AGX_IN)};
  const mat3 OUT_OF = ${glslMatrix(AGX_OUT)};
  vec3 agx(vec3 c) {
    c = clamp(log2(max(INTO * c, vec3(1e-10))), ${EV[0].toFixed(5)}, ${EV[1].toFixed(6)});
    c = (c - ${EV[0].toFixed(5)}) / ${(EV[1] - EV[0]).toFixed(6)};
    vec3 c2 = c * c, c4 = c2 * c2;
    c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;
    c = pow(max(c, 0.0), vec3(${LOOK.power}));
    c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, ${LOOK.saturation});
    return OUT_OF * c;
  }
  /** Drops on the lens: which way each bends the picture. */
  vec2 beads(vec2 uv, float size, float rate) {
    vec2 grid = uv * vec2(size * texel.y / texel.x, size);
    vec2 cell = floor(grid);
    vec3 dice = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9)))) * 43758.5453);
    float age = fract(time * rate * (0.5 + dice.z) + dice.x);
    // The wind of the ride pushes them outward and off.
    vec2 off = fract(grid) - 0.3 - dice.xy * 0.4 - normalize(uv - 0.5 + 0.001) * age * age * 0.25 * (0.3 + rush);
    float d = length(off * vec2(1.0, 0.85));
    float r = 0.06 + 0.13 * dice.y;
    // A drop bends light most toward its rim and hardly at all in the middle.
    float dome = smoothstep(r, r * 0.35, d);
    return off / r * dome * (1.0 - dome * 0.6) * smoothstep(1.0, 0.7, age) * step(dice.z, rain * 0.3);
  }
  void main() {
    vec2 vUv = vUv - (rain > 0.0 ? beads(vUv, 8.0, 0.35) * 0.075 + beads(vUv + 0.37, 15.0, 0.6) * 0.045 : vec2(0.0));
    vec2 out_ = vUv - 0.5;
    float edge = dot(out_, out_);
    // A wide lens pulls the colours apart a little at its corners.
    vec2 split = out_ * edge * (0.006 + 0.010 * rush);
    vec2 at = vUv + shimmer(vUv);
    vec3 c = vec3(texture2D(picture, at - split).r, texture2D(picture, at).g, texture2D(picture, at + split).b);
    vec3 round = (texture2D(picture, at + vec2(texel.x, 0.0)).rgb + texture2D(picture, at - vec2(texel.x, 0.0)).rgb
      + texture2D(picture, at + vec2(0.0, texel.y)).rgb + texture2D(picture, at - vec2(0.0, texel.y)).rgb) * 0.25;
    c = max(c + clamp((c - round) * 0.45, -0.12 * c - 0.02, 0.12 * c + 0.02), 0.0);
    // The glow goes on here rather than in a pass of its own over the whole picture.
    if (glows) c += texture2D(glow, vUv).rgb;
    c *= exposure;
    // In the dark an eye sees how bright a thing is and not what colour, and blue last.
    // Not where there is a lamp on it, which is what is redder than it is blue.
    float most = max(max(c.r, max(c.g, c.b)), 1e-4);
    float dark = (1.0 - smoothstep(0.03, 0.6, most)) * (1.0 - smoothstep(0.1, 0.6, (c.r - c.b) / most));
    c = mix(c, dot(c, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.62, 0.92, 1.85), drain * dark);
    c = agx(c);
    // Shadows one way and highlights the other, which is most of what a grade is.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c += low * (1.0 - smoothstep(0.0, 0.55, l)) + high * smoothstep(0.35, 1.0, l);
    c *= 1.0 - edge * (0.42 + 0.25 * rush);
    c += (grain(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.014;
    gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
  }
`;

// ---------------------------------------------------------------- pipeline

export interface PostFrame {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  /** Where the sun is seen, which is lower than where it is lit from. */
  toSun: THREE.Vector3;
  /** Headlights and lamps, for the haze to be lit by. */
  beams: BeamList | null;
  /** Flames, which go on after the blur, and the hot air behind them. */
  fire: Exhausts | null;
  /** Rain, sparks and names: whatever is too quick or too fine to be averaged. */
  over: THREE.Scene | null;
  dt: number;
  time: number;
  /** Height of the road by the rider, which is where the mist lies. */
  floor: number;
  /** 0 at a standstill to 1 flat out. */
  rush: number;
  /** How wet the road is, and how hard it is raining on the lens. */
  wet: number;
  rain: number;
}

const blanks = (): THREE.Vector3[] => Array.from({ length: BEAMS }, () => new THREE.Vector3());

/** `modern` shaders write to more than one target at once. */
const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, modern = false): FullScreenQuad =>
  new FullScreenQuad(new THREE.ShaderMaterial({
    vertexShader: modern ? VERTEX.replace('varying', 'out') : VERTEX,
    fragmentShader,
    uniforms,
    ...(modern && { glslVersion: THREE.GLSL3 }),
    depthTest: false,
    depthWrite: false,
  }));
const uniformsOf = (quad: FullScreenQuad): Record<string, THREE.IUniform> =>
  (quad.material as THREE.ShaderMaterial).uniforms;

export class Post {
  readonly movers = new MoverList();
  readonly bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.2, 0.5, 1);

  private world: THREE.WebGLRenderTarget;
  /** Traced light and shade, and with the haze the running average of both, turn about. */
  private readonly traced: THREE.WebGLRenderTarget;
  private settled: THREE.WebGLRenderTarget;
  private wasSettled: THREE.WebGLRenderTarget;
  private frames = 0;
  /** The world with its edges smoothed, this time and last. */
  private steady: THREE.WebGLRenderTarget;
  private wasSteady: THREE.WebGLRenderTarget;
  /** Nothing to average with yet. */
  private fresh = true;
  private readonly haze: THREE.WebGLRenderTarget;
  private readonly first: THREE.WebGLRenderTarget;
  private readonly second: THREE.WebGLRenderTarget;

  private readonly tracePass = pass(TRACE, {
    depths: { value: null }, unproject: { value: new THREE.Matrix4() }, scene: { value: null },
    project: { value: new THREE.Matrix4() }, toSun: { value: new THREE.Vector3() },
    texel: { value: new THREE.Vector2() }, frame: { value: 0 }, toView: { value: new THREE.Matrix3() }, wet: { value: 0 },
  }, true);
  private readonly steadyPass = pass(STEADY, {
    scene: { value: null }, depths: { value: null }, before: { value: null }, texel: { value: new THREE.Vector2() },
    unprojectWorld: { value: new THREE.Matrix4() }, wasProjected: { value: new THREE.Matrix4() }, fresh: { value: true },
    movers: { value: this.movers.at }, moved: { value: this.movers.moved }, road: { value: this.movers.road }, moverCount: { value: 0 },
  }, true);
  private readonly settlePass = pass(SETTLE, {
    newLight: { value: null }, newShade: { value: null }, oldLight: { value: null }, oldShade: { value: null },
    newHaze: { value: null }, oldHaze: { value: null }, newGloss: { value: null }, oldGloss: { value: null },
    going: { value: null }, texel: { value: new THREE.Vector2() },
  }, true);
  private readonly hazePass = pass(HAZE, {
    depths: { value: null }, unprojectWorld: { value: new THREE.Matrix4() }, eye: { value: new THREE.Vector3() },
    sunMap: { value: null }, sunMatrix: { value: new THREE.Matrix4() }, toSun: { value: new THREE.Vector3() },
    sunLight: { value: new THREE.Color() }, airLight: { value: new THREE.Color() },
    density: { value: 0 }, floorAt: { value: 0 }, lift: { value: 14 }, time: { value: 0 }, frame: { value: 0 },
    beamCount: { value: 0 }, beamAt: { value: blanks() }, beamToward: { value: blanks() }, beamTint: { value: blanks() }, beamShape: { value: blanks() },
  });
  private readonly combinePass = pass(COMBINE, {
    scene: { value: null }, light: { value: null }, shade: { value: null }, haze: { value: null }, gloss: { value: null }, depths: { value: null },
    unproject: { value: new THREE.Matrix4() }, halfTexel: { value: new THREE.Vector2() },
    toView: { value: new THREE.Matrix3() }, wet: { value: 0 },
  });
  private readonly blurPass = pass(BLUR, {
    picture: { value: null }, depths: { value: null }, going: { value: null }, shutter: { value: 0 },
    texel: { value: new THREE.Vector2() },
  });
  private readonly finishPass = pass(FINISH, {
    picture: { value: null }, glow: { value: null }, glows: { value: false }, texel: { value: new THREE.Vector2() }, exposure: { value: 1 }, rush: { value: 0 }, rain: { value: 0 },
    time: { value: 0 }, low: { value: new THREE.Vector3() }, high: { value: new THREE.Vector3() }, drain: { value: 0 },
    heatCount: { value: 0 }, heat: { value: Array.from({ length: HOT_SPOTS }, () => new THREE.Vector4()) },
  });

  private readonly projected = new THREE.Matrix4();
  private readonly wasProjected = new THREE.Matrix4();
  private readonly wasEye = new THREE.Vector3(Infinity, 0, 0);
  private readonly eye = new THREE.Vector3();
  private full = true;

  constructor(private readonly renderer: THREE.WebGLRenderer, preset: SkyPreset) {
    // Three gives this pass a step instead: all of the glow a hair above where it
    // starts and none a hair below, which is a line across any sky that fades
    // through it. This lets as much through in all, but comes on by degrees.
    (this.bloom.highPassUniforms as Record<string, THREE.IUniform>).smoothWidth!.value = 1;
    this.world = this.worldTarget();
    this.keepGlowApart();
    this.roundOffGlow();
    const several = (count: number) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, count });
    const plain = (type: THREE.TextureDataType = THREE.HalfFloatType) =>
      new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    this.traced = several(3);
    this.settled = several(4);
    this.wasSettled = several(4);
    this.steady = several(2);
    this.wasSteady = several(2);
    this.haze = plain();
    this.first = plain();
    this.second = plain();
    this.setSky(preset);
  }

  /** The last thing the glow does is lay itself over the picture. The finish does that. */
  private keepGlowApart(): void {
    const { bloom } = this;
    const quad = bloom.fsQuad;
    const draw = quad.render.bind(quad);
    quad.render = (renderer) => {
      if (quad.material !== bloom.blendMaterial) draw(renderer);
    };
  }

  /**
   * Each size of the glow is spread by a bell curve that three cuts off a third of the
   * way down its side, and what is left of that is a square: every lamp a long way off
   * in the dark had a box round it. This one gets to nothing by the time it stops.
   */
  private roundOffGlow(): void {
    for (const { uniforms } of this.bloom.separableBlurMaterials) {
      const curve = uniforms.gaussianCoefficients!;
      const reach = (curve.value as number[]).length;
      curve.value = Array.from({ length: reach }, (_, i) => Math.exp(-0.5 * (i / (reach * 0.42)) ** 2));
    }
  }

  private worldTarget(): THREE.WebGLRenderTarget {
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    return target;
  }

  setSky(preset: SkyPreset): void {
    const haze = uniformsOf(this.hazePass);
    const { mist } = preset;
    haze.density!.value = mist.density;
    haze.lift!.value = mist.lift;
    (haze.sunLight!.value as THREE.Color).set(preset.sun).multiplyScalar(preset.sunIntensity * mist.shafts);
    (haze.airLight!.value as THREE.Color).set(preset.fog).multiplyScalar(mist.glow);
    const finish = uniformsOf(this.finishPass);
    finish.exposure!.value = preset.exposure;
    (finish.low!.value as THREE.Vector3).set(...preset.grade.low);
    (finish.high!.value as THREE.Vector3).set(...preset.grade.high);
    finish.drain!.value = preset.grade.drain ?? 0;
  }

  /** All of it, or only the drawing, the glow and the grade. */
  setFull(full: boolean): void {
    this.full = full;
    this.fresh = true;
  }

  /** The next picture has nothing to do with the last: do not blur or average across the two. */
  cut(): void {
    this.wasEye.set(Infinity, 0, 0);
  }

  /** In real pixels. */
  setSize(width: number, height: number): void {
    const halfW = Math.max(1, Math.floor(width / 2));
    const halfH = Math.max(1, Math.floor(height / 2));
    this.world.setSize(width, height);
    this.steady.setSize(width, height);
    this.wasSteady.setSize(width, height);
    this.fresh = true;
    (uniformsOf(this.steadyPass).texel!.value as THREE.Vector2).set(1 / width, 1 / height);
    this.first.setSize(width, height);
    this.second.setSize(width, height);
    for (const t of [this.traced, this.settled, this.wasSettled]) t.setSize(halfW, halfH);
    this.haze.setSize(halfW, halfH);
    this.bloom.setSize(width, height);
    (uniformsOf(this.tracePass).texel!.value as THREE.Vector2).set(1 / halfW, 1 / halfH);
    (uniformsOf(this.settlePass).texel!.value as THREE.Vector2).set(1 / halfW, 1 / halfH);
    (uniformsOf(this.combinePass).halfTexel!.value as THREE.Vector2).set(1 / halfW, 1 / halfH);
    (uniformsOf(this.blurPass).texel!.value as THREE.Vector2).set(1 / width, 1 / height);
    (uniformsOf(this.finishPass).texel!.value as THREE.Vector2).set(1 / width, 1 / height);
  }

  private draw(quad: FullScreenQuad, target: THREE.WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(target);
    quad.render(this.renderer);
  }

  /** Compile what is in the scene for the target it will be drawn into, and draw it if asked. */
  prepare(scene: THREE.Scene, camera: THREE.Camera, draw = false): void {
    this.renderer.setRenderTarget(this.world);
    this.renderer.compile(scene, camera);
    if (draw) this.renderer.render(scene, camera);
    this.renderer.setRenderTarget(null);
  }

  /** Draw what goes over the picture onto what it goes over, which is not the same to the driver. */
  prepareOver(over: THREE.Scene, camera: THREE.Camera): void {
    overlay(this.renderer, over, this.full ? this.second : this.world, camera, null);
    this.renderer.setRenderTarget(null);
  }

  render(frame: PostFrame): void {
    const { renderer } = this;
    const { scene, camera, sun, dt, time } = frame;
    renderer.setRenderTarget(this.world);
    renderer.clear();
    const { elements } = camera.projectionMatrix;
    const [x, y] = [elements[8]!, elements[9]!];
    if (this.full) {
      // A fraction of a dot to one side, a different one each time.
      const [dx, dy] = NUDGES[this.frames % NUDGES.length]!;
      elements[8] = x + (dx * 2) / this.world.width;
      elements[9] = y + (dy * 2) / this.world.height;
    }
    renderer.render(scene, camera);
    elements[8] = x;
    elements[9] = y;

    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.projected.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // A cut is not a movement.
    if (this.eye.distanceTo(this.wasEye) > JUMP) {
      this.wasProjected.copy(this.projected);
      this.fresh = true;
    }

    let picture = this.world;
    const depths = this.world.depthTexture;
    const sunMap = sun.shadow.map?.texture ?? null;
    if (this.full && sunMap) {
      const steady = uniformsOf(this.steadyPass);
      steady.scene!.value = this.world.texture;
      steady.depths!.value = depths;
      steady.before!.value = this.wasSteady.texture;
      (steady.unprojectWorld!.value as THREE.Matrix4).copy(this.projected).invert();
      (steady.wasProjected!.value as THREE.Matrix4).copy(this.wasProjected);
      steady.moverCount!.value = this.movers.count;
      steady.fresh!.value = this.fresh;
      this.fresh = false;
      this.draw(this.steadyPass, this.steady);
      const going = this.steady.textures[1]!;

      const trace = uniformsOf(this.tracePass);
      trace.depths!.value = depths;
      trace.scene!.value = this.steady.texture;
      (trace.unproject!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (trace.project!.value as THREE.Matrix4).copy(camera.projectionMatrix);
      (trace.toSun!.value as THREE.Vector3).copy(sun.position).sub(sun.target.position)
        .transformDirection(camera.matrixWorldInverse);
      trace.frame!.value = this.frames++ % 64;
      (trace.toView!.value as THREE.Matrix3).setFromMatrix4(camera.matrixWorldInverse);
      trace.wet!.value = frame.wet;
      this.draw(this.tracePass, this.traced);

      const haze = uniformsOf(this.hazePass);
      haze.depths!.value = depths;
      (haze.unprojectWorld!.value as THREE.Matrix4).copy(this.projected).invert();
      (haze.eye!.value as THREE.Vector3).copy(this.eye);
      haze.sunMap!.value = sunMap;
      (haze.sunMatrix!.value as THREE.Matrix4).copy(sun.shadow.matrix);
      (haze.toSun!.value as THREE.Vector3).copy(frame.toSun);
      haze.floorAt!.value = frame.floor;
      haze.time!.value = time;
      haze.frame!.value = this.frames % 64;
      haze.beamCount!.value = frame.beams?.count ?? 0;
      if (frame.beams) {
        haze.beamAt!.value = frame.beams.at;
        haze.beamToward!.value = frame.beams.toward;
        haze.beamTint!.value = frame.beams.tint;
        haze.beamShape!.value = frame.beams.shape;
      }
      this.draw(this.hazePass, this.haze);

      const settle = uniformsOf(this.settlePass);
      [settle.newLight!.value, settle.newShade!.value, settle.newGloss!.value] = this.traced.textures;
      settle.newHaze!.value = this.haze.texture;
      [settle.oldLight!.value, settle.oldShade!.value, settle.oldHaze!.value, settle.oldGloss!.value] = this.wasSettled.textures;
      settle.going!.value = going;
      this.draw(this.settlePass, this.settled);

      const combine = uniformsOf(this.combinePass);
      combine.scene!.value = this.steady.texture;
      [combine.light!.value, combine.shade!.value, combine.haze!.value, combine.gloss!.value] = this.settled.textures;
      combine.depths!.value = depths;
      (combine.unproject!.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (combine.toView!.value as THREE.Matrix3).setFromMatrix4(camera.matrixWorldInverse);
      combine.wet!.value = frame.wet;
      this.draw(this.combinePass, this.first);
      [this.settled, this.wasSettled] = [this.wasSettled, this.settled];
      [this.steady, this.wasSteady] = [this.wasSteady, this.steady];

      const blur = uniformsOf(this.blurPass);
      blur.picture!.value = this.first.texture;
      blur.depths!.value = depths;
      blur.going!.value = going;
      // Half of a sixtieth of a second, whatever this frame took: at thirty a
      // second the streaks should be as long as at a hundred and twenty.
      blur.shutter!.value = dt > 0 ? Math.min(1.2, 0.5 / (dt * 60)) : 0;
      this.draw(this.blurPass, this.second);
      picture = this.second;
    }

    // Before the glow, so that it glows.
    const inTheWay = picture === this.world ? null : depths;
    if (frame.over) overlay(renderer, frame.over, picture, camera, inTheWay);
    frame.fire?.draw(renderer, picture, camera, inTheWay);
    if (this.bloom.enabled) this.bloom.render(renderer, this.first, picture, dt, false);
    const finish = uniformsOf(this.finishPass);
    finish.picture!.value = picture.texture;
    finish.glows!.value = this.bloom.enabled;
    finish.glow!.value = this.bloom.renderTargetsHorizontal[0]!.texture;
    finish.rush!.value = this.full ? frame.rush : 0;
    finish.time!.value = time;
    finish.rain!.value = frame.rain;
    finish.heatCount!.value = frame.fire?.heat.count ?? 0;
    if (frame.fire) finish.heat!.value = frame.fire.heat.at;
    this.draw(this.finishPass, null);

    this.wasProjected.copy(this.projected);
    this.wasEye.copy(this.eye);
  }

  dispose(): void {
    for (const t of [this.world, this.steady, this.wasSteady, this.traced, this.settled, this.wasSettled, this.haze, this.first, this.second]) t.dispose();
    this.world.depthTexture?.dispose();
    for (const p of [this.steadyPass, this.tracePass, this.settlePass, this.hazePass, this.combinePass, this.blurPass, this.finishPass]) {
      (p.material as THREE.Material).dispose();
      p.dispose();
    }
    this.bloom.dispose();
  }
}
