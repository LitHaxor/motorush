// Plain triangle meshes, and the handful of things the models need done to them.
//
// A mesh here is { pos, nor, uv, idx } plus any extra per-vertex attributes in
// `extra`, each { size, array }. Everything is a flat typed array in metres.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';

await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

/** Read an accessor as plain floats, whatever it was stored as. */
export function floats(accessor) {
  if (!accessor) return null;
  const size = accessor.getElementSize();
  const out = new Float32Array(accessor.getCount() * size);
  const el = [];
  for (let i = 0; i < accessor.getCount(); i++) out.set(accessor.getElement(i, el), i * size);
  return out;
}

/** Every primitive of a glTF as { name, mat, mesh }, with its place in the scene baked in. */
export function readParts(doc) {
  const parts = [];
  for (const node of doc.getRoot().listNodes()) {
    const m = node.getMesh();
    if (!m) continue;
    const world = new THREE.Matrix4().fromArray(node.getWorldMatrix());
    for (const p of m.listPrimitives()) {
      const pos = floats(p.getAttribute('POSITION'));
      const n = pos.length / 3;
      const mesh = {
        pos,
        nor: floats(p.getAttribute('NORMAL')) ?? new Float32Array(n * 3),
        uv: floats(p.getAttribute('TEXCOORD_0')) ?? new Float32Array(n * 2),
        idx: p.getIndices() ? Uint32Array.from(p.getIndices().getArray()) : Uint32Array.from({ length: n }, (_, i) => i),
        extra: {},
      };
      transform(mesh, world);
      parts.push({ name: node.getName(), mat: p.getMaterial().getName(), mesh });
    }
  }
  return parts;
}

export function transform(mesh, m) {
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  for (let i = 0; i < mesh.pos.length; i += 3) {
    v.fromArray(mesh.pos, i).applyMatrix4(m).toArray(mesh.pos, i);
    v.fromArray(mesh.nor, i).applyMatrix3(nm).normalize().toArray(mesh.nor, i);
  }
  if (m.determinant() < 0) {
    for (let i = 0; i < mesh.idx.length; i += 3) {
      [mesh.idx[i], mesh.idx[i + 1]] = [mesh.idx[i + 1], mesh.idx[i]];
    }
  }
  return mesh;
}

export function bounds(...meshes) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  // Only what is drawn: a decimated mesh can carry vertices nothing uses.
  for (const m of meshes) for (const i of m.idx) box.expandByPoint(v.fromArray(m.pos, i * 3));
  return box;
}

/** Keep the triangles `keep(t)` says yes to, and only the vertices they use. */
export function filter(mesh, keep) {
  const idx = [];
  for (let t = 0; t < mesh.idx.length / 3; t++) {
    if (keep(t)) idx.push(mesh.idx[t * 3], mesh.idx[t * 3 + 1], mesh.idx[t * 3 + 2]);
  }
  return compact({ ...mesh, idx: Uint32Array.from(idx) });
}

export function compact(mesh) {
  const map = new Map();
  const idx = new Uint32Array(mesh.idx.length);
  mesh.idx.forEach((v, i) => {
    if (!map.has(v)) map.set(v, map.size);
    idx[i] = map.get(v);
  });
  const pick = (a, size) => {
    const out = new a.constructor(map.size * size);
    for (const [from, to] of map) for (let k = 0; k < size; k++) out[to * size + k] = a[from * size + k];
    return out;
  };
  return {
    pos: pick(mesh.pos, 3), nor: pick(mesh.nor, 3), uv: pick(mesh.uv, 2), idx,
    extra: Object.fromEntries(Object.entries(mesh.extra)
      .map(([k, e]) => [k, { size: e.size, array: pick(e.array, e.size) }])),
  };
}

