// The people of a town who are only there to be seen: at café tables, at bus
// stops, on the phone in doorways, walking home.
//
// They are nobody's obstacle. Anyone a bike can hit comes from the simulation;
// these stay where a bike cannot go. So they can be drawn the cheap way: every
// copy of a person in one draw, each holding a pose read out of a texture. The
// poses are real ones (tools/town/people.mjs).

import * as THREE from 'three';
import people from './people.json';
import type { GlowField } from './glow';
import { GLOW_GLSL } from './glow';
import { loadLayers } from './layers';

export type Pose =
  | 'walk' | 'stroll' | 'idle' | 'idle_look_around' | 'talk' | 'listen' | 'phone_talk'
  | 'phone_text' | 'drink' | 'sit_chair_idle' | 'sit_table_idle' | 'newspaper' | 'work_table';

export const FIGURES: readonly { name: string; rig: string }[] = people.figures;
/** How far one cycle of each walk carries somebody, in metres a second. */
export const PACE = { walk: 1.42, stroll: 0.85 };

interface Clip { row: number; frames: number; fps: number }
const CLIPS = new Map<string, Clip>(people.clips.map((c) => [`${c.rig}/${c.name}`, c]));

export interface Person {
  /** Index into FIGURES. */
  who: number;
  pose: Pose;
  x: number;
  y: number;
  z: number;
  /** Which way they face: 0 looks along +z. */
  yaw: number;
  tall: number;
  /** Where in the pose they are, in seconds, so that no two move together. */
  phase: number;
  /** Clothes a little lighter or darker than the next copy of them. */
  shade: number;
}

/** What was loaded: shared by every town in every race. */
export interface PeopleKit {
  attributes: Record<string, THREE.BufferAttribute>;
  index: Uint32Array;
  poses: THREE.DataTexture;
  pictures: THREE.DataArrayTexture;
  dispose(): void;
}

export async function loadPeople(renderer: THREE.WebGLRenderer): Promise<PeopleKit | null> {
  try {
    const [got, pictures] = await Promise.all([
      fetch('/people/people.bin').then((r) => {
        if (!r.ok) throw new Error('no people');
        return r.arrayBuffer();
      }),
      loadLayers(renderer, [
        { url: '/people/people_0.webp', cols: 4, rows: 5 },
        { url: '/people/people_1.webp', cols: 4, rows: 4, count: FIGURES.length - 20 },
      ], { width: 512, height: 512, srgb: true, blank: [120, 110, 100, 255], repeat: false }),
    ]);
    const at = (name: keyof typeof people.table): [number, number] => people.table[name] as [number, number];
    const poses = new THREE.DataTexture(
      new Uint16Array(got, ...at('poses')), people.bones * 3, people.rows, THREE.RGBAFormat, THREE.HalfFloatType,
    );
    poses.needsUpdate = true;
    const attribute = (array: THREE.TypedArray, size: number, normalised: boolean): THREE.BufferAttribute =>
      new THREE.BufferAttribute(array, size, normalised);
    return {
      attributes: {
        position: attribute(new Int16Array(got, ...at('position')), 4, true),
        normal: attribute(new Int8Array(got, ...at('normal')), 4, true),
        uv: attribute(new Uint16Array(got, ...at('uv')), 2, true),
        joints: attribute(new Uint8Array(got, ...at('joints')), 4, false),
        weights: attribute(new Uint8Array(got, ...at('weights')), 4, true),
      },
      index: new Uint32Array(got, ...at('index')),
      poses,
      pictures,
      dispose() {
        poses.dispose();
        pictures.dispose();
      },
    };
  } catch (err) {
    console.warn('[motorush] townspeople unavailable, the streets will be quiet', err);
    return null;
  }
}

const VERTEX = /* glsl */ `
attribute vec4 joints;
attribute vec4 weights;
attribute vec4 pose;
uniform sampler2D poses;
varying vec2 vFace;
flat varying vec2 vWho;
varying vec3 vAt;
mat4 boneAt(float bone, int row) {
  int x = int(bone) * 3;
  vec4 a = texelFetch(poses, ivec2(x, row), 0);
  vec4 b = texelFetch(poses, ivec2(x + 1, row), 0);
  vec4 c = texelFetch(poses, ivec2(x + 2, row), 0);
  return mat4(a.x, b.x, c.x, 0.0, a.y, b.y, c.y, 0.0, a.z, b.z, c.z, 0.0, a.w, b.w, c.w, 1.0);
}
mat4 posed() {
  mat4 m = mat4(0.0);
  int now = int(pose.x);
  int next = int(pose.y);
  for (int i = 0; i < 3; i++) {
    if (weights[i] == 0.0) continue;
    m += (boneAt(joints[i], now) * (1.0 - pose.z) + boneAt(joints[i], next) * pose.z) * weights[i];
  }
  return m;
}
`;

const PLACE = `
transformed = (stance * vec4(position * ${people.reach.toFixed(3)}, 1.0)).xyz;`;

