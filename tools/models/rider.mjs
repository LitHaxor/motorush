// The rider: "Racer Girl" by Peter_D, dressed for the job.
//
// The original stands in a thin red jumpsuit and trainers with her hands open.
// Riding needs fists round a pair of grips, leathers with some thickness to
// them, boots, and a colour that can change, so all of that is done here once:
// the fingers are closed and folded into the hand bone, the body is filled out,
// and suit.mjs paints on something to wear.
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { io, simplify, weld } from './lib/mesh.mjs';
import { addSkin, bend, jointAt, readSkinned, reduce, rig, settle } from './lib/skin.mjs';
import { addMesh, save, start } from './lib/write.mjs';
import { bump, ramp } from './lib/survey.mjs';
import { dress } from './suit.mjs';

const FILE = 'c64ba6f76a804c7f99563bfcef225f06.glb';
/** Boot soles to the top of the helmet, metres. */
const HEIGHT = 1.8;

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

  const cloth = doc.getRoot().listMaterials()[0];
  const suit = await dress(cloth, mesh, 'MOTORUSH');
  // The same suit with another word on the back, for whoever is chasing you.
  writeFileSync(`${to}/people/police_suit.webp`, (await dress(cloth, mesh, 'POLICE')).base);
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
