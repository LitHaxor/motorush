// Bakes the townspeople out of the Microsoft Rocketbox avatars.
//
//   node tools/town/people.mjs <folder with mid/*.glb and anim/*.glb>
//
// The folder is the "mid" and "animations" archives of rocketbox-threejs, the
// glTF conversion of the library. Out comes public/people: one file of shapes
// and poses, and sheets of what they look like.
//
// A crowd is drawn as many copies of few people, so everybody has to be able to
// share one set of poses. Each avatar is re-cut to the proportions of its
// gender's reference skeleton; after that a pose is one row of a texture, and
// anyone can strike it.

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';

const FROM = process.argv[2];
const OUT = 'public/people';

const FEMALE = [
  'Female_Adult_01', 'Female_Adult_03', 'Female_Adult_05', 'Female_Adult_06', 'Female_Adult_07',
  'Female_Adult_08', 'Female_Adult_09', 'Female_Adult_13', 'Female_Adult_14', 'Female_Adult_15',
  'Female_Adult_17', 'Female_Party_02', 'Business_Female_02', 'Business_Female_04', 'Chef_Female_01',
];
const MALE = [
  'Male_Adult_01', 'Male_Adult_02', 'Male_Adult_03', 'Male_Adult_04', 'Male_Adult_05', 'Male_Adult_07',
  'Male_Adult_08', 'Male_Adult_09', 'Male_Adult_12', 'Male_Adult_14', 'Male_Adult_15', 'Male_Adult_16',
  'Male_Adult_18', 'Business_Male_02', 'Business_Male_04', 'Business_Male_06', 'Construction_Male_07',
  'Gardener_Male_01', 'Wood_Male_01',
];

/** What each pose is cut from: how much of the clip, from where, at what rate. */
const CLIPS = [
  { name: 'walk', fps: 20 },
  { name: 'stroll', fps: 16 },
  { name: 'idle', fps: 5, from: 1, take: 8 },
  { name: 'idle_look_around', fps: 8 },
  { name: 'talk', fps: 10, from: 4, take: 8 },
  { name: 'listen', fps: 6, from: 4, take: 8 },
  { name: 'phone_talk', fps: 6, from: 8, take: 8 },
  { name: 'phone_text', fps: 5, from: 6, take: 7 },
  { name: 'drink', fps: 8, from: 3, take: 8 },
  { name: 'sit_chair_idle', fps: 5, from: 4, take: 9 },
  { name: 'sit_table_idle', fps: 6, from: 5, take: 10 },
  { name: 'newspaper', fps: 4, from: 8, take: 6 },
  { name: 'work_table', fps: 10, from: 1, take: 7 },
];

const BODY = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
const LIMBS = ['Thigh', 'Calf', 'Foot', 'Toe0', 'Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Finger2'];
const BONES = [...BODY, ...LIMBS.map((l) => `L ${l}`), ...LIMBS.map((l) => `R ${l}`)];

/** Faces go with the head, and four fingers move as one. */
function keptBone(joint) {
  const short = (n) => n.getName().replace('Bip01 ', '');
  for (let n = joint; n; n = n.getParentNode()) {
    const name = short(n);
    const finger = /^([LR]) Finger[1-4]/.exec(name);
    if (finger) return BONES.indexOf(`${finger[1]} Finger2`);
    const at = BONES.indexOf(name);
    if (at >= 0) return at;
  }
  return 0;
}

await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
MeshoptSimplifier.useExperimentalFeatures = true;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

const localOf = (node, moved) => new THREE.Matrix4().compose(
  new THREE.Vector3(...(moved?.translation ?? node.getTranslation())),
  new THREE.Quaternion(...(moved?.rotation ?? node.getRotation())),
  new THREE.Vector3(...(moved?.scale ?? node.getScale())),
);
/** Where a node is, with some of the ones above it possibly posed. */
function worldOf(node, posed) {
  const own = localOf(node, posed?.get(node.getName()));
  const parent = node.getParentNode();
  return parent ? worldOf(parent, posed).multiply(own) : own;
}

