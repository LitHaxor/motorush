// Writes finished meshes out as compressed GLB.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Document, Logger } from '@gltf-transform/core';
import { EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from '@gltf-transform/extensions';
import { quantize, reorder } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { io } from './mesh.mjs';

await MeshoptEncoder.ready;
io.registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

const TYPES = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4' };

export function start({ base, orm, normal, copyright }) {
  const doc = new Document();
  doc.getRoot().getAsset().copyright = copyright;
  const buffer = doc.createBuffer();
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const texture = (name, image) => doc.createTexture(name).setImage(image).setMimeType('image/webp');
  const material = doc.createMaterial('all').setRoughnessFactor(1).setMetallicFactor(1);
  if (base) material.setBaseColorTexture(texture('base', base));
  if (orm) material.setMetallicRoughnessTexture(texture('orm', orm));
  if (normal) material.setNormalTexture(texture('normal', normal));
  return { doc, buffer, material, scene: doc.createScene() };
}

/** `lods` are further index lists over the same vertices, for the same thing further off. */
export function addMesh({ doc, buffer, material, scene }, name, mesh, { at = [0, 0, 0], mat = material, lods = [] } = {}) {
  const accessor = (array, type) => doc.createAccessor().setArray(array).setType(type).setBuffer(buffer);
  const pos = Float32Array.from(mesh.pos, (v, i) => v - at[i % 3]);
  const attributes = { POSITION: accessor(pos, 'VEC3'), NORMAL: accessor(mesh.nor, 'VEC3'), TEXCOORD_0: accessor(mesh.uv, 'VEC2') };
  for (const [key, e] of Object.entries(mesh.extra)) attributes[key] = accessor(e.array, TYPES[e.size]);
  const narrow = (idx) => (mesh.pos.length / 3 < 65536 ? Uint16Array.from(idx) : idx);
  const node = doc.createNode(name).setTranslation(at);
  [mesh.idx, ...lods].forEach((idx, i) => {
    const prim = doc.createPrimitive().setIndices(accessor(narrow(idx), 'SCALAR')).setMaterial(mat);
    for (const [key, a] of Object.entries(attributes)) prim.setAttribute(key, a);
    const m = doc.createMesh(`${name}${i ? `_far${i}` : ''}`).addPrimitive(prim);
    if (i) node.addChild(doc.createNode(`${name}_far${i}`).setMesh(m));
    else node.setMesh(m);
  });
  scene.addChild(node);
  return node;
}

export async function save({ doc }, file, extras = {}) {
  doc.getRoot().setExtras(extras);
  doc.getRoot().listScenes()[0].setExtras(extras);
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    // Positions stay as they are: whole metres matter to the shaders, and at
    // these vertex counts the difference is a few hundred kilobytes.
    quantize({ pattern: /^(NORMAL|TEXCOORD_0|WEIGHTS_0)$/, quantizeNormal: 10, quantizeTexcoord: 14 }),
  );
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const bytes = await io.writeBinary(doc);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return `${(bytes.length / 1048576).toFixed(2)} MB`;
}
