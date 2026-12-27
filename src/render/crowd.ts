// Everybody on the pavement.
//
// There can be a couple of hundred people in a race and forty in sight, all
// walking. Posing forty skeletons a frame and drawing each of them is what a
// crowd usually costs; this one costs two draws for each different person there
// is, however many of them are about. Every move is worked out once, on loading,
// as a picture of where the bones are - a row to a frame - and the graphics card
// looks up each person's own row.
//
// The simulation says where people are and what they are doing. This decides what
// that looks like, and nothing here feeds back.

import * as THREE from 'three';
import { clamp, damp } from '../sim/mathx';
import type { Pedestrian } from '../sim/pedestrians';
import type { Track } from '../sim/track';
import { loadBody, loadPacked, type Body } from './bodywork';
import { HASTY } from './download';
import { J, type Skeleton } from './joints';
import type { Figure } from './physics/crowd';
import { Drape } from './physics/drape';

/** Who there is, and who is dressed to wave a flag. */
const FACES = [
  'female_adult_01', 'male_adult_04', 'female_adult_08', 'male_adult_06', 'business_female_02',
  'male_adult_12', 'female_adult_17', 'male_adult_02', 'delivery_male_01', 'female_adult_13',
  'male_adult_08', 'business_male_06',
] as const;
const MARSHAL = 'construction_male_08';

export type Move = 'idle' | 'look' | 'phone' | 'wave' | 'walk' | 'stroll' | 'hurry' | 'cheer' | 'thrown' | 'lying';
const MOVES: readonly Move[] = ['idle', 'look', 'phone', 'wave', 'walk', 'stroll', 'hurry', 'cheer', 'thrown', 'lying'];
const FPS = 30;

/** Metres a second each walk covers the ground at, so feet do not slide on it. */
const PACE: Partial<Record<Move, { male: number; female: number }>> = {
  stroll: { male: 0.693, female: 0.926 },
  walk: { male: 1.012, female: 1.214 },
  hurry: { male: 1.27, female: 1.5 },
};

/** What somebody is doing, as one of the moves there are. */
export function moveFor(ped: Pick<Pedestrian, 'id' | 'kind' | 'state' | 'speed'>): Move {
  switch (ped.state) {
    case 'flying': return 'thrown';
    case 'down': return 'lying';
    case 'walking':
    case 'strolling':
      return ped.speed > 1.45 ? 'hurry' : ped.speed > 1.05 ? 'walk' : 'stroll';
    case 'cheering':
      return ped.kind !== 'marshal' && ped.id % 3 === 0 ? 'wave' : 'cheer';
    default:
      return (['idle', 'phone', 'look'] as const)[ped.id % 3];
  }
}

/** How fast to run a move for somebody going at this speed. */
export function rateOf(move: Move, build: 'male' | 'female', speed: number): number {
  const pace = PACE[move];
  return pace ? clamp(speed / pace[build], 0.6, 1.7) : 1;
}

interface Clip {
  /** First row of the bone picture, and how many frames until it comes round. */
  row: number;
  frames: number;
}

interface Person {
  build: 'male' | 'female';
  body: Body;
  /** Where every bone is in every frame, for the card and for us. */
  bones: THREE.DataTexture;
  matrices: Float32Array;
  /** For hanging them on a set of joints instead, when they have been knocked down. */
  drape: Drape;
  /** Where the right hand's bone is in that, and where the hand is as made. */
  hand: { bone: number; at: THREE.Vector3 };
  clips: Record<Move, Clip>;
}

export interface CrowdKit {
  people: Map<string, Person>;
  dispose(): void;
}

/** Everyone, or null if there is nobody to draw and the plain figures must do. */
export async function loadCrowd(): Promise<CrowdKit | null> {
  const names = [...FACES, MARSHAL];
  let moves: Map<string, THREE.AnimationClip>;
  try {
    const { animations } = await loadPacked('/models/people/moves.glb');
    moves = new Map(animations.map((a) => [a.name, a]));
  } catch (err) {
    console.warn('[motorush] nobody knows how to walk, falling back to plain figures', err);
    return null;
  }
  const people = new Map<string, Person>();
  await Promise.all(names.map(async (name) => {
    try {
      people.set(name, embody(await loadBody(`/models/people/${name}.glb`, HASTY), moves));
    } catch (err) {
      console.warn(`[motorush] ${name} did not turn up`, err);
    }
  }));
  if (!people.size) return null;
  return {
    people,
    dispose() {
      for (const p of people.values()) {
        p.body.dispose();
        p.bones.dispose();
      }
    },
  };
}