// ------------------------------------------------------------------ rigs
const rigs = {};
for (const [rig, sample] of [['female', 'Female_Adult_01'], ['male', 'Male_Adult_01']]) {
  const doc = await io.read(join(FROM, `mid/${sample}.mid.glb`));
  const nodes = new Map(doc.getRoot().listNodes().map((n) => [n.getName(), n]));
  const joints = BONES.map((b) => nodes.get(`Bip01 ${b}`));
  rigs[rig] = { joints, rest: joints.map((j) => worldOf(j)) };
}

// ----------------------------------------------------------------- poses
const half = THREE.DataUtils.toHalfFloat;
const rows = [];
const clips = [];
for (const rig of ['female', 'male']) {
  const doc = await io.read(join(FROM, `anim/rocketbox-anims-${rig}.glb`));
  const byName = new Map(doc.getRoot().listAnimations().map((a) => [a.getName(), a]));
  const { joints, rest } = rigs[rig];
  const undo = rest.map((m) => m.clone().invert());
  for (const clip of CLIPS) {
    const channels = byName.get(clip.name).listChannels().map((c) => {
      const input = c.getSampler().getInput().getArray();
      const output = c.getSampler().getOutput();
      const size = output.getElementSize();
      const track = new (size === 4 ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack)(
        'x', input, Float32Array.from({ length: output.getCount() * size }, (_, i) => output.getElement(Math.floor(i / size), [])[i % size]),
      );
      return { node: c.getTargetNode().getName(), path: c.getTargetPath(), at: track.createInterpolant(undefined), end: input.at(-1) };
    });
    const whole = Math.max(...channels.map((c) => c.end));
    const from = clip.from ?? 0;
    const take = Math.min(clip.take ?? whole, whole - from);
    const frames = Math.round(take * clip.fps);
    const pose = (time) => {
      const posed = new Map();
      for (const c of channels) {
        const got = posed.get(c.node) ?? {};
        got[c.path] = Array.from(c.at.evaluate(Math.min(time, c.end)));
        posed.set(c.node, got);
      }
      return joints.map((j, i) => {
        const m = worldOf(j, posed).multiply(undo[i]);
        return m;
      });
    };
    // Walks loop as they are. A cut out of the middle of something longer is
    // eased back into its own beginning over the last second.
    const fade = clip.take ? Math.min(frames - 1, Math.round(clip.fps * 1.2)) : 0;
    clips.push({ name: clip.name, rig, row: rows.length, frames, fps: clip.fps });
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p2 = new THREE.Vector3();
    const q2 = new THREE.Quaternion();
    for (let f = 0; f < frames; f++) {
      let now = pose(from + f / clip.fps);
      const into = f - (frames - fade);
      if (fade && into > 0) {
        const lead = pose(Math.max(0, from + (f - frames) / clip.fps));
        now = now.map((m, i) => {
          m.decompose(p, q, s);
          lead[i].decompose(p2, q2, s);
          const t = into / fade;
          return new THREE.Matrix4().compose(p.clone().lerp(p2, t), q.clone().slerp(q2, t), s);
        });
      }
      const row = new Uint16Array(BONES.length * 12);
      now.forEach((m, b) => {
        for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) row[b * 12 + r * 4 + c] = half(m.elements[c * 4 + r]);
      });
      rows.push(row);
    }
  }
}
console.log(rows.length, 'poses');

// ---------------------------------------------------------------- figures
mkdirSync(OUT, { recursive: true });
/** Where each of an avatar's pictures goes on its own sheet: x, y, w, h. */
const SHEET = 512;
const PLACES = { body: [0, 0, 512, 320], head: [0, 320, 320, 192], opacity: [320, 320, 192, 192] };
const LODS = [{ body: 1500, head: 800, opacity: 420, error: 0.03 }, { body: 380, head: 130, opacity: 90, error: 0.2 }];

const faces = [];
const vertices = { position: [], normal: [], uv: [], joints: [], weights: [] };
const indices = [];
const figures = [];
let vertexCount = 0;
let indexCount = 0;

