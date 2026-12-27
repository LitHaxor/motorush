// The people on the pavement: a dozen Microsoft Rocketbox avatars and the moves
// they make.
//
// Every avatar has the same skeleton at a different size, so what they do is kept
// once - rotations, thirty a second - in moves.glb, for a man's build and a
// woman's. src/render/crowd.ts works out where that puts each of them.
//
// Wants, in the folder of downloads or beside it in rbz/: mid/<name>.mid.glb and
// anim/rocketbox-anims-{male,female}.glb, from the rocketbox-threejs releases.
import { existsSync } from 'node:fs';
import * as THREE from 'three';
import { bounds, filter, io, merge, simplify, visible, weld } from './lib/mesh.mjs';
import { readSkinned, reduce, rig, settle } from './lib/skin.mjs';
import { bake } from './lib/atlas.mjs';
import { addMesh, save, start } from './lib/write.mjs';

export const PEOPLE = {
  female: ['Female_Adult_01', 'Female_Adult_08', 'Female_Adult_13', 'Female_Adult_17', 'Business_Female_02'],
  male: ['Male_Adult_02', 'Male_Adult_04', 'Male_Adult_06', 'Male_Adult_08', 'Male_Adult_12', 'Business_Male_06', 'Delivery_Male_01', 'Construction_Male_08'],
};

/** Theirs -> ours, parents first. Faces, fingers and toes go with what they are on. */
const BONES = [
  ['pelvis', 'Pelvis', null],
  ['spine', 'Spine', 'pelvis'], ['spine1', 'Spine1', 'spine'], ['spine2', 'Spine2', 'spine1'],
  ['neck', 'Neck', 'spine2'], ['head', 'Head', 'neck'],
  ...['L', 'R'].flatMap((s) => [
    [`clavicle${s}`, `${s} Clavicle`, 'neck'], [`arm${s}`, `${s} UpperArm`, `clavicle${s}`],
    [`forearm${s}`, `${s} Forearm`, `arm${s}`], [`hand${s}`, `${s} Hand`, `forearm${s}`],
    [`thigh${s}`, `${s} Thigh`, 'spine'], [`calf${s}`, `${s} Calf`, `thigh${s}`], [`foot${s}`, `${s} Foot`, `calf${s}`],
  ]),
].map(([name, theirs, parent]) => ({ name, theirs: `Bip01 ${theirs}`, parent }));
const NAMES = BONES.map((b) => b.name);
const theirs = Object.fromEntries(BONES.map((b) => [b.theirs, b.name]));

function into(name) {
  if (theirs[name]) return theirs[name];
  const s = / ([LR]) (Finger|Toe)/.exec(name);
  if (s) return `${s[2] === 'Toe' ? 'foot' : 'hand'}${s[1]}`;
  return 'head';
}

const FPS = 30;
const quat = (a, i) => new THREE.Quaternion().fromArray(a, i);

/** One of the library's clips as frames of { bone: quaternion } and the hips' place. */
function clip(doc, name) {
  const a = doc.getRoot().listAnimations().find((x) => x.getName() === name);
  const tracks = {};
  let count = 0;
  let hips = null;
  for (const c of a.listChannels()) {
    const bone = theirs[c.getTargetNode().getName()];
    if (!bone) continue;
    const output = c.getSampler().getOutput();
    const values = Array.from({ length: output.getCount() }, (_, i) => output.getElement(i, []));
    if (c.getTargetPath() === 'translation') hips = values;
    else { tracks[bone] = values; count = Math.max(count, values.length); }
  }
  const frames = Array.from({ length: count }, (_, i) => ({
    hips: new THREE.Vector3(...(hips?.[Math.min(i, hips.length - 1)] ?? [0, 0, 0])),
    turns: Object.fromEntries(Object.entries(tracks).map(([b, v]) => [b, quat(v[Math.min(i, v.length - 1)], 0)])),
  }));
  // On the spot: the game does the going.
  const [a0, a1] = [frames[0].hips.clone(), frames.at(-1).hips.clone()];
  frames.forEach((f, i) => {
    const t = i / (count - 1);
    f.hips.x -= a0.x + (a1.x - a0.x) * t;
    f.hips.z -= a0.z + (a1.z - a0.z) * t;
  });
  return frames;
}