export function merge(meshes) {
  const list = meshes.filter((m) => m.idx.length);
  const cat = (get, Type = Float32Array) => {
    const arrays = list.map(get);
    const out = new Type(arrays.reduce((n, a) => n + a.length, 0));
    let at = 0;
    for (const a of arrays) { out.set(a, at); at += a.length; }
    return out;
  };
  const names = Object.keys(list[0].extra);
  let base = 0;
  const idx = cat((m) => {
    const shifted = m.idx.map((i) => i + base);
    base += m.pos.length / 3;
    return shifted;
  }, Uint32Array);
  return {
    pos: cat((m) => m.pos), nor: cat((m) => m.nor), uv: cat((m) => m.uv), idx,
    extra: Object.fromEntries(names.map((k) => [k, {
      size: list[0].extra[k].size,
      array: cat((m) => m.extra[k].array, list[0].extra[k].array.constructor),
    }])),
  };
}

/** Give every vertex the same value of an attribute. */
export function tag(mesh, name, value) {
  const n = mesh.pos.length / 3;
  const array = new Float32Array(n * value.length);
  for (let i = 0; i < n; i++) array.set(value, i * value.length);
  mesh.extra[name] = { size: value.length, array };
  return mesh;
}

/** One vertex per distinct place, so a seam in the texture does not look like a gap. */
function byPlace(mesh, eps) {
  const seen = new Map();
  const at = new Uint32Array(mesh.pos.length / 3);
  for (let i = 0; i < at.length; i++) {
    const key = `${Math.round(mesh.pos[i * 3] / eps)},${Math.round(mesh.pos[i * 3 + 1] / eps)},${Math.round(mesh.pos[i * 3 + 2] / eps)}`;
    if (!seen.has(key)) seen.set(key, i);
    at[i] = seen.get(key);
  }
  return at;
}

/** Split a mesh into the pieces that are not joined to one another. */
export function components(mesh, eps = 1e-4) {
  const place = byPlace(mesh, eps);
  const parent = Uint32Array.from(place);
  const find = (i) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const a = find(place[mesh.idx[t]]);
    parent[find(place[mesh.idx[t + 1]])] = a;
    parent[find(place[mesh.idx[t + 2]])] = a;
  }
  const groups = new Map();
  for (let t = 0; t < mesh.idx.length / 3; t++) {
    const root = find(place[mesh.idx[t * 3]]);
    if (!groups.has(root)) groups.set(root, new Set());
    groups.get(root).add(t);
  }
  return [...groups.values()].map((set) => filter(mesh, (t) => set.has(t)));
}

/** Sort a mesh's joined pieces into bins; `which(box)` names the bin. */
export function sortPieces(mesh, which) {
  const bins = {};
  for (const piece of components(mesh)) (bins[which(bounds(piece), piece)] ??= []).push(piece);
  return Object.fromEntries(Object.entries(bins).map(([k, list]) => [k, merge(list)]));
}

/** Fewer triangles, keeping the outline, the shading and the texture seams. */
export function simplify(mesh, target, error = 0.01, { normals = 0.4, uvs = 0.6 } = {}) {
  const n = mesh.pos.length / 3;
  const extras = Object.values(mesh.extra);
  const stride = 5 + extras.reduce((s, e) => s + e.size, 0);
  const attrs = new Float32Array(n * stride);
  for (let i = 0; i < n; i++) {
    attrs.set(mesh.nor.subarray(i * 3, i * 3 + 3), i * stride);
    attrs.set(mesh.uv.subarray(i * 2, i * 2 + 2), i * stride + 3);
    let at = 5;
    for (const e of extras) {
      attrs.set(e.array.subarray(i * e.size, (i + 1) * e.size), i * stride + at);
      at += e.size;
    }
  }
  const weights = [normals, normals, normals, uvs, uvs, ...extras.flatMap((e) => Array(e.size).fill(e.weight ?? 0))];
  const [idx, reached] = MeshoptSimplifier.simplifyWithAttributes(
    mesh.idx, mesh.pos, 3, attrs, stride, weights, null, Math.min(mesh.idx.length, target * 3), error, ['Prune'],
  );
  return { mesh: compact({ ...mesh, idx }), full: idx, reached };
}

