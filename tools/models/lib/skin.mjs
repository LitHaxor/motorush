// Skinned figures: read one, stand it how we want it, and give it fewer bones.
import * as THREE from 'three';
import { floats } from './mesh.mjs';

/** Every skinned primitive of a figure, still in its own bind space. */
export function readSkinned(doc) {
  const parts = [];
  for (const node of doc.getRoot().listNodes()) {
    const m = node.getMesh();
    const skin = node.getSkin();
    if (!m || !skin) continue;
    const ibm = skin.getInverseBindMatrices();
    const names = skin.listJoints().map((j) => j.getName().replace(/_0\d*$|_\d+$/, ''));
    const inverse = names.map((_, i) => new THREE.Matrix4().fromArray(ibm.getElement(i, [])));
    for (const p of m.listPrimitives()) {
      const pos = floats(p.getAttribute('POSITION'));
      parts.push({
        name: node.getName(),
        mat: p.getMaterial().getName(),
        names,
        inverse,
        joints: Uint16Array.from(floats(p.getAttribute('JOINTS_0'))),
        weights: floats(p.getAttribute('WEIGHTS_0')),
        mesh: {
          pos,
          nor: floats(p.getAttribute('NORMAL')),
          uv: floats(p.getAttribute('TEXCOORD_0')),
          idx: Uint32Array.from(p.getIndices().getArray()),
          extra: {},
        },
      });
    }
  }
  return parts;
}

/** The rest pose as a tree that can be bent: name -> { parent, local, world }. */
export function rig(doc) {
  const bones = new Map();
  const names = new Map();
  const skin = doc.getRoot().listSkins()[0];
  for (const j of skin.listJoints()) names.set(j, j.getName().replace(/_0\d*$|_\d+$/, ''));
  for (const j of skin.listJoints()) {
    const world = new THREE.Matrix4().fromArray(j.getWorldMatrix());
    const parent = names.get(j.getParentNode()) ?? null;
    bones.set(names.get(j), { parent, world });
  }
  return bones;
}

/** Turn a bone, and everything hanging off it, about a world axis through its joint. */
export function bend(bones, name, axis, angle) {
  const at = new THREE.Vector3().setFromMatrixPosition(bones.get(name).world);
  const m = new THREE.Matrix4().makeTranslation(at.x, at.y, at.z)
    .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
    .multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));
  const under = (n) => n === name || (bones.get(n)?.parent && under(bones.get(n).parent));
  for (const [n, b] of bones) if (under(n)) b.world.premultiply(m);
}

export const jointAt = (bones, name) => new THREE.Vector3().setFromMatrixPosition(bones.get(name).world);

/** Set the vertices down where the posed bones put them. */
export function settle(part, bones) {
  const m = part.names.map((n, i) => new THREE.Matrix4().multiplyMatrices(bones.get(n).world, part.inverse[i]));
  const { pos, nor } = part.mesh;
  const v = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (let i = 0; i < pos.length / 3; i++) {
    p.set(0, 0, 0);
    q.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = part.weights[i * 4 + k];
      if (!w) continue;
      const mat = m[part.joints[i * 4 + k]];
      p.addScaledVector(v.fromArray(pos, i * 3).applyMatrix4(mat), w);
      q.addScaledVector(v.fromArray(nor, i * 3).transformDirection(mat), w);
    }
    p.toArray(pos, i * 3);
    q.normalize().toArray(nor, i * 3);
  }
}

/**
 * Hand every weight to a smaller set of bones. `into(name)` names the bone that
 * takes it over; the result is glTF's JOINTS_0 and WEIGHTS_0 over `list`.
 */
export function reduce(part, list, into) {
  const n = part.mesh.pos.length / 3;
  const joints = new Uint8Array(n * 4);
  const weights = new Float32Array(n * 4);
  const target = part.names.map((name) => {
    const i = list.indexOf(into(name));
    if (i < 0) throw new Error(`nobody takes ${name}`);
    return i;
  });
  for (let i = 0; i < n; i++) {
    const sum = new Map();
    for (let k = 0; k < 4; k++) {
      const w = part.weights[i * 4 + k];
      if (w > 0.004) sum.set(target[part.joints[i * 4 + k]], (sum.get(target[part.joints[i * 4 + k]]) ?? 0) + w);
    }
    const best = [...sum].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = best.reduce((s, [, w]) => s + w, 0);
    best.forEach(([j, w], k) => { joints[i * 4 + k] = j; weights[i * 4 + k] = w / total; });
  }
  part.mesh.extra.JOINTS_0 = { size: 4, array: joints };
  part.mesh.extra.WEIGHTS_0 = { size: 4, array: weights };
}

/** Write bones as a flat set of joints, each at its own place with no turn of its own. */
export function addSkin(out, node, list, places) {
  const { doc, buffer, scene } = out;
  const skin = doc.createSkin('bones');
  const inverse = new Float32Array(list.length * 16);
  list.forEach((name, i) => {
    const p = places[name];
    const joint = doc.createNode(name).setTranslation(p);
    scene.addChild(joint);
    skin.addJoint(joint);
    new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]).toArray(inverse, i * 16);
  });
  skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(inverse).setBuffer(buffer));
  node.setSkin(skin);
  return skin;
}