function wear(material: THREE.Material, kit: PeopleKit, glow: GlowField | null, lit: boolean): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.poses = { value: kit.poses };
    shader.uniforms.pictures = { value: kit.pictures };
    if (glow) Object.assign(shader.uniforms, glow.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${lit ? '' : 'mat4 stance = posed();'}${PLACE}
vFace = uv;
vWho = vec2(floor(pose.w), fract(pose.w));
#ifdef USE_INSTANCING
  vAt = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
#endif`);
    if (lit) {
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `
mat4 stance = posed();
vec3 objectNormal = mat3(stance) * normal;`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2DArray pictures;
varying vec2 vFace;
flat varying vec2 vWho;
varying vec3 vAt;
${lit ? GLOW_GLSL : ''}`)
      .replace('#include <map_fragment>', `
vec4 worn = texture(pictures, vec3(vFace, vWho.x));
if (worn.a < 0.4) discard;
${lit ? 'diffuseColor.rgb = worn.rgb * (vFace.y < 0.62 ? mix(0.72, 1.3, vWho.y) : 1.12);' : ''}`);
    if (lit) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, inverseTransformDirection(normal, viewMatrix));`);
    }
  };
  material.customProgramCacheKey = () => `people-${lit}`;
}

/** Drawn whole up to here, and as a rough cut from here to the second. */
const NEAR = 27;
const FAR = 230;
/** Of any one person, how many copies can be about at once. */
const COPIES = 26;

interface Copies { near: THREE.InstancedMesh; far: THREE.InstancedMesh }

export class Crowd {
  readonly group = new THREE.Group();
  readonly standing: Person[] = [];
  private readonly drawn = new Map<number, Copies>();
  private readonly material = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
  private readonly shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  private readonly matrix = new THREE.Matrix4();

  constructor(private readonly kit: PeopleKit, glow: GlowField) {
    this.group.name = 'crowd';
    wear(this.material, kit, glow, true);
    wear(this.shadow, kit, null, false);
  }

  private copiesOf(who: number): Copies {
    let found = this.drawn.get(who);
    if (!found) {
      const cut = (lod: 0 | 1): THREE.InstancedMesh => {
        const [start, count] = people.figures[who]!.lods[lod]! as [number, number];
        const geo = new THREE.BufferGeometry();
        for (const [name, a] of Object.entries(this.kit.attributes)) geo.setAttribute(name, a);
        geo.setIndex(new THREE.BufferAttribute(this.kit.index.subarray(start, start + count), 1));
        const pose = new THREE.InstancedBufferAttribute(new Float32Array(COPIES * 4), 4);
        pose.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('pose', pose);
        const mesh = new THREE.InstancedMesh(geo, this.material, COPIES);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.customDepthMaterial = this.shadow;
        mesh.castShadow = lod === 0;
        mesh.receiveShadow = true;
        // They are picked by where the eye is, just below.
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.group.add(mesh);
        return mesh;
      };
      found = { near: cut(0), far: cut(1) };
      this.drawn.set(who, found);
    }
    return found;
  }

  /** Put everybody near the camera into the draw, each at their moment. */
  update(camera: THREE.Camera, time: number, walking: Iterable<Person>): void {
    for (const { near, far } of this.drawn.values()) {
      near.count = 0;
      far.count = 0;
    }
    const eye = camera.position;
    const e = camera.matrixWorld.elements;
    const fx = -e[8]!;
    const fz = -e[10]!;
    const place = (p: Person): void => {
      const dx = p.x - eye.x;
      const dz = p.z - eye.z;
      const far = dx * dx + dz * dz;
      if (far > FAR * FAR) return;
      // Well behind, and too far to throw a shadow into view.
      if (dx * fx + dz * fz < -9) return;
      const copies = this.copiesOf(p.who);
      const mesh = far < NEAR * NEAR ? copies.near : copies.far;
      if (mesh.count >= COPIES) return;
      const clip = CLIPS.get(`${FIGURES[p.who]!.rig}/${p.pose}`)!;
      const at = ((time + p.phase) * clip.fps) % clip.frames;
      const now = Math.floor(at);
      const i = mesh.count++;
      const c = Math.cos(p.yaw) * p.tall;
      const s = Math.sin(p.yaw) * p.tall;
      this.matrix.set(c, 0, s, p.x, 0, p.tall, 0, p.y, -s, 0, c, p.z, 0, 0, 0, 1).toArray(mesh.instanceMatrix.array, i * 16);
      const pose = mesh.geometry.getAttribute('pose') as THREE.InstancedBufferAttribute;
      pose.setXYZW(i, clip.row + now, clip.row + ((now + 1) % clip.frames), at - now, p.who + Math.min(0.99, p.shade));
    };
    for (const p of this.standing) place(p);
    for (const p of walking) place(p);
    for (const { near, far } of this.drawn.values()) {
      for (const mesh of [near, far]) {
        mesh.visible = mesh.count > 0;
        if (!mesh.count) continue;
        mesh.instanceMatrix.needsUpdate = true;
        (mesh.geometry.getAttribute('pose') as THREE.InstancedBufferAttribute).needsUpdate = true;
      }
    }
  }

  dispose(): void {
    // The corners are shared with every other town, and are not ours to throw away;
    // disposing a geometry only lets go of what this one added.
    for (const { near, far } of this.drawn.values()) {
      for (const mesh of [near, far]) {
        for (const name of Object.keys(this.kit.attributes)) mesh.geometry.deleteAttribute(name);
        mesh.geometry.dispose();
        mesh.dispose();
      }
    }
    this.material.dispose();
    this.shadow.dispose();
  }
}