/** Cut a length out of a long clip and make its end run back into its start. */
function loop(frames, from, length, blend = 12) {
  const out = frames.slice(from, from + length + 1).map((f) => ({ hips: f.hips.clone(), turns: Object.fromEntries(Object.entries(f.turns).map(([b, q]) => [b, q.clone()])) }));
  for (let i = 0; i <= blend; i++) {
    const f = out[out.length - 1 - blend + i];
    const before = frames[Math.max(0, from - blend + i)];
    const t = i / blend;
    f.hips.lerp(from >= blend ? before.hips : out[0].hips, t);
    for (const b of Object.keys(f.turns)) f.turns[b].slerp(from >= blend ? before.turns[b] : out[0].turns[b], t);
  }
  return out;
}

/** A body that can be posed by saying which way a limb should point. */
class Mannequin {
  constructor(bones, frame) {
    this.local = {};
    this.offset = {};
    for (const b of BONES) {
      const world = bones.get(b.theirs).world;
      const parent = b.parent ? bones.get(BONES.find((x) => x.name === b.parent).theirs).world : new THREE.Matrix4();
      const m = parent.clone().invert().multiply(world);
      this.offset[b.name] = new THREE.Vector3().setFromMatrixPosition(m);
      this.local[b.name] = new THREE.Quaternion().setFromRotationMatrix(m);
    }
    this.hips = frame.hips.clone();
    for (const [b, q] of Object.entries(frame.turns)) this.local[b] = q.clone();
  }

  world(name) {
    const b = BONES.find((x) => x.name === name);
    const m = new THREE.Matrix4().compose(name === 'pelvis' ? this.hips : this.offset[name], this.local[name], new THREE.Vector3(1, 1, 1));
    return b.parent ? this.world(b.parent).multiply(m) : m;
  }

  /** Point a bone so that the next one along lies this way from it. */
  aim(name, child, way) {
    const w = this.world(name);
    const from = new THREE.Vector3().setFromMatrixPosition(w);
    const now = new THREE.Vector3().setFromMatrixPosition(this.world(child)).sub(from).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(now, new THREE.Vector3(...way).normalize());
    const turned = q.multiply(new THREE.Quaternion().setFromRotationMatrix(w));
    const parent = BONES.find((x) => x.name === name).parent;
    this.local[name] = new THREE.Quaternion().setFromRotationMatrix(this.world(parent)).invert().multiply(turned);
    return this;
  }

  frame() {
    return { hips: this.hips.clone(), turns: Object.fromEntries(Object.entries(this.local).map(([k, q]) => [k, q.clone()])) };
  }
}

/** Moves the library has no clip for. The body faces +Z, with its left at +X. */
function made(bones, stand) {
  const at = (fn, length) => Array.from({ length: length + 1 }, (_, i) => {
    const m = new Mannequin(bones, stand[0]);
    fn(m, i / length * Math.PI * 2);
    return m.frame();
  });
  return {
    // Both arms up and shaking at whatever just went past.
    cheer: at((m, t) => {
      for (const [s, x] of [['L', 1], ['R', -1]]) {
        const p = Math.sin(t * 2 + (x > 0 ? 0 : 1.3));
        m.aim(`arm${s}`, `forearm${s}`, [x * 0.75, 0.75 + p * 0.12, 0.25]);
        m.aim(`forearm${s}`, `hand${s}`, [x * (0.18 + p * 0.2), 1, 0.12 + Math.cos(t * 2) * 0.12]);
      }
    }, 36),
    // Off their feet: everything trailing, nothing holding it.
    thrown: at((m, t) => {
      for (const [s, x] of [['L', 1], ['R', -1]]) {
        const p = Math.sin(t + (x > 0 ? 0 : 2));
        m.aim(`thigh${s}`, `calf${s}`, [x * 0.35, -0.9, 0.35 + p * 0.45]);
        m.aim(`calf${s}`, `foot${s}`, [x * 0.2, -0.85, -0.35 + p * 0.25]);
        m.aim(`arm${s}`, `forearm${s}`, [x * 0.95, 0.25 + p * 0.45, 0.25]);
        m.aim(`forearm${s}`, `hand${s}`, [x * 0.7, 0.5 - p * 0.4, 0.45]);
      }
    }, 30),
    // Flat out. Stood up here, and laid down by whoever draws it.
    lying: at((m) => {
      m.aim('armL', 'forearmL', [0.9, 0.35, -0.12]).aim('forearmL', 'handL', [0.55, 0.85, -0.05]);
      m.aim('armR', 'forearmR', [-0.85, -0.5, -0.12]).aim('forearmR', 'handR', [-0.8, -0.6, 0.02]);
      m.aim('thighL', 'calfL', [0.35, -0.95, 0.22]).aim('calfL', 'footL', [-0.05, -0.95, -0.3]);
      m.aim('thighR', 'calfR', [-0.2, -1, 0.0]).aim('calfR', 'footR', [-0.12, -1, -0.02]);
      m.aim('neck', 'head', [0.25, 1, 0.05]);
    }, 1),
  };
}