/** Merge vertices that are the same in every respect. */
export function weld(mesh) {
  const n = mesh.pos.length / 3;
  const seen = new Map();
  const map = new Uint32Array(n);
  const arrays = [[mesh.pos, 3, 1e5], [mesh.nor, 3, 500], [mesh.uv, 2, 1e5], ...Object.values(mesh.extra).map((e) => [e.array, e.size, 1e4])];
  for (let i = 0; i < n; i++) {
    let key = '';
    for (const [a, size, k] of arrays) for (let j = 0; j < size; j++) key += `${Math.round(a[i * size + j] * k)},`;
    if (!seen.has(key)) seen.set(key, i);
    map[i] = seen.get(key);
  }
  const idx = [];
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const [a, b, c] = [map[mesh.idx[t]], map[mesh.idx[t + 1]], map[mesh.idx[t + 2]]];
    if (a !== b && b !== c && c !== a) idx.push(a, b, c);
  }
  return compact({ ...mesh, idx: Uint32Array.from(idx) });
}

/**
 * Which triangles can be seen from outside, from any side.
 *
 * Downloaded vehicles are full of engines, inner doors and seats nobody will
 * ever see. Rather than guess from their names, draw the thing from all round
 * into a small depth buffer and keep whatever turns up. `glass` marks triangles
 * that can be seen through.
 */
export function visible(mesh, { glass = () => false, size = 700, views = 90, below = -0.35 } = {}) {
  const count = mesh.idx.length / 3;
  const seen = new Uint8Array(count);
  const box = bounds(mesh);
  const centre = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  const depth = new Float32Array(size * size);
  const id = new Int32Array(size * size);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let k = 0; k < views; k++) {
    // Evenly spread round a ball, leaving out what only a mole would see.
    const y = 1 - (k + 0.5) / views * (1 - below);
    const a = k * 2.399963;
    const r = Math.sqrt(1 - y * y);
    const cam = new THREE.Matrix4().lookAt(
      new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), new THREE.Vector3(), new THREE.Vector3(0, 1, 0.001),
    ).invert().multiply(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    depth.fill(-1e9);
    id.fill(-1);
    for (let t = 0; t < count; t++) {
      for (let c = 0; c < 3; c++) {
        v[c].fromArray(mesh.pos, mesh.idx[t * 3 + c] * 3).applyMatrix4(cam);
        v[c].x = (v[c].x / radius * 0.5 + 0.5) * size;
        v[c].y = (v[c].y / radius * 0.5 + 0.5) * size;
      }
      const [p, q, s] = v;
      const area = (q.x - p.x) * (s.y - p.y) - (q.y - p.y) * (s.x - p.x);
      if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(p.x, q.x, s.x) - 0.5));
      const x1 = Math.min(size - 1, Math.floor(Math.max(p.x, q.x, s.x) - 0.5));
      const y0 = Math.max(0, Math.ceil(Math.min(p.y, q.y, s.y) - 0.5));
      const y1 = Math.min(size - 1, Math.floor(Math.max(p.y, q.y, s.y) - 0.5));
      const through = glass(t);
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const x = px + 0.5;
          const yy = py + 0.5;
          const w1 = ((x - p.x) * (s.y - p.y) - (yy - p.y) * (s.x - p.x)) / area;
          const w2 = ((q.x - p.x) * (yy - p.y) - (q.y - p.y) * (x - p.x)) / area;
          if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
          if (through) { seen[t] = 1; continue; }
          const z = p.z + w1 * (q.z - p.z) + w2 * (s.z - p.z);
          const at = py * size + px;
          if (z > depth[at]) { depth[at] = z; id[at] = t; }
        }
      }
    }
    for (const t of id) if (t >= 0) seen[t] = 1;
  }
  return seen;
}
