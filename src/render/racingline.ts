// The line to take, painted on the road ahead and coloured by whether you are
// going too fast to take it.
//
// A strip of chevrons that belongs to the road, not to the rider: they stay
// where they are and are ridden over. Each is coloured by what you are doing
// now against what you ought to be doing by the time you get there, so a corner
// is red from a long way off and turns green as the brakes do their work.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';
import type { Track } from '../sim/track';
import type { Racer } from '../sim/types';
import { hideFromMirror } from './water';

export const LINE = {
  /** Metres between one row of points and the next. */
  row: 2,
  /** Where it starts fading in ahead of the front wheel, and has faded in. */
  near: [5, 17] as const,
  /** Where it starts fading out again, and is gone. */
  far: [150, 215] as const,
  halfWidth: 0.62,
  /** Metres of road to one chevron. */
  chevron: 3.4,
  /** Share over the pace at which it is properly amber, and properly red. */
  amber: 0.05,
  red: 0.18,
};

const GREEN = new THREE.Color(0.08, 0.72, 0.22);
const AMBER = new THREE.Color(1, 0.5, 0.03);
const RED = new THREE.Color(0.95, 0.05, 0.03);

/** What colour the line is where the pace is `pace` for somebody doing `speed`. */
export function lineColour(speed: number, pace: number, out = new THREE.Color()): THREE.Color {
  const over = speed / pace - 1;
  if (over <= LINE.amber) {
    return out.copy(GREEN).lerp(AMBER, clamp(over / LINE.amber + 1, 0, 1) ** 2);
  }
  return out.copy(AMBER).lerp(RED, clamp((over - LINE.amber) / (LINE.red - LINE.amber), 0, 1));
}

/** How solid it is this far ahead: nothing at the wheel, nothing at the horizon. */
export function lineFade(ahead: number): number {
  const { near, far } = LINE;
  return clamp((ahead - near[0]) / (near[1] - near[0]), 0, 1) * clamp((far[1] - ahead) / (far[1] - far[0]), 0, 1);
}

const ROWS = Math.ceil(LINE.far[1] / LINE.row) + 1;

const VERTEX = /* glsl */ `
  attribute vec4 tint;
  varying vec2 vUv;
  varying vec4 vTint;
  void main() {
    vUv = uv;
    vTint = tint;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float shown;
  varying vec2 vUv;
  varying vec4 vTint;
  void main() {
    float side = abs(vUv.x);
    // Pushed forward in the middle, which is what points it up the road.
    float along = vUv.y + side * 0.42;
    float grain = fwidth(along) + 1e-4;
    float into = fract(along);
    float bar = smoothstep(0.0, grain, into) * (1.0 - smoothstep(0.5 - grain, 0.5 + grain, into));
    // Far off a chevron is thinner than a pixel, and would crawl.
    bar = mix(bar, 0.5, smoothstep(0.3, 0.9, grain));
    float edge = 1.0 - smoothstep(1.0 - fwidth(side) * 1.5 - 0.02, 1.0, side);
    float solid = mix(0.13, 1.0, bar) * edge * vTint.a * shown;
    if (solid < 0.004) discard;
    gl_FragColor = vec4(vTint.rgb, solid);
  }
`;

export class RacingLine {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly at = new Float32Array(ROWS * 2 * 3);
  private readonly uv = new Float32Array(ROWS * 2 * 2);
  private readonly tint = new Float32Array(ROWS * 2 * 4);
  private on = true;
  /** Eased toward on or off, so it never just appears. */
  private shown = 0;
  private readonly colour = new THREE.Color();
  private readonly p = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };

  constructor() {
    const geometry = new THREE.BufferGeometry();
    for (const [name, array, size] of [
      ['position', this.at, 3], ['uv', this.uv, 2], ['tint', this.tint, 4],
    ] as const) {
      const attribute = new THREE.BufferAttribute(array, size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, attribute);
    }
    const index: number[] = [];
    for (let r = 0; r + 1 < ROWS; r++) {
      const a = r * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { shown: { value: 0 } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    }));
    this.mesh.name = 'racing-line';
    // It moves with the rider every frame, and is always in front of them.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    hideFromMirror(this.mesh);
  }

  setOn(on: boolean): void {
    this.on = on;
  }

  /** Lay it out ahead of `rider`. Call every frame. */
  update(track: Track, rider: Racer, dt: number): void {
    this.shown = damp(this.shown, this.on && rider.state === 'ride' ? 1 : 0, 7, dt);
    this.mesh.visible = this.shown > 0.01;
    if (!this.mesh.visible) return;
    this.mesh.material.uniforms.shown!.value = this.shown * 0.8;

    const { pace } = track;
    const { p, colour } = this;
    // Whole rows, so a chevron keeps its place on the road as you come up to it.
    const first = Math.ceil((rider.s + LINE.near[0]) / LINE.row) * LINE.row;
    const { at, uv, tint } = this;
    for (let r = 0; r < ROWS; r++) {
      const s = first + r * LINE.row;
      const lateral = pace.lineAt(s);
      lineColour(rider.speed, pace.speedAt(s), colour);
      const fade = lineFade(s - rider.s);
      for (let i = r * 2; i < r * 2 + 2; i++) {
        const side = i % 2 ? 1 : -1;
        track.toWorld(s, lateral + side * LINE.halfWidth, p);
        at[i * 3] = p.x;
        at[i * 3 + 1] = p.y + 0.03;
        at[i * 3 + 2] = p.z;
        uv[i * 2] = side;
        uv[i * 2 + 1] = s / LINE.chevron;
        tint[i * 4] = colour.r;
        tint[i * 4 + 1] = colour.g;
        tint[i * 4 + 2] = colour.b;
        tint[i * 4 + 3] = fade;
      }
    }
    const { position, uv: along, tint: tinted } = this.mesh.geometry.attributes;
    position!.needsUpdate = true;
    along!.needsUpdate = true;
    tinted!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