for (const [rig, names] of [['female', FEMALE], ['male', MALE]]) {
  for (const name of names) {
    const doc = await io.read(join(FROM, `mid/${name}.mid.glb`));
    const layers = [];
    const parts = [];
    for (const node of doc.getRoot().listNodes()) {
      if (!node.getMesh()) continue;
      const skin = node.getSkin();
      const joints = skin.listJoints();
      const kept = joints.map(keptBone);
      const ibm = skin.getInverseBindMatrices();
      // From the avatar's own proportions into the reference skeleton's.
      const own = doc.getRoot().listNodes();
      const recut = joints.map((j, i) => {
        const bone = kept[i];
        const holder = own.find((n) => n.getName() === `Bip01 ${BONES[bone]}`);
        const unbind = new THREE.Matrix4().fromArray(ibm.getElement(joints.indexOf(holder), []));
        return rigs[rig].rest[bone].clone().multiply(unbind);
      });
      for (const prim of node.getMesh().listPrimitives()) {
        const kind = /_(body|head|opacity)$/.exec(prim.getMaterial().getName())?.[1] ?? 'body';
        const place = PLACES[kind];
        const at = (n) => prim.getAttribute(n);
        const count = at('POSITION').getCount();
        const position = new Float32Array(count * 3);
        const extra = new Float32Array(count * 5);
        const bones = new Uint8Array(count * 4);
        const pull = new Float32Array(count * 4);
        const v = new THREE.Vector3();
        const n = new THREE.Vector3();
        const sum = new THREE.Vector3();
        const facing = new THREE.Vector3();
        for (let i = 0; i < count; i++) {
          const js = at('JOINTS_0').getElement(i, []);
          const ws = at('WEIGHTS_0').getElement(i, []);
          const merged = new Map();
          js.forEach((j, k) => ws[k] > 0 && merged.set(kept[j], (merged.get(kept[j]) ?? 0) + ws[k]));
          sum.set(0, 0, 0);
          facing.set(0, 0, 0);
          const total = ws.reduce((a, b) => a + b, 0) || 1;
          js.forEach((j, k) => {
            if (!ws[k]) return;
            sum.addScaledVector(v.fromArray(at('POSITION').getElement(i, [])).applyMatrix4(recut[j]), ws[k] / total);
            facing.addScaledVector(n.fromArray(at('NORMAL').getElement(i, [])).transformDirection(recut[j]), ws[k] / total);
          });
          sum.toArray(position, i * 3);
          facing.normalize().toArray(extra, i * 5);
          const uv = at('TEXCOORD_0').getElement(i, []);
          const wrap = (x) => (x >= 0 && x <= 1 ? x : x - Math.floor(x));
          extra[i * 5 + 3] = (place[0] + 1 + wrap(uv[0]) * (place[2] - 2)) / SHEET;
          extra[i * 5 + 4] = (place[1] + 1 + wrap(uv[1]) * (place[3] - 2)) / SHEET;
          const top = [...merged].sort((a, b) => b[1] - a[1]).slice(0, 4);
          const share = top.reduce((a, [, w]) => a + w, 0);
          top.forEach(([b, w], k) => { bones[i * 4 + k] = b; pull[i * 4 + k] = w / share; });
        }
        parts.push({ kind, position, extra, bones, pull, index: Uint32Array.from(prim.getIndices().getArray()) });
        if (!layers.some((l) => l.kind === kind)) {
          const picture = prim.getMaterial().getBaseColorTexture().getImage();
          layers.push({ kind, picture });
        }
      }
    }

    const lods = LODS.map((lod) => {
      const start = indexCount;
      for (const part of parts) {
        const { position, extra, bones, pull } = part;
        const [simple] = MeshoptSimplifier.simplifyWithAttributes(
          part.index, position, 3, extra, 5, [0.35, 0.35, 0.35, 1.2, 1.2], null,
          Math.min(part.index.length, lod[part.kind] * 3), lod.error, [],
        );
        const [remap, unique] = MeshoptSimplifier.compactMesh(simple);
        const base = vertexCount;
        const back = new Uint32Array(unique);
        remap.forEach((to, i) => { if (to !== 0xffffffff) back[to] = i; });
        for (const i of back) {
          for (let k = 0; k < 3; k++) vertices.position.push(position[i * 3 + k]);
          for (let k = 0; k < 3; k++) vertices.normal.push(extra[i * 5 + k]);
          vertices.uv.push(extra[i * 5 + 3], extra[i * 5 + 4]);
          let left = 255;
          for (let k = 0; k < 4; k++) {
            const w = k === 3 ? 0 : Math.round(pull[i * 4 + k] * 255);
            vertices.joints.push(bones[i * 4 + k]);
            vertices.weights.push(w);
            left -= w;
          }
          vertices.weights[vertices.weights.length - 4] += left;
        }
        vertexCount += unique;
        for (const i of simple) indices.push(base + i);
        indexCount += simple.length;
      }
      return [start, indexCount - start];
    });
    figures.push({ name, rig, lods });

    const sheet = sharp({ create: { width: SHEET, height: SHEET, channels: 4, background: { r: 60, g: 50, b: 45, alpha: 1 } } });
    const pasted = await Promise.all(layers.map(async ({ kind, picture }) => {
      const [left, top, width, height] = PLACES[kind];
      return { input: await sharp(Buffer.from(picture)).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer(), raw: { width, height, channels: 4 }, left, top, blend: 'source' };
    }));
    // Laid down as they are, alpha included: `over` would fill the gaps in hair.
    const raw = await sheet.composite(pasted.map((p) => ({ ...p, blend: 'dest-over' }))).raw().toBuffer();
    for (const p of pasted) {
      const [left, top, width, height] = [p.left, p.top, p.raw.width, p.raw.height];
      for (let y = 0; y < height; y++) p.input.copy(raw, ((top + y) * SHEET + left) * 4, y * width * 4, (y + 1) * width * 4);
    }
    faces.push(raw);
    console.log(name, lods.map(([, n]) => n / 3).join(' / '), 'triangles');
  }
}