const ROWS_PER_BONE = 3;

/** Work out every frame of every move for one person's own proportions. */
function embody(body: Body, moves: Map<string, THREE.AnimationClip>): Person {
  const build = body.scene.userData.build === 'female' ? 'female' : 'male';
  const { skeleton } = body.meshes.get('person') as THREE.SkinnedMesh;
  const { bones } = skeleton;
  const parent = bones.map((b) => bones.indexOf(b.parent as THREE.Bone));
  const names = bones.map((b) => b.name);

  const clips = {} as Record<Move, Clip>;
  let rows = 0;
  const found = MOVES.map((move) => {
    const clip = moves.get(`${build}_${move}`);
    if (!clip) throw new Error(`no ${build}_${move}`);
    const track = new Map(clip.tracks.map((t) => [t.name.slice(build.length + 1), t.values]));
    const frames = track.get('pelvis.position')!.length / 3;
    clips[move] = { row: rows, frames: frames - 1 };
    rows += frames;
    return { track, frames };
  });

  const width = bones.length * ROWS_PER_BONE;
  const matrices = new Float32Array(width * rows * 4);
  const half = new Uint16Array(matrices.length);
  const world = bones.map(() => new THREE.Matrix4());
  const local = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  // They were made facing the other way from everything else on the road.
  const about = new THREE.Matrix4().makeRotationY(Math.PI);
  const stand = bones[0].position.y;
  let row = 0;
  for (const { track, frames } of found) {
    const hips = track.get('pelvis.position')!;
    const turns = names.map((n) => track.get(`${n}.quaternion`)!);
    const reference = moves.get(`${build}_idle`)!.tracks.find((t) => t.name.endsWith('pelvis.position'))!.values[1];
    for (let f = 0; f < frames; f++, row++) {
      bones.forEach((bone, i) => {
        // The moves were made by one body; this one's hips are at its own height.
        if (i === 0) at.fromArray(hips, f * 3).multiplyScalar(stand / reference);
        else at.copy(bone.position);
        local.compose(at, turn.fromArray(turns[i], f * 4), one);
        world[i].multiplyMatrices(parent[i] < 0 ? about : world[parent[i]], local);
        const e = local.multiplyMatrices(world[i], skeleton.boneInverses[i]).elements;
        // Stored as rows: the fourth is always 0 0 0 1.
        const o = (row * width + i * ROWS_PER_BONE) * 4;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) matrices[o + r * 4 + c] = e[c * 4 + r];
      });
    }
  }
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(matrices[i]);
  const picture = new THREE.DataTexture(half, width, rows, THREE.RGBAFormat, THREE.HalfFloatType);
  // Smooth between rows is smooth between frames.
  picture.minFilter = THREE.LinearFilter;
  picture.magFilter = THREE.LinearFilter;
  picture.needsUpdate = true;
  const hand = names.indexOf('handR');
  return {
    build, body, bones: picture, matrices, clips, drape: new Drape(names, skeleton.boneInverses),
    hand: { bone: hand, at: new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[hand].clone().invert()) },
  };
}

// ------------------------------------------------------------- drawing

