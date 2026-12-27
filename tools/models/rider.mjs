// The rider: "Racer Girl" by Peter_D, dressed for the job.
//
// The original stands in a thin red jumpsuit and trainers with her hands open.
// Riding needs fists round a pair of grips, leathers with some thickness to
// them, boots, and a colour that can change, so all of that is done here once:
// the fingers are closed and folded into the hand bone, the body is filled out,
// and a suit is painted on by where each point of the picture sits on the body.
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import sharp from 'sharp';
import { io, simplify, weld } from './lib/mesh.mjs';
import { addSkin, bend, jointAt, readSkinned, reduce, rig, settle } from './lib/skin.mjs';
import { addMesh, save, start } from './lib/write.mjs';
import { toSrgb } from './lib/atlas.mjs';

const FILE = 'c64ba6f76a804c7f99563bfcef225f06.glb';
/** Boot soles to the top of the helmet, metres. */
const HEIGHT = 1.8;
const SIZE = 1024;
/** Painted at twice that and shrunk, so a stripe has a clean edge. */
const DRAWN = SIZE * 2;

export const BONES = [
  'pelvis', 'spine', 'chest', 'neck', 'head',
  'clavicleL', 'armL', 'forearmL', 'handL', 'clavicleR', 'armR', 'forearmR', 'handR',
  'thighL', 'calfL', 'footL', 'thighR', 'calfR', 'footR',
];
/** Which of ours each of theirs folds into. */
function into(name) {
  const n = name.replace('Bip001 ', '');
  const side = n[0];
  if (/Finger|Hand/.test(n)) return `hand${side}`;
  if (/Toe|Foot/.test(n)) return `foot${side}`;
  if (/Calf/.test(n)) return `calf${side}`;
  if (/Thigh/.test(n)) return `thigh${side}`;
  if (/Forearm/.test(n)) return `forearm${side}`;
  if (/UpperArm/.test(n)) return `arm${side}`;
  if (/Clavicle/.test(n)) return `clavicle${side}`;
  if (/Head/.test(n)) return 'head';
  if (/Neck/.test(n)) return 'neck';
  if (/Spine2/.test(n)) return 'chest';
  if (/Spine1/.test(n)) return 'spine';
  return 'pelvis';
}

/** Close a hand round a bar: every finger curls the way it is already bent. */
function grip(bones, side) {
  const at = (n) => jointAt(bones, `Bip001 ${side} ${n}`);
  for (const f of [1, 2, 3, 4]) {
    const root = at(`Finger${f}`);
    const along = at(`Finger${f}1`).sub(root).normalize();
    const curl = at(`Finger${f}2`).sub(at(`Finger${f}1`)).normalize();
    const hinge = along.cross(curl).normalize();
    [['', 1.15], ['1', 1.35], ['2', 0.95]].forEach(([k, angle]) => bend(bones, `Bip001 ${side} Finger${f}${k}`, hinge, angle));
  }
  const thumb = at('Finger01').sub(at('Finger0')).normalize();
  const across = at('Finger4').sub(at('Finger1')).normalize();
  const hinge = thumb.cross(across).normalize();
  bend(bones, `Bip001 ${side} Finger0`, hinge, 0.45);
  bend(bones, `Bip001 ${side} Finger01`, hinge, 0.55);
}

const bump = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));
const ramp = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Half the width a rider in leathers is at each height, metres. */
const BUILD = [[0.86, 0.186], [0.95, 0.186], [1.05, 0.176], [1.15, 0.165], [1.25, 0.172], [1.36, 0.19], [1.42, 0.2]];
const between = (list, y) => {
  const i = Math.max(1, list.findIndex(([h]) => h > y));
  const [[y0, a], [y1, b]] = [list[i - 1], list[i]];
  return a + (b - a) * Math.min(1, Math.max(0, (y - y0) / (y1 - y0)));
};
const SHOULDER = 0.026;

