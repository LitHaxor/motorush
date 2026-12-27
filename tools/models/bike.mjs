// The motorcycle: "Motorcycle" by Silas6, taken apart so that it can work.
//
// The download is a statue. Its wheels are one mesh and nothing steers, so the
// front end - forks, bars, mudguard, wheel - is sorted out from the rest by
// which joined pieces sit where, and written as separate nodes:
//   body     everything bolted to the frame, with the head and tail lamps in it
//   glass    the windscreen
//   steering forks, yoke, bars and mirrors, about the steering head
//   lower    mudguard and axle, which ride up the forks with the wheel
//   front, rear  the wheels, each about its own axle
import * as THREE from 'three';
import { bounds, compact, filter, io, merge, readParts, simplify, sortPieces, tag, transform, visible, weld } from './lib/mesh.mjs';
import { bake, plate } from './lib/atlas.mjs';
import { addMesh, save, start } from './lib/write.mjs';

const FILE = '693e83d86e1e4e5b95e4314dbdd95d40.glb';
/** The original is a big bike, 2.4 m long; this brings the wheelbase to a metre and a half. */
const SCALE = 0.92;
/** Middle of the wheelbase, and the ground, in the original's units. */
const ORIGIN = new THREE.Vector3(0, -0.7434, -0.038);
/** Lamp kinds, as the game's shader knows them (src/render/vehicle.ts). */
const HEAD = 1;
const TAIL = 2;

/** A plain solid in the black plastic, for the parts the original left out. */
function solid(geometry, at, uv) {
  const g = geometry.index ? geometry : geometry.toNonIndexed();
  const n = g.attributes.position.count;
  const mesh = {
    pos: Float32Array.from(g.attributes.position.array), nor: Float32Array.from(g.attributes.normal.array),
    uv: new Float32Array(n * 2).map((_, i) => uv[i % 2]),
    idx: g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i), extra: {},
  };
  return transform(mesh, at);
}