/** The same walk with more of it in every step, for somebody getting across a road. */
function hurried(frames) {
  const more = { thigh: 1.25, calf: 1.15, foot: 1.1, arm: 1.5, forearm: 1.3 };
  const out = frames.map((f) => ({ hips: f.hips.clone(), turns: { ...f.turns } }));
  for (const bone of Object.keys(frames[0].turns)) {
    const by = more[bone.replace(/[LR]$/, '')];
    if (!by) continue;
    // About the middle of the swing.
    const middle = frames[0].turns[bone].clone();
    frames.forEach((f, i) => { if (i) middle.slerp(f.turns[bone], 1 / (i + 1)); });
    out.forEach((f, i) => {
      const off = middle.clone().invert().multiply(frames[i].turns[bone]);
      if (off.w < 0) off.set(-off.x, -off.y, -off.z, -off.w);
      // Right in the middle it can come to a hair over one, which has no root.
      const w = Math.min(1, off.w);
      const angle = 2 * Math.acos(w);
      const s = Math.sqrt(1 - w * w);
      if (s < 1e-5) return;
      f.turns[bone] = middle.clone().multiply(new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(off.x / s, off.y / s, off.z / s), angle * by));
    });
  }
  const low = Math.min(...frames.map((f) => f.hips.y));
  for (const f of out) f.hips.y = low - 0.02 + (f.hips.y - low) * 1.3;
  return out;
}

const find = (from, ...names) => {
  for (const dir of [from, `${from}/rbz`, `${from}/../rbz`]) for (const n of names) if (existsSync(`${dir}/${n}`)) return `${dir}/${n}`;
  throw new Error(`cannot find ${names.join(' or ')}`);
};

export async function build(from, to) {
  const copyright = 'Microsoft Rocketbox, Copyright (c) 2020 Microsoft, MIT License, https://github.com/microsoft/Microsoft-Rocketbox';
  const moves = start({ copyright });
  moves.material.dispose();
  for (const [build, people] of Object.entries(PEOPLE)) {
    const library = await io.read(find(from, `anim/rocketbox-anims-${build}.glb`));
    const fingers = new Map();
    for (const c of library.getRoot().listAnimations().find((a) => a.getName() === 'idle_breathe').listChannels()) {
      if (/Finger/.test(c.getTargetNode().getName())) fingers.set(c.getTargetNode().getName(), quat(c.getSampler().getOutput().getElement(0, []), 0));
    }

    for (const who of people) {
      const doc = await io.read(find(from, `mid/${who}.mid.glb`, `${who}.mid.glb`));
      const bones = rig(doc);
      if (who === people[0]) writeMoves(moves, build, library, bones);

      const parts = readSkinned(doc);
      // Hands hang half closed. Folded in here, since nobody will see a finger move.
      for (const j of doc.getRoot().listSkins()[0].listJoints()) {
        const turn = fingers.get(j.getName());
        if (!turn) continue;
        const parent = bones.get(j.getParentNode().getName()).world;
        bones.get(j.getName()).world = parent.clone().multiply(new THREE.Matrix4()
          .compose(new THREE.Vector3(...j.getTranslation()), turn, new THREE.Vector3(1, 1, 1)));
      }
      for (const p of parts) {
        settle(p, bones);
        reduce(p, NAMES, into);
      }
      const sizes = Object.fromEntries(parts.map((p) => [p.mat, /body/.test(p.mat) ? 1024 : /head/.test(p.mat) ? 512 : /glasses/.test(p.mat) ? 128 : 256]));
      const pictures = await bake(doc, parts, { width: 1536, height: 1024, sizes, alpha: true, orm: false, normalScale: 0.5 });
      const all = merge(parts.map((p) => p.mesh));
      const seen = visible(all, { views: 70, below: -0.3, size: 600 });
      const near = simplify(weld(filter(all, (t) => seen[t])), 3400, 0.004, { uvs: 0.4 }).mesh;
      const far = simplify(near, 700, 0.03, { uvs: 0.15 }).full;

      const out = start({ ...pictures, copyright });
      out.material.setAlphaMode('MASK').setAlphaCutoff(0.45).setRoughnessFactor(0.85).setMetallicFactor(0);
      const node = addMesh(out, 'person', near, { lods: [far] });
      skeleton(out, node, bones);
      const size = bounds(near).getSize(new THREE.Vector3());
      console.log(`  ${who.padEnd(22)} ${all.idx.length / 3} -> ${near.idx.length / 3}, ${far.length / 3} far, ${size.y.toFixed(2)} m, ${await save(out, `${to}/people/${who.toLowerCase()}.glb`, { build })}`);
    }
  }
  console.log(`  moves ${await save(moves, `${to}/people/moves.glb`)}`);
}