export async function build(from, to) {
  const doc = await io.read(`${from}/${FILE}`);
  const [part] = readSkinned(doc);
  const bones = rig(doc);
  grip(bones, 'L');
  grip(bones, 'R');
  settle(part, bones);

  // Metres, on the ground, and facing down the road, which is -Z.
  const scale = HEIGHT / 4.7435;
  const fit = (v) => v.set(-(v.x - 0.0045) * scale, (v.y + 0.0166) * scale, -v.z * scale);
  const place = {};
  for (const [name, bone] of Object.entries({
    pelvis: 'Spine', spine: 'Spine1', chest: 'Spine2', neck: 'Neck', head: 'Head',
    clavicleL: 'L Clavicle', armL: 'L UpperArm', forearmL: 'L Forearm', handL: 'L Hand',
    clavicleR: 'R Clavicle', armR: 'R UpperArm', forearmR: 'R Forearm', handR: 'R Hand',
    thighL: 'L Thigh', calfL: 'L Calf', footL: 'L Foot', thighR: 'R Thigh', calfR: 'R Calf', footR: 'R Foot',
  })) place[name] = fit(jointAt(bones, `Bip001 ${bone}`));
  // Where a bar passes through a closed fist, and which way it comes out: the
  // thumb's side of the hand.
  for (const s of ['L', 'R']) {
    place[`thumb${s}`] = fit(jointAt(bones, `Bip001 ${s} Finger1`)).sub(fit(jointAt(bones, `Bip001 ${s} Finger4`))).normalize();
    const knuckles = fit(jointAt(bones, `Bip001 ${s} Finger2`)).add(fit(jointAt(bones, `Bip001 ${s} Finger3`))).multiplyScalar(0.5);
    const tips = fit(jointAt(bones, `Bip001 ${s} Finger22`)).add(fit(jointAt(bones, `Bip001 ${s} Finger32`))).multiplyScalar(0.5);
    place[`grip${s}`] = knuckles.lerp(tips, 0.5);
  }

  reduce(part, BONES, into);
  const { mesh } = part;
  const { pos, nor } = mesh;
  const joints = mesh.extra.JOINTS_0.array;
  const weights = mesh.extra.WEIGHTS_0.array;
  const share = (i, test) => {
    let w = 0;
    for (let k = 0; k < 4; k++) if (test(BONES[joints[i * 4 + k]])) w += weights[i * 4 + k];
    return w;
  };
  const v = new THREE.Vector3();
  // How wide she is to begin with, so the suit can be cut to BUILD instead.
  const slim = Array.from({ length: 40 }, () => 0);
  for (let i = 0; i < pos.length / 3; i++) {
    fit(v.fromArray(pos, i * 3));
    const bin = Math.floor(v.y / 0.05);
    if (share(i, (b) => /arm|hand/.test(b)) < 0.15) slim[bin] = Math.max(slim[bin], Math.abs(v.x));
  }
  const width = slim.map((w, i) => [(i + 0.5) * 0.05, w]);
  const girth = (y) => (y < 0.8 || y > 1.46 ? 1
    : 1 + (between(BUILD, y) / between(width, y) - 1) * ramp(y, 0.8, 0.9) * (1 - ramp(y, 1.41, 1.46)));
  for (let i = 0; i < pos.length / 3; i++) {
    fit(v.fromArray(pos, i * 3)).toArray(pos, i * 3);
    nor[i * 3] *= -1;
    nor[i * 3 + 2] *= -1;

    // Leathers. The torso gains a rider's shoulders and loses the hourglass.
    const arm = share(i, (b) => /arm|hand/.test(b));
    const leg = share(i, (b) => /thigh|calf/.test(b));
    const head = share(i, (b) => /head/.test(b));
    const y = pos[i * 3 + 1];
    const body = 1 - arm - head;
    pos[i * 3] += body * (1 - leg) * pos[i * 3] * (girth(y) - 1) + arm * Math.sign(pos[i * 3]) * SHOULDER;
    const z = pos[i * 3 + 2];
    const front = body * bump(y, 1.33, 0.09) * ramp(-z, 0.0, 0.08);
    pos[i * 3 + 2] += front * 0.05 + body * 0.022 * bump(y, 1.15, 0.1) * (z > 0 ? 1 : -0.4)
      // The hump behind the neck that every racing suit has.
      + body * 0.045 * bump(y, 1.4, 0.075) * bump(pos[i * 3], 0, 0.085) * ramp(nor[i * 3 + 2], 0.1, 0.7);
    // Leathers are cut flat across the seat.
    pos[i * 3 + 2] -= (body - share(i, (b) => /calf/.test(b))) * 0.42 * bump(y, 0.965, 0.1) * Math.max(0, pos[i * 3 + 2] - 0.045);
    const thick = 0.006 * arm * share(i, (b) => /arm/.test(b)) + 0.008 * leg;
    for (let k = 0; k < 3; k++) pos[i * 3 + k] += nor[i * 3 + k] * thick;
  }
  for (const s of ['L', 'R']) {
    const out = s === 'L' ? -SHOULDER : SHOULDER;
    for (const b of ['arm', 'forearm', 'hand', 'grip']) place[b + s].x += out;
  }

  // Anything in the helmet's own colour can be painted apart from the suit.
  const helmet = new Uint8Array(pos.length / 3);
  for (let i = 0; i < helmet.length; i++) helmet[i] = share(i, (b) => b === 'head') > 0.6 && pos[i * 3 + 1] > 1.42 ? 1 : 0;
  mesh.extra._HELMET = { size: 1, array: helmet };

  const suit = await dress(doc.getRoot().listMaterials()[0], mesh, share);
  const body = simplify(weld(mesh), 12000, 0.004).mesh;

  const shell = [new THREE.Vector3(9, 9, 9), new THREE.Vector3(-9, -9, -9)];
  for (let i = 0; i < helmet.length; i++) if (helmet[i] && pos[i * 3 + 1] > 1.54) { shell[0].min(v.fromArray(pos, i * 3)); shell[1].max(v); }
  place.helmet = shell[0].add(shell[1]).multiplyScalar(0.5).setX(0);

  const out = start({ ...suit, copyright: 'Racer Girl by Peter_D, CC-BY 4.0, https://sketchfab.com/3d-models/c64ba6f76a804c7f99563bfcef225f06' });
  const node = addMesh(out, 'rider', body);
  const places = Object.fromEntries(Object.entries(place).map(([k, p]) => [k, p.toArray().map((x) => +x.toFixed(4))]));
  addSkin(out, node, BONES, places);
  console.log(`  ${mesh.idx.length / 3} -> ${body.idx.length / 3} triangles, ${await save(out, `${to}/people/rider.glb`)}`);
  // The game poses a rider from these whether or not the model has loaded.
  const lines = Object.entries(places).map(([k, p]) => `  ${JSON.stringify(k)}: ${JSON.stringify(p)}`);
  writeFileSync(new URL('../../src/render/riderbody.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`);
}

/** What the picture knows about each of its pixels: where that is on the body. */
function whereabouts(mesh, size) {
  const at = new Float32Array(size * size * 3);
  const facing = new Float32Array(size * size * 3);
  const head = new Uint8Array(size * size);
  const set = new Uint8Array(size * size);
  const { pos, nor, uv, idx } = mesh;
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]];
    const p = tri.map((i) => [uv[i * 2] * size, uv[i * 2 + 1] * size]);
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
    if (Math.abs(area) < 1e-9) continue;
    const range = (k) => [Math.max(0, Math.floor(Math.min(p[0][k], p[1][k], p[2][k])) - 1), Math.min(size - 1, Math.ceil(Math.max(p[0][k], p[1][k], p[2][k])) + 1)];
    const [x0, x1] = range(0);
    const [y0, y1] = range(1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const b = ((px - p[0][0]) * (p[2][1] - p[0][1]) - (py - p[0][1]) * (p[2][0] - p[0][0])) / area;
        const c = ((p[1][0] - p[0][0]) * (py - p[0][1]) - (p[1][1] - p[0][1]) * (px - p[0][0])) / area;
        const a = 1 - b - c;
        const d = y * size + x;
        const inside = Math.min(a, b, c) >= 0;
        if (!inside && (set[d] || Math.min(a, b, c) < -0.5)) continue;
        set[d] = inside ? 2 : 1;
        for (let k = 0; k < 3; k++) {
          at[d * 3 + k] = a * pos[tri[0] * 3 + k] + b * pos[tri[1] * 3 + k] + c * pos[tri[2] * 3 + k];
          facing[d * 3 + k] = a * nor[tri[0] * 3 + k] + b * nor[tri[1] * 3 + k] + c * nor[tri[2] * 3 + k];
        }
        head[d] = mesh.extra._HELMET.array[tri[0]];
      }
    }
  }
  return { at, facing, head, set };
}