const HEAD = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
// The row they are leaving, the row they are in, and how far from one to the other.
attribute vec3 pose;
uniform sampler2D uBones;
uniform vec2 uBonesSize;
// Rows past the end of the picture are in here: people who have been knocked down.
uniform sampler2D uFallen;
mat4 crowdBone(float bone, float row) {
  if (row > uBonesSize.y - 0.5) {
    ivec2 to = ivec2(int(bone + 0.5) * 3, int(row - uBonesSize.y + 0.5));
    return transpose(mat4(
      texelFetch(uFallen, to, 0), texelFetch(uFallen, to + ivec2(1, 0), 0),
      texelFetch(uFallen, to + ivec2(2, 0), 0), vec4(0.0, 0.0, 0.0, 1.0)));
  }
  vec2 at = vec2((bone * 3.0 + 0.5) / uBonesSize.x, (row + 0.5) / uBonesSize.y);
  float next = 1.0 / uBonesSize.x;
  vec4 a = textureLod(uBones, at, 0.0);
  vec4 b = textureLod(uBones, at + vec2(next, 0.0), 0.0);
  vec4 c = textureLod(uBones, at + vec2(next * 2.0, 0.0), 0.0);
  return transpose(mat4(a, b, c, vec4(0.0, 0.0, 0.0, 1.0)));
}
mat4 crowdPose(float row) {
  return crowdBone(skinIndex.x, row) * skinWeight.x + crowdBone(skinIndex.y, row) * skinWeight.y
    + crowdBone(skinIndex.z, row) * skinWeight.z + crowdBone(skinIndex.w, row) * skinWeight.w;
}
mat4 crowdSkin() {
  mat4 now = crowdPose(pose.y);
  return pose.z >= 1.0 ? now : crowdPose(pose.x) * (1.0 - pose.z) + now * pose.z;
}
`;

function skinned<T extends THREE.Material>(material: T, person: Person, fallen: THREE.Texture): T {
  const size = new THREE.Vector2(person.bones.image.width, person.bones.image.height);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBones = { value: person.bones };
    shader.uniforms.uBonesSize = { value: size };
    shader.uniforms.uFallen = { value: fallen };
    const lit = shader.vertexShader.includes('#include <beginnormal_vertex>')
      && material instanceof THREE.MeshStandardMaterial;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${HEAD}`)
      .replace('#include <beginnormal_vertex>', lit
        ? '#include <beginnormal_vertex>\nmat4 crowd = crowdSkin();\nobjectNormal = mat3(crowd) * objectNormal;'
        : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${lit ? '' : 'mat4 crowd = crowdSkin();\n'}transformed = (crowd * vec4(transformed, 1.0)).xyz;`);
  };
  material.customProgramCacheKey = () => 'crowd';
  return material;
}

/** Nearer than this a person is worth all their triangles. */
const NEAR = 26;
/** Seconds to go from one move to the next. */
const BLEND = 0.28;
/** Most people who can be falling over, or getting up from it, at once. */
const MOST_FALLEN = 6;
/** How far a body lying on its back is above what it is lying on. */
const FLAT = 0.13;

/** One person's many copies, at one level of detail. */
interface Ranks {
  mesh: THREE.InstancedMesh;
  pose: THREE.InstancedBufferAttribute;
  count: number;
}

interface Cast {
  person: Person;
  near: Ranks;
  far: Ranks;
}

/** What one pedestrian is in the middle of. */
interface Actor {
  cast: Cast;
  move: Move;
  /** Rows of the picture: where they were when they changed, and frames into now. */
  from: number;
  frame: number;
  mix: number;
  facing: THREE.Quaternion;
  seen: boolean;
  /** Where they were last drawn. */
  drawn: THREE.Matrix4;
  /** Their row among the fallen, or -1 if they are on their own two feet. */
  row: number;
  /** How they are lying, while they are; and then, for a frame, how they got up. */
  pose: Skeleton | null;
  limp: boolean;
}

export class Crowd {
  readonly group = new THREE.Group();
  private readonly casts = new Map<string, Cast>();
  private readonly actors = new Map<number, Actor>();
  private readonly flag: { pole: THREE.Object3D; dispose(): void } | null;
  private readonly materials: THREE.Material[] = [];
  /** A row each of bones for those who have been knocked down. */
  private readonly fallen: THREE.DataTexture;
  private readonly posed: THREE.Matrix4[] = [];
  private readonly taken = new Array<boolean>(MOST_FALLEN).fill(false);

  private readonly sample = { x: 0, y: 0, z: 0, heading: 0, curvature: 0 };
  private readonly at = new THREE.Vector3();
  private readonly want = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly m = new THREE.Matrix4();
  private readonly hand = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), 4);
  private fresh = true;

  /** `floor` is how far above the road the ground is at a place: a kerb's height, in town. */
  constructor(
    kit: CrowdKit,
    pedestrians: readonly Pedestrian[],
    private readonly floor: (s: number, lateral: number) => number,
    makeFlag: () => { pole: THREE.Object3D; dispose(): void },
  ) {
    this.group.name = 'crowd';
    const [{ bones }] = kit.people.values();
    for (let i = 0; i < bones.image.width / ROWS_PER_BONE; i++) this.posed.push(new THREE.Matrix4());
    this.fallen = new THREE.DataTexture(
      new Float32Array(bones.image.width * MOST_FALLEN * 4), bones.image.width, MOST_FALLEN,
      THREE.RGBAFormat, THREE.FloatType,
    );
    this.fallen.needsUpdate = true;
    const names = FACES.filter((n) => kit.people.has(n));
    const roles = new Map<string, Pedestrian[]>();
    for (const ped of pedestrians) {
      const name = ped.kind === 'marshal' && kit.people.has(MARSHAL) ? MARSHAL : names[ped.id % names.length] ?? MARSHAL;
      const list = roles.get(name) ?? [];
      list.push(ped);
      roles.set(name, list);
    }
    for (const [name, list] of roles) {
      const cast = this.enlist(kit.people.get(name)!, list.length);
      this.casts.set(name, cast);
      for (const ped of list) {
        const move = moveFor(ped);
        this.actors.set(ped.id, {
          cast, move, from: 0, mix: 1, facing: new THREE.Quaternion(), seen: false,
          // So that no two of them are ever in step.
          frame: (ped.id * 37) % cast.person.clips[move].frames,
          drawn: new THREE.Matrix4(), row: -1, pose: null, limp: false,
        });
      }
    }
    this.flag = pedestrians.some((p) => p.kind === 'marshal') ? makeFlag() : null;
    if (this.flag) {
      this.flag.pole.visible = false;
      this.group.add(this.flag.pole);
    }
  }

  private enlist(person: Person, size: number): Cast {
    const material = skinned(person.body.material.clone(), person, this.fallen);
    material.side = THREE.DoubleSide;
    const depth = skinned(new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map: person.body.material.map, alphaTest: 0.45,
    }), person, this.fallen);
    this.materials.push(material, depth);
    const rank = (name: string): Ranks => {
      const source = person.body.meshes.get(name)!.geometry;
      const geometry = new THREE.BufferGeometry();
      for (const [key, a] of Object.entries(source.attributes)) geometry.setAttribute(key, a);
      geometry.setIndex(source.index);
      const pose = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('pose', pose);
      const mesh = new THREE.InstancedMesh(geometry, material, size);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // They are culled one by one, below; the ball round all of them is the city.
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return { mesh, pose, count: 0 };
    };
    return { person, near: rank('person'), far: rank('person_far1') };
  }

  /** Leave everybody to be drawn, about or not, until the frame after the next update. */
  prime(): void {
    this.fresh = true;
    for (const { near, far } of this.casts.values()) near.mesh.visible = far.mesh.visible = true;
  }

  /** Move everybody on by `dt`. Draws those between `behind` and `ahead` metres of `s`. */
  update(pedestrians: readonly Pedestrian[], track: Track, camera: THREE.Camera, s: number, range: { behind: number; ahead: number }, dt: number): void {
    for (const { near, far } of this.casts.values()) near.count = far.count = 0;
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.m);
    if (this.flag) this.flag.pole.visible = false;

    for (const ped of pedestrians) {
      const actor = this.actors.get(ped.id);
      if (!actor) continue;
      const ds = ped.s - s;
      // Never somebody the simulation has stopped thinking about: they are
      // standing wherever they were left, which may be the middle of the road.
      if (ds < -range.behind || ds > range.ahead) {
        actor.seen = false;
        if (!actor.limp) this.standUp(actor);
        continue;
      }
      if (actor.limp) {
        this.lie(actor, camera);
        continue;
      }
      this.act(actor, ped, dt);

      const p = track.toWorld(ped.s, ped.lateral, this.sample);
      this.stand(actor, ped, p.heading, dt);
      this.at.set(p.x, p.y + this.floor(ped.s, ped.lateral) + ped.height, p.z);
      // Turned about the hips, not the heels, when they are off their feet.
      const pivot = ped.state === 'flying' || ped.state === 'down' ? 0.92 : 0;
      this.m.makeRotationFromQuaternion(actor.facing);
      const e = this.m.elements;
      const lift = ped.state === 'down' ? FLAT : pivot;
      this.m.setPosition(this.at.x - e[4] * pivot, this.at.y - e[5] * pivot + lift, this.at.z - e[6] * pivot);
      actor.drawn.copy(this.m);
      if (actor.row >= 0) this.comeRound(actor);
      this.ball.center.copy(this.at);
      if (!this.frustum.intersectsSphere(this.ball)) continue;

      const { person } = actor.cast;
      const row = person.clips[actor.move].row + actor.frame;
      this.draw(actor, camera, actor.from, row, actor.mix);
      if (ped.kind === 'marshal' && this.flag) this.carry(person, Math.round(row));
    }

    for (const { near, far } of this.casts.values()) {
      for (const r of [near, far]) {
        r.mesh.count = r.count;
        r.mesh.visible = this.fresh || r.count > 0;
        r.mesh.instanceMatrix.needsUpdate = true;
        r.pose.needsUpdate = true;
      }
    }
    this.fresh = false;
  }

  /** Put one person in the ranks, at `this.at`, drawn by `this.m`. */
  private draw(actor: Actor, camera: THREE.Camera, from: number, row: number, mix: number): void {
    const { near, far } = actor.cast;
    const rank = this.at.distanceToSquared(camera.position) < NEAR * NEAR ? near : far;
    rank.mesh.setMatrixAt(rank.count, this.m);
    rank.pose.setXYZ(rank.count, from, row, mix);
    rank.count++;
  }

  // ------------------------------------------------------- knocked down

  /** Somebody to be thrown about, or null if they are not to be seen just now. */
  figure(id: number): Figure | null {
    const actor = this.actors.get(id);
    if (!actor?.seen || actor.row >= 0) return null;
    const row = this.taken.indexOf(false);
    if (row < 0) return null;
    const { person } = actor.cast;
    return {
      read: (out) => {
        const now = (Math.round(person.clips[actor.move].row + actor.frame)) * person.bones.image.width;
        person.drape.read(out, (bone, into) => {
          const b = person.matrices.subarray((now + bone * ROWS_PER_BONE) * 4);
          return into.set(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], 0, 0, 0, 1);
        });
        for (const p of out) p.applyMatrix4(actor.drawn);
        this.taken[row] = true;
        actor.row = row;
      },
      write: (pose) => {
        actor.limp = true;
        actor.pose = pose;
        actor.drawn.makeTranslation(pose[J.pelvis]);
        person.drape.solve(pose, pose[J.pelvis], this.posed);
        this.record(row);
        // And that is the way they will be facing when they are up.
        this.tmp.subVectors(pose[J.shoulderR], pose[J.shoulderL]);
        actor.facing.setFromAxisAngle(UP, Math.atan2(-this.tmp.z, this.tmp.x));
      },
      release: () => {
        actor.limp = false;
        if (!actor.pose) this.standUp(actor);
      },
    };
  }
  private readonly tmp = new THREE.Vector3();

  /** Write the bones worked out into somebody's row. */
  private record(row: number): void {
    const { data, width } = this.fallen.image as unknown as { data: Float32Array; width: number };
    this.posed.forEach(({ elements: e }, bone) => {
      const o = (row * width + bone * ROWS_PER_BONE) * 4;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) data[o + r * 4 + c] = e[c * 4 + r];
    });
    this.fallen.needsUpdate = true;
  }

  private lie(actor: Actor, camera: THREE.Camera): void {
    this.at.setFromMatrixPosition(actor.drawn);
    this.ball.center.copy(this.at);
    if (!this.frustum.intersectsSphere(this.ball)) return;
    this.m.copy(actor.drawn);
    const row = actor.cast.person.bones.image.height + actor.row;
    this.draw(actor, camera, row, row, 1);
  }

  /**
   * On their feet again, and going from how they were standing into whatever they
   * do next. `actor.drawn` is where they are to be drawn from now on, so the last
   * of the fall is written out again as seen from there.
   */
  private comeRound(actor: Actor): void {
    const { person } = actor.cast;
    const { height } = person.bones.image;
    if (actor.pose) {
      person.drape.solve(actor.pose, ORIGIN, this.posed);
      this.m2.copy(actor.drawn).invert();
      for (const m of this.posed) m.premultiply(this.m2);
      this.record(actor.row);
      actor.pose = null;
      actor.from = height + actor.row;
      actor.mix = 0;
    } else if (actor.mix >= 1 || actor.from < height) {
      this.standUp(actor);
    }
  }
  private readonly m2 = new THREE.Matrix4();

  /** Finished with their row. */
  private standUp(actor: Actor): void {
    if (actor.row >= 0) this.taken[actor.row] = false;
    actor.row = -1;
    actor.pose = null;
  }

  /** Get on with whatever they are doing, or start on something else. */
  private act(actor: Actor, ped: Pedestrian, dt: number): void {
    const { clips, build } = actor.cast.person;
    const move = moveFor(ped);
    if (move !== actor.move) {
      actor.from = clips[actor.move].row + actor.frame;
      actor.move = move;
      actor.mix = actor.seen ? 0 : 1;
      actor.frame = (ped.id * 37) % clips[move].frames;
    }
    actor.mix = Math.min(1, actor.mix + dt / BLEND);
    actor.frame = (actor.frame + dt * FPS * rateOf(move, build, ped.speed)) % clips[move].frames;
  }

  /** Which way round they are, and which way up. */
  private stand(actor: Actor, ped: Pedestrian, heading: number, dt: number): void {
    if (ped.state === 'flying') {
      actor.facing.setFromEuler(this.euler.set(ped.spin, heading, ped.spin * 0.6));
      actor.seen = true;
      return;
    }
    const towardsRoad = ped.lateral > 0 ? Math.PI / 2 : -Math.PI / 2;
    const yaw = ped.state === 'strolling' ? (ped.along > 0 ? 0 : Math.PI)
      : ped.state === 'walking' ? -ped.dir * Math.PI / 2
        : towardsRoad;
    this.want.setFromAxisAngle(UP, heading + yaw);
    if (ped.state === 'down') {
      // On their back, at whatever angle they happened to land.
      this.want.setFromAxisAngle(UP, heading + (ped.id * 2.4) % 6.28);
      this.want.multiply(this.tilt.setFromAxisAngle(RIGHT, Math.PI / 2));
    }
    // Turn round rather than flip round - unless nobody was looking.
    if (actor.seen) actor.facing.slerp(this.want, 1 - damp(1, 0, ped.state === 'down' ? 14 : 5, dt));
    else actor.facing.copy(this.want);
    actor.seen = true;
  }

  /** Put the flag in the marshal's right hand. `m` is still where the marshal is. */
  private carry(person: Person, row: number): void {
    const { pole } = this.flag!;
    const { bone, at } = person.hand;
    const o = (row * person.bones.image.width + bone * ROWS_PER_BONE) * 4;
    const b = person.matrices.subarray(o, o + 12);
    this.hand.set(b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], 0, 0, 0, 1);
    pole.position.copy(at).applyMatrix4(this.hand).applyMatrix4(this.m);
    pole.quaternion.copy(this.tilt.setFromAxisAngle(FORWARD, 0.5));
    pole.visible = true;
  }

  dispose(): void {
    for (const { near, far } of this.casts.values()) {
      for (const r of [near, far]) {
        // The attributes are the kit's; only the poses in here are ours.
        r.mesh.dispose();
        r.mesh.geometry.dispose();
      }
    }
    for (const m of this.materials) m.dispose();
    this.fallen.dispose();
    this.flag?.dispose();
  }
}

const ORIGIN = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
