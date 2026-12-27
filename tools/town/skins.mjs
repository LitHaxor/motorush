// Fetches the photographs the towns are built out of, and packs them for the game.
//
//   node tools/town/skins.mjs <folder to keep downloads in>
//
// Everything is from Poly Haven and CC0. Three things come out in public/town:
//
//   skins   walls, roofs and paving that repeat, one square of each
//   rooms   whole rooms seen from their middle, for what is behind a window
//   props   street furniture, cut down to a few hundred triangles each
//
// Each goes into one texture array, so a street full of different things is one
// material and one draw call.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const KEEP = process.argv[2];
const OUT = 'public/town';
mkdirSync(OUT, { recursive: true });

async function fetched(file, to) {
  if (!existsSync(to)) {
    const got = await fetch(file.url, { headers: { 'user-agent': 'texture-browser/1.0' } });
    const body = Buffer.from(await got.arrayBuffer());
    if (createHash('md5').update(body).digest('hex') !== file.md5) throw new Error(`bad download ${file.url}`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, body);
  }
  return readFileSync(to);
}
const filesOf = async (name) => (await fetch(`https://api.polyhaven.com/files/${name}`, { headers: { 'user-agent': 'texture-browser/1.0' } })).json();

// ----------------------------------------------------------------- skins

/** Name in the game, name at Poly Haven, metres across. Order is the layer. */
const SKINS = [
  ['brick', 'red_brick', 2.0],
  ['oldbrick', 'red_bricks_04', 3.0],
  ['palebrick', 'whitewashed_brick', 1.7],
  ['ashlar', 'sandstone_blocks_08', 3.0],
  ['plaster', 'white_plaster_02', 3.0],
  ['concrete', 'concrete_wall_008', 3.5],
  ['sheet', 'box_profile_metal_sheet', 2.0],
  ['planks', 'weathered_planks', 2.2],
  ['siding', 'dark_wooden_planks', 2.0],
  ['rubble', 'stone_wall_04', 2.4],
  ['slate', 'roof_slates_03', 2.6],
  ['clay', 'clay_roof_tiles_02', 2.6],
  ['thatch', 'reed_roof_04', 2.4],
  ['slabs', 'concrete_pavement_02', 2.4],
  ['setts', 'cobblestone_square', 1.8],
  ['tarmac', 'asphalt_02', 3.0],
  ['gravel', 'pebble_ground_01', 2.4],
  ['metal', 'concrete_floor_worn_001', 2.0],
  ['shutter', 'painted_metal_shutter', 1.6],
  ['granite', 'granite_tile', 2.0],
];
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