/** Lettering for the back, as a mask read by position. */
async function lettering(text, width, height) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000"/>
    <text x="50%" y="${height * 0.8}" font-family="Helvetica,Arial" font-weight="900" font-style="italic" font-size="${height}" text-anchor="middle" fill="#fff" textLength="${width * 0.94}" lengthAdjust="spacingAndGlyphs">${text}</text></svg>`;
  return sharp(Buffer.from(svg)).greyscale().raw().toBuffer();
}

/** Paint the suit. Answers with the same three pictures as everything else. */
async function dress(material, mesh) {
  const size = DRAWN;
  const raw = async (t) => sharp(t.getImage()).removeAlpha().resize(size, size).raw().toBuffer();
  const src = await raw(material.getBaseColorTexture());
  // Which cloth is which, read off a blurred copy: the original is speckled.
  const cloth = await sharp(material.getBaseColorTexture().getImage()).removeAlpha().resize(size, size).blur(5).raw().toBuffer();
  const mr = await raw(material.getMetallicRoughnessTexture());
  const occ = await raw(material.getOcclusionTexture());
  const { at, facing, head, set } = whereabouts(mesh, size);
  const [TW, TH] = [512, 72];
  const words = await lettering('MOTORUSH', TW, TH);

  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  const PAINT = 0;
  const BLACK = 1;
  const WHITE = 2;
  const VISOR = 3;
  const BOOT = 4;
  for (let i = 0; i < size * size; i++) {
    const r = src[i * 3] / 255;
    const [x, y, z] = at.subarray(i * 3, i * 3 + 3);
    const [nx, , nz] = facing.subarray(i * 3, i * 3 + 3);
    const ax = Math.abs(x);
    const red = cloth[i * 3] > 100 && cloth[i * 3 + 1] < cloth[i * 3] * 0.42;
    let what = red ? PAINT : BLACK;
    if (set[i] && head[i]) {
      if (!red) what = z < 0 && y > 1.58 ? VISOR : BLACK;
      // A pair of stripes over the crown, and a dark band round the base.
      else if (ax > 0.02 && ax < 0.036 && y > 1.7) what = WHITE;
      else if (y < 1.585 && (z > -0.02 || y < 1.5)) what = BLACK;
    } else if (set[i]) {
      const arm = ax > 0.215 + Math.max(0, y - 1.3) * 0.2;
      if (y < 0.33) what = y > 0.315 ? WHITE : BOOT;
      else if (arm) {
        // Past the elbow is glove and gauntlet; a band above it.
        if (y < 1.115) what = BLACK;
        else if (y < 1.14) what = WHITE;
        else if (nx * Math.sign(x) > 0.55 && y > 1.3) what = BLACK;
      } else if (y < 0.93) {
        // Knee pads, and a stripe down the outside of the thigh.
        const round = Math.abs(Math.atan2(z - 0.01, ax - 0.115));
        what = PAINT;
        if (y > 0.42 && y < 0.6 && nz < -0.35) what = BLACK;
        else if (ax > 0.13 && round < 0.62 && y > 0.36) what = round > 0.45 ? WHITE : BLACK;
      } else if (y > 1.205 && y < 1.39 && nz > 0.05) {
        // Across the shoulder blades: a black yoke, edged in white, with the name on it.
        what = BLACK;
        if (y < 1.217) what = WHITE;
        const u = (x + 0.135) / 0.27;
        const w = (1.315 - y) / 0.05;
        if (u > 0 && u < 1 && w > 0 && w < 1 && nz > 0.3
          && words[Math.floor(w * TH) * TW + Math.floor(u * TW)] > 110) what = WHITE;
      } else if (y >= 1.39 && nz > 0.05) {
        what = BLACK;
      } else {
        what = nz <= 0.05 && y > 1.205 && y < 1.235 ? WHITE : PAINT;
        // The open neck of the jumpsuit is a zipped collar on leathers.
        if (!red && y > 1.33 && ax < 0.09) what = BLACK;
        if (ax < 0.004 && nz < -0.2) what = BLACK;
      }
    }

    const occlusion = 0.35 + 0.65 * occ[i * 3] / 255;
    // The folds are painted into the original's red; keep them, drop the red.
    const lum = Math.min(1.25, Math.max(0.35, (red ? (r / 0.76) ** 1.7 : 0.8))) * occlusion;
    const grey = { [PAINT]: 0.8, [BLACK]: 0.022, [WHITE]: 0.78, [VISOR]: 0.008, [BOOT]: 0.016 }[what] * (what === VISOR ? 1 : lum);
    const tone = toSrgb(grey);
    base.fill(tone, i * 3, i * 3 + 3);
    orm[i * 3] = what === PAINT ? 255 : 0;
    const rough = mr[i * 3 + 1] / 255;
    orm[i * 3 + 1] = Math.round(255 * (what === VISOR ? 0.05 : head[i] ? 0.16 : what === BOOT ? 0.38 : 0.36 + rough * 0.18));
    orm[i * 3 + 2] = what === VISOR ? 60 : 0;
  }
  const out = (data) => sharp(data, { raw: { width: size, height: size, channels: 3 } }).resize(SIZE, SIZE).webp({ quality: 92, smartSubsample: true, effort: 6 }).toBuffer();
  return {
    base: await out(base),
    orm: await out(orm),
    normal: await sharp(material.getNormalTexture().getImage()).removeAlpha().resize(SIZE, SIZE).webp({ quality: 90, smartSubsample: true, effort: 6 }).toBuffer(),
  };
}