export async function build(from, to) {
  const doc = await io.read(`${from}/${FILE}`);
  const parts = readParts(doc);
  const fit = new THREE.Matrix4().makeScale(SCALE, SCALE, SCALE)
    .multiply(new THREE.Matrix4().makeTranslation(-ORIGIN.x, -ORIGIN.y, -ORIGIN.z));

  const number = await plate(66, 58, '7 2K6').raw().toBuffer();
  const pictures = await bake(doc, parts, {
    width: 2048,
    sizes: { Main2: 1024, Shiny_props: 1024, Black_props: 1024, Wheels: 512, Engine1: 512, Main: 512, Lights: 256, Glass: 256 },
    paint: (mat, c) => (mat === 'Main2' && c[0] > 0.4 && c[2] < 0.25 ? 1 : 0),
    edit(name, tile) {
      const s = tile.size;
      const px = (u, v) => (Math.floor(v * s) * s + Math.floor(u * s)) * 3;
      if (name === 'Lights') {
        // The lenses come unlit-looking pink; a brake lamp that is off is dark red.
        for (let i = 0; i < tile.base.length; i += 3) {
          if (tile.base[i + 1] < 200) tile.base.set([120, 14, 12], i);
          else tile.base.set([205, 212, 220], i);
        }
      }
      if (name === 'Black_props' || name === 'Main') {
        // Modelled a shade off pure black, which no plastic is in daylight.
        // The frame and wheels are navy, too, which looks wrong on a red bike.
        for (let i = 0; i < tile.base.length; i += 3) {
          const [r, g, b] = tile.base.subarray(i, i + 3);
          const grey = (r + g + b) / 3;
          [r, g, b].forEach((c, k) => { tile.base[i + k] = Math.round(22 + (grey + (c - grey) * 0.2) * 0.86); });
        }
      }
      if (name === 'Shiny_props' || name === 'Engine1') {
        // Mirror-bright metal turns the sun into a searchlight. Used metal does not.
        for (let i = 0; i < tile.mr.length; i += 3) {
          tile.mr[i + 1] = Math.max(tile.mr[i + 1], 118);
          if (tile.mr[i + 2] > 128) for (let k = 0; k < 3; k++) tile.base[i + k] = Math.round(tile.base[i + k] * 0.72);
        }
      }
      if (name === 'Shiny_props') {
        const [w, h] = [66, 58];
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const at = px((436 + x) / 1024, (690 + (h - 1 - y)) / 1024);
            for (let k = 0; k < 3; k++) {
              tile.base[at + k] = number[(y * w + x) * 3 + k];
              tile.normal[at + k] = k === 2 ? 255 : 128;
            }
          }
        }
      }
    },
  });

  const bin = { body: [], glass: [], steering: [], lower: [], front: [], rear: [] };
  const front = (b) => b.max.z < -0.5;
  for (const { mat, mesh } of parts) {
    for (const [where, piece] of Object.entries(sortPieces(mesh, (b) => {
      const wide = b.max.x - b.min.x;
      if (mat === 'Wheels') return front(b) ? 'front' : 'rear';
      if (mat === 'Glass') return 'glass';
      if (mat === 'Main2') return b.min.z < -1 ? 'lower' : 'body';
      if (mat === 'Lights') return b.min.z > 0 ? 'tail' : 'head';
      if (mat === 'Shiny_props') return b.max.z < -0.2 ? 'steering' : 'body';
      if (mat === 'Black_props') {
        // Spokes, then discs, spin with the wheel; the axle between them does not.
        if (b.min.z < -0.76 && wide < 0.05) return 'front';
        if (b.min.z > 0.57 && wide < 0.05) return 'rear';
        if (b.max.z < -0.8) return 'lower';
        if (b.min.z < -0.54 && b.max.z < -0.36) return 'steering';
      }
      return 'body';
    }))) {
      tag(piece, '_LAMP', [where === 'head' ? HEAD : where === 'tail' ? TAIL : 0]);
      (bin[where] ?? bin.body).push(piece);
    }
  }

  const made = Object.fromEntries(Object.entries(bin).map(([k, list]) => [k, transform(merge(list), fit)]));

  // The bars are a hand's width too narrow for a grown rider. Pull the grips
  // out along the bar, and leave the mirrors above them where they are.
  const bars = made.steering;
  const barTop = (0.56 - ORIGIN.y) * SCALE;
  const barLow = (0.4 - ORIGIN.y) * SCALE;
  for (let i = 0; i < bars.pos.length; i += 3) {
    const [x, y] = [bars.pos[i], bars.pos[i + 1]];
    if (y > barTop || y < barLow || Math.abs(x) < 0.1) continue;
    bars.pos[i] += Math.sign(x) * Math.min(0.055, (Math.abs(x) - 0.1) * 0.9);
  }

  // Footpegs, which the original does without.
  const black = [(pictures.slots.Black_props.x + 60) / 2048, (pictures.slots.Black_props.y + 700) / 2048];
  for (const side of [-1, 1]) {
    const peg = new THREE.CylinderGeometry(0.013, 0.015, 0.105, 10);
    made.body = merge([
      made.body,
      tag(solid(peg, new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(side * 0.195, PEG.y, PEG.z), black), '_LAMP', [0]),
      tag(solid(new THREE.BoxGeometry(0.018, 0.12, 0.03), new THREE.Matrix4().makeRotationX(0.5).setPosition(side * 0.142, PEG.y + 0.045, PEG.z + 0.02), black), '_LAMP', [0]),
    ]);
  }

  const before = Object.values(made).reduce((n, m) => n + m.idx.length / 3, 0);
  const seen = visible(made.body);
  made.body = weld(filter(made.body, (t) => seen[t]));
  const budget = { body: 14500, glass: 500, steering: 3600, lower: 900, front: 2400, rear: 2400 };
  const report = [];
  for (const k of Object.keys(made)) {
    const { mesh } = simplify(weld(made[k]), budget[k], 0.004);
    made[k] = mesh;
    report.push(`${k} ${mesh.idx.length / 3}`);
  }
  console.log(`  ${before} triangles, ${report.join(', ')}`);

  const axle = (b) => { const c = bounds(b).getCenter(new THREE.Vector3()); return [0, c.y, c.z]; };
  const out = start({ ...pictures, copyright: 'Motorcycle by Silas6, CC-BY 4.0, https://sketchfab.com/3d-models/693e83d86e1e4e5b95e4314dbdd95d40' });
  const glass = out.doc.createMaterial('glass').setBaseColorFactor([0.02, 0.025, 0.03, 0.45]).setRoughnessFactor(0.06)
    .setMetallicFactor(0).setAlphaMode('BLEND').setDoubleSided(true);
  addMesh(out, 'body', made.body);
  addMesh(out, 'glass', made.glass, { mat: glass });
  addMesh(out, 'steering', made.steering);
  addMesh(out, 'lower', made.lower);
  addMesh(out, 'front', made.front, { at: axle(made.front) });
  addMesh(out, 'rear', made.rear, { at: axle(made.rear) });
  console.log(`  ${await save(out, `${to}/bike/bike.glb`)}`);

  // Where everything is, for src/render/bikemodel.ts to be written against.
  const r = (v) => v.toArray().map((x) => +x.toFixed(3)).join(', ');
  const profile = [];
  for (let z = -0.1; z < 0.6; z += 0.05) {
    let top = 0;
    for (let i = 0; i < made.body.pos.length; i += 3) {
      if (Math.abs(made.body.pos[i]) < 0.06 && Math.abs(made.body.pos[i + 2] - z) < 0.03) top = Math.max(top, made.body.pos[i + 1]);
    }
    profile.push(`${z.toFixed(2)}:${top.toFixed(3)}`);
  }
  console.log('  top of the tank and seat', profile.join(' '));
  const lamp = (kind) => bounds(filter(made.body, (t) => made.body.extra._LAMP.array[made.body.idx[t * 3]] === kind));
  console.log('  head', r(lamp(HEAD).min), '|', r(lamp(HEAD).max), ' tail', r(lamp(TAIL).min), '|', r(lamp(TAIL).max));
  const pipe = bounds(filter(made.body, (t) => {
    const [x, y, z] = made.body.pos.subarray(made.body.idx[t * 3] * 3);
    return x > 0.08 && y > 0.2 && y < 0.6 && z > 0.78;
  }));
  console.log('  exhaust', r(pipe.min), '|', r(pipe.max));
  console.log('  axles', axle(made.front).map((v) => v.toFixed(3)).join(' '), '/', axle(made.rear).map((v) => v.toFixed(3)).join(' '));
  const grip = bounds(filter(made.steering, (t) => {
    const [x, y] = made.steering.pos.subarray(made.steering.idx[t * 3] * 3);
    return x > 0.25 && y < barTop && y > barLow;
  }));
  console.log('  grip', r(grip.min), '|', r(grip.max));
}

/** Where the footpegs go, in finished metres. */
const PEG = { y: 0.305, z: 0.12 };