// -------------------------------------------------------------- pictures
/** Twenty to a file, four across. */
const PER = 20;
const COLS = 4;
for (let from = 0; from < faces.length; from += PER) {
  const some = faces.slice(from, from + PER);
  const rowsOf = Math.ceil(some.length / COLS);
  const all = Buffer.alloc(COLS * SHEET * rowsOf * SHEET * 4);
  some.forEach((raw, i) => {
    const left = (i % COLS) * SHEET;
    const top = Math.floor(i / COLS) * SHEET;
    for (let y = 0; y < SHEET; y++) raw.copy(all, ((top + y) * COLS * SHEET + left) * 4, y * SHEET * 4, (y + 1) * SHEET * 4);
  });
  await sharp(all, { raw: { width: COLS * SHEET, height: rowsOf * SHEET, channels: 4 } })
    .webp({ quality: 80, alphaQuality: 90, effort: 6 }).toFile(join(OUT, `people_${from / PER}.webp`));
}

// -------------------------------------------------------------- one file
const chunks = [];
const table = {};
let offset = 0;
const put = (name, array) => {
  table[name] = [offset, array.length];
  chunks.push(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  offset += array.byteLength;
  const pad = (8 - (offset % 8)) % 8;
  chunks.push(Buffer.alloc(pad));
  offset += pad;
};
/** Positions are kept as fractions of this many metres. */
const REACH = 2.2;
const poses = new Uint16Array(rows.length * BONES.length * 12);
rows.forEach((r, i) => poses.set(r, i * r.length));
const spaced = (list, size, wide, map) => {
  const n = list.length / size;
  const out = new wide.type(n * wide.size);
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * wide.size + k] = map(list[i * size + k]);
  return out;
};
put('poses', poses);
put('position', spaced(vertices.position, 3, { type: Int16Array, size: 4 }, (v) => Math.round((v / REACH) * 32767)));
put('normal', spaced(vertices.normal, 3, { type: Int8Array, size: 4 }, (v) => Math.round(v * 127)));
put('uv', Uint16Array.from(vertices.uv, (v) => Math.round(v * 65535)));
put('joints', Uint8Array.from(vertices.joints));
put('weights', Uint8Array.from(vertices.weights));
put('index', Uint32Array.from(indices));
writeFileSync(join(OUT, 'people.bin'), Buffer.concat(chunks));
writeFileSync('src/render/city/people.json', `${JSON.stringify({ reach: REACH, bones: BONES.length, rows: rows.length, clips, figures, table })}\n`);
console.log(figures.length, 'people,', vertexCount, 'vertices,', indexCount / 3, 'triangles,', (offset / 1e6).toFixed(1), 'MB');