/** Our bones, standing as they stood, each hung from its parent. */
function skeleton({ doc, buffer, scene }, node, bones) {
  const skin = doc.createSkin('bones');
  const inverse = new Float32Array(BONES.length * 16);
  const nodes = {};
  BONES.forEach((b, i) => {
    const world = bones.get(b.theirs).world;
    const parent = b.parent ? bones.get(BONES.find((x) => x.name === b.parent).theirs).world : new THREE.Matrix4();
    const [p, q, s] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
    parent.clone().invert().multiply(world).decompose(p, q, s);
    nodes[b.name] = doc.createNode(b.name).setTranslation(p.toArray()).setRotation(q.toArray());
    if (b.parent) nodes[b.parent].addChild(nodes[b.name]); else scene.addChild(nodes[b.name]);
    skin.addJoint(nodes[b.name]);
    world.clone().invert().toArray(inverse, i * 16);
  });
  skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(inverse).setBuffer(buffer));
  node.setSkin(skin);
}

function writeMoves({ doc, buffer, scene }, build, library, bones) {
  const nodes = Object.fromEntries(BONES.map((b) => {
    const n = doc.createNode(`${build}_${b.name}`);
    scene.addChild(n);
    return [b.name, n];
  }));
  const breathe = clip(library, 'idle_breathe');
  const clips = {
    idle: breathe,
    look: clip(library, 'idle_look_around'),
    phone: loop(clip(library, 'phone_text'), 150, 120),
    wave: loop(clip(library, 'wave'), 0, build === 'female' ? 160 : 84),
    walk: clip(library, 'walk'),
    stroll: clip(library, 'stroll'),
    hurry: hurried(clip(library, 'walk')),
    ...made(bones, breathe),
  };
  for (const [name, frames] of Object.entries(clips)) {
    const animation = doc.createAnimation(`${build}_${name}`);
    const times = doc.createAccessor().setType('SCALAR').setBuffer(buffer)
      .setArray(Float32Array.from(frames, (_, i) => i / FPS));
    const track = (target, path, type, array) => {
      const sampler = doc.createAnimationSampler().setInput(times)
        .setOutput(doc.createAccessor().setType(type).setArray(array).setBuffer(buffer)).setInterpolation('LINEAR');
      animation.addSampler(sampler)
        .addChannel(doc.createAnimationChannel().setTargetNode(target).setTargetPath(path).setSampler(sampler));
    };
    track(nodes.pelvis, 'translation', 'VEC3', Float32Array.from(frames.flatMap((f) => f.hips.toArray())));
    for (const b of BONES) {
      const rest = new Mannequin(bones, frames[0]).local[b.name];
      let last = null;
      track(nodes[b.name], 'rotation', 'VEC4', Float32Array.from(frames.flatMap((f) => {
        const q = (f.turns[b.name] ?? rest).clone();
        if (last && last.dot(q) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
        last = q;
        return q.toArray();
      })));
    }
  }
}