async function skins() {
  const listed = [];
  for (const [name, source, tile] of SKINS) {
    const files = await filesOf(source);
    const get = (kind) => fetched(files[kind]['1k'].jpg, join(KEEP, source, `${kind}.jpg`));
    const [colour, normal, rough] = [await get('Diffuse'), await get('nor_gl'), await get('Rough')];
    await sharp(colour).resize(1024, 1024).webp({ quality: 80, effort: 6 }).toFile(join(OUT, `${name}_c.webp`));
    const small = (b) => sharp(b).resize(512, 512).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const [n, r] = [await small(normal), await small(rough)];
    const packed = Buffer.alloc(512 * 512 * 3);
    for (let i = 0; i < 512 * 512; i++) {
      packed[i * 3] = n.data[i * n.info.channels];
      packed[i * 3 + 1] = n.data[i * n.info.channels + 1];
      packed[i * 3 + 2] = r.data[i * r.info.channels];
    }
    // Directions, not colours: whole chroma, or neighbouring bumps are blended.
    await sharp(packed, { raw: { width: 512, height: 512, channels: 3 } })
      .jpeg({ quality: 86, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(join(OUT, `${name}_n.jpg`));
    const tiny = await sharp(colour).resize(64, 64).removeAlpha().raw().toBuffer();
    const mean = [0, 1, 2].map((c) => {
      let sum = 0;
      for (let i = c; i < tiny.length; i += 3) sum += toLinear(tiny[i] / 255);
      return +(sum / (tiny.length / 3)).toFixed(4);
    });
    listed.push({ name, source, tile, mean });
    console.log('skin', name, mean);
  }
  return listed;
}

// ----------------------------------------------------------------- rooms

const ROOMS = [
  // Homes, then offices, then shops: the game picks by which stretch it is in.
  'lythwood_lounge', 'lythwood_room', 'hotel_room', 'anniversary_lounge', 'wooden_lounge', 'relax_inn_seaview_suite',
  'poly_haven_studio', 'small_empty_room_3', 'reading_room',
  'comfy_cafe', 'decor_shop', 'gear_store', 'warm_bar', 'warm_restaurant', 'witsand_woolshop', 'phone_shop',
];
async function rooms() {
  const [W, H] = [1024, 512];
  for (const [i, name] of ROOMS.entries()) {
    const files = await filesOf(name);
    const body = await fetched(files.hdri['1k'].hdr, join(KEEP, 'rooms', `${name}.hdr`));
    const hdr = new RGBELoader().setDataType(THREE.FloatType).parse(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
    let light = 0;
    let weight = 0;
    for (let y = 0; y < hdr.height; y++) {
      const w = Math.sin(((y + 0.5) / hdr.height) * Math.PI);
      for (let x = 0; x < hdr.width; x++) {
        const at = (y * hdr.width + x) * 4;
        light += Math.min(2, (hdr.data[at] + hdr.data[at + 1] + hdr.data[at + 2]) / 3) * w;
        weight += w;
      }
    }
    const gain = 0.2 / (light / weight);
    const out = Buffer.alloc(hdr.width * hdr.height * 3);
    for (let p = 0; p < hdr.width * hdr.height; p++) {
      for (let c = 0; c < 3; c++) {
        const v = hdr.data[p * 4 + c] * gain;
        const held = v / (1 + v * 0.55);
        out[p * 3 + c] = Math.min(255, Math.round((held <= 0.0031308 ? held * 12.92 : 1.055 * held ** (1 / 2.4) - 0.055) * 255));
      }
    }
    await sharp(out, { raw: { width: hdr.width, height: hdr.height, channels: 3 } }).resize(W, H).webp({ quality: 74, effort: 6 }).toFile(join(OUT, `room_${String(i).padStart(2, '0')}.webp`));
    console.log('room', name);
  }
  return ROOMS;
}

// ----------------------------------------------------------------- props

/** Name in the game, name at Poly Haven, triangles to keep, nodes to take. */
const PROPS = [
  ['cafechair', 'outdoor_table_chair_set_01', 900, /chair_01$/],
  ['cafetable', 'outdoor_table_chair_set_01', 700, /table$/],
  ['plasticchair', 'plastic_monobloc_chair_01', 700],
  ['picnic', 'wooden_picnic_table', 900],
  ['can', 'metal_trash_can', 900, /^((?!rust).)*$/],
  ['trashbag', 'trashbag', 500],
  ['hydrant', 'fire_hydrant', 1500, /^((?!aged|chain).)*$/],
  ['lantern', 'street_lamp_02', 2600],
  ['cabinet', 'utility_box_01', 900],
  ['cabinet2', 'utility_box_02', 900],
  ['manhole', 'water_manhole_cover', 260],
  ['planter', 'planter_box_01', 700],
  ['chalkboard', 'standing_chalkboard_01', 500],
  ['crate', 'plastic_crate_02', 1300],
  ['drum', 'Barrel_01', 700],
  ['cask', 'wine_barrel_01', 900],
  ['barrier', 'concrete_road_barrier_02', 500],
  ['basket', 'wicker_basket_01', 800],
  ['box', 'cardboard_box_01', 700],
  ['roundtable', 'round_wooden_table_02', 900],
  ['potplant', 'potted_plant_02', 2600],
  ['potplant2', 'potted_plant_01', 3000],
  ['walllamp', 'industrial_wall_lamp', 700],
];

async function props() {
  await MeshoptSimplifier.ready;
  MeshoptSimplifier.useExperimentalFeatures = true;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const listed = [];
  const pictures = [];
  const v = { position: [], normal: [], uv: [], layer: [] };
  const indices = [];
  let vertexCount = 0;
  for (const [name, source, target, only] of PROPS) {
    const files = await filesOf(source);
    const gltf = files.gltf['1k'].gltf;
    const root = join(KEEP, 'props', source);
    const at = join(root, `${source}.gltf`);
    await fetched(gltf, at);
    for (const [rel, file] of Object.entries(gltf.include ?? {})) {
      if (rel.includes('..')) throw new Error(`odd path ${rel}`);
      await fetched(file, join(root, rel));
    }
    const doc = await io.read(at);
    const parts = [];
    const nodes = doc.getRoot().listNodes().filter((n) => n.getMesh());
    for (const node of only ? nodes.filter((n) => only.test(n.getName())) : nodes) {
      const m = new THREE.Matrix4().fromArray(node.getWorldMatrix());
      const nm = new THREE.Matrix3().getNormalMatrix(m);
      for (const prim of node.getMesh().listPrimitives()) {
        const pos = prim.getAttribute('POSITION');
        const nor = prim.getAttribute('NORMAL');
        const uv = prim.getAttribute('TEXCOORD_0');
        const n = pos.getCount();
        const position = new Float32Array(n * 3);
        const extra = new Float32Array(n * 5);
        const p = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
          p.fromArray(pos.getElement(i, [])).applyMatrix4(m).toArray(position, i * 3);
          p.fromArray(nor.getElement(i, [])).applyMatrix3(nm).normalize().toArray(extra, i * 5);
          const t = uv.getElement(i, []);
          extra[i * 5 + 3] = t[0];
          extra[i * 5 + 4] = t[1];
        }
        parts.push({ position, extra, index: Uint32Array.from(prim.getIndices().getArray()), material: prim.getMaterial() });
      }
    }
    // Standing on the ground with its middle over the origin.
    const box = new THREE.Box3();
    for (const part of parts) box.union(new THREE.Box3().setFromArray(part.position));
    const mid = box.getCenter(new THREE.Vector3());
    const total = parts.reduce((a, q) => a + q.index.length / 3, 0);
    const start = indices.length;
    for (const part of parts) {
      let layer = pictures.findIndex((q) => q.material === part.material);
      if (layer < 0) {
        layer = pictures.length;
        pictures.push({ material: part.material, name });
      }
      const share = Math.max(60, Math.round((target * part.index.length) / 3 / total));
      const [simple] = MeshoptSimplifier.simplifyWithAttributes(
        part.index, part.position, 3, part.extra, 5, [0.3, 0.3, 0.3, 0.6, 0.6], null,
        Math.min(part.index.length, share * 3), 0.05, [],
      );
      const kept = simple.length > share * 6
        ? MeshoptSimplifier.simplifySloppy(part.index, part.position, 3, null, share * 3, 0.1)[0] : simple;
      const [remap, unique] = MeshoptSimplifier.compactMesh(kept);
      const back = new Uint32Array(unique);
      remap.forEach((to, i) => { if (to !== 0xffffffff) back[to] = i; });
      for (const i of back) {
        v.position.push(part.position[i * 3] - mid.x, part.position[i * 3 + 1] - box.min.y, part.position[i * 3 + 2] - mid.z);
        v.normal.push(...part.extra.subarray(i * 5, i * 5 + 3));
        v.uv.push(part.extra[i * 5 + 3], part.extra[i * 5 + 4]);
        v.layer.push(layer);
      }
      for (const i of kept) indices.push(vertexCount + i);
      vertexCount += unique;
    }
    const size = box.getSize(new THREE.Vector3()).toArray().map((x) => +x.toFixed(2));
    listed.push({ name, source, start, count: indices.length - start, size });
    console.log('prop', name, total, '->', (indices.length - start) / 3, 'triangles', size.join(' x '), 'm');
  }

  // One tall picture of everything, colour on one and the bumps on another.
  const N = 512;
  const cols = 2;
  const rows = Math.ceil(pictures.length / cols);
  const colour = Buffer.alloc(N * cols * N * rows * 4, 255);
  const bumps = Buffer.alloc(N * cols * N * rows * 3, 128);
  const lay = (from, to, channels, i) => {
    const left = (i % cols) * N;
    const top = Math.floor(i / cols) * N;
    for (let y = 0; y < N; y++) from.copy(to, ((top + y) * N * cols + left) * channels, y * N * channels, (y + 1) * N * channels);
  };
  const read = async (tex, channels) => {
    if (!tex) return null;
    const image = sharp(Buffer.from(tex.getImage())).resize(N, N).toColourspace('srgb');
    return (channels === 4 ? image.ensureAlpha() : image.removeAlpha()).raw().toBuffer();
  };
  for (const [i, { material }] of pictures.entries()) {
    const base = await read(material.getBaseColorTexture(), 4);
    if (material.getAlphaMode() === 'OPAQUE') for (let k = 3; k < base.length; k += 4) base[k] = 255;
    lay(base, colour, 4, i);
    const n = await read(material.getNormalTexture(), 3);
    const arm = await read(material.getMetallicRoughnessTexture(), 3);
    const b = Buffer.alloc(N * N * 3);
    for (let k = 0; k < N * N; k++) {
      b[k * 3] = n ? n[k * 3] : 128;
      b[k * 3 + 1] = n ? n[k * 3 + 1] : 128;
      b[k * 3 + 2] = arm ? arm[k * 3 + 1] : 160;
    }
    lay(b, bumps, 3, i);
  }
  const size = { width: N * cols, height: N * rows };
  await sharp(colour, { raw: { ...size, channels: 4 } }).webp({ quality: 80, alphaQuality: 90, effort: 6 }).toFile(join(OUT, 'props_c.webp'));
  await sharp(bumps, { raw: { ...size, channels: 3 } }).jpeg({ quality: 84, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(join(OUT, 'props_n.jpg'));

  const chunks = [];
  const table = {};
  let offset = 0;
  const put = (key, array) => {
    table[key] = [offset, array.length];
    chunks.push(Buffer.from(array.buffer, array.byteOffset, array.byteLength), Buffer.alloc((8 - (array.byteLength % 8)) % 8));
    offset += array.byteLength + ((8 - (array.byteLength % 8)) % 8);
  };
  put('position', Float32Array.from(v.position));
  put('normal', Float32Array.from(v.normal));
  put('uv', Float32Array.from(v.uv));
  put('layer', Uint8Array.from(v.layer));
  put('index', Uint32Array.from(indices));
  writeFileSync(join(OUT, 'props.bin'), Buffer.concat(chunks));
  return { items: listed, layers: pictures.length, cols, table };
}

const only = process.argv[3];
const at = 'src/render/city/town.json';
const was = existsSync(at) ? JSON.parse(readFileSync(at)) : {};
const made = {
  skins: !only || only === 'skins' ? await skins() : was.skins,
  rooms: !only || only === 'rooms' ? await rooms() : was.rooms,
  props: !only || only === 'props' ? await props() : was.props,
};
writeFileSync(at, `${JSON.stringify(made, null, 1)}\n`);
