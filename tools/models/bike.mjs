// The motorcycle: "Motorcycle" by Silas6, taken apart so that it can work.
//
// The download is a statue. Its wheels are one mesh and nothing steers, so the
// front end - forks, bars, mudguard, wheel - is sorted out from the rest by
// which joined pieces sit where. It goes out as one mesh even so, since a grid of
// them has to be drawn at once: every vertex is told which moving part it is on,
// and the game's shader does the moving. What is lacquered is kept apart from what
// is not, because lacquer costs more to light.
import * as THREE from 'three';
import { bounds, filter, io, merge, readParts, simplify, sortPieces, tag, transform, visible, weld } from './lib/mesh.mjs';
import { bake, plate, toSrgb } from './lib/atlas.mjs';
import { bump, cloudy, engrave, lines, noise, ramp, survey } from './lib/survey.mjs';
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
          tile.mr[i + 1] = Math.max(tile.mr[i + 1], name === 'Engine1' ? 150 : 118);
          if (tile.mr[i + 2] > 128) for (let k = 0; k < 3; k++) tile.base[i + k] = Math.round(tile.base[i + k] * (name === 'Engine1' ? 0.62 : 0.72));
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
    wear(pictures) {
      const whole = merge(parts.map((p) => ({ ...p.mesh, pos: p.mesh.pos.slice(), nor: p.mesh.nor.slice(), extra: {} })));
      age(pictures, transform(whole, fit));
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
      tag(piece, '_PART', [Math.max(0, PARTS.indexOf(where))]);
      tag(piece, '_PAINTED', [mat === 'Main2' ? 1 : 0]);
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
    const bare = (mesh) => tag(tag(tag(mesh, '_LAMP', [0]), '_PART', [0]), '_PAINTED', [0]);
    made.body = merge([
      made.body,
      bare(solid(peg, new THREE.Matrix4().makeRotationZ(Math.PI / 2).setPosition(side * 0.195, PEG.y, PEG.z), black)),
      bare(solid(new THREE.BoxGeometry(0.018, 0.12, 0.03), new THREE.Matrix4().makeRotationX(0.5).setPosition(side * 0.142, PEG.y + 0.045, PEG.z + 0.02), black)),
    ]);
  }

  const before = Object.values(made).reduce((n, m) => n + m.idx.length / 3, 0);
  const seen = visible(made.body);
  made.body = weld(filter(made.body, (t) => seen[t]));
  const budget = { body: 11000, glass: 300, steering: 2300, lower: 800, front: 1700, rear: 1700 };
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
  const solidParts = merge(PARTS.map((k) => made[k]));
  const lacquered = (t) => solidParts.extra._PAINTED.array[solidParts.idx[t * 3]] > 0.5;
  // Seen from further off the screen is a dark shape, and the same shape does for
  // the shadow at any distance.
  const screen = { ...made.glass, uv: new Float32Array(made.glass.uv.length).map((_, i) => black[i % 2]) };
  for (const e of ['_LAMP', '_PART']) solidParts.extra[e].weight = 1;
  const far = simplify(weld(merge([solidParts, screen])), 3000, 0.05, { uvs: 0.25 }).mesh;
  addMesh(out, 'paint', shipped(filter(solidParts, lacquered)));
  addMesh(out, 'rest', shipped(filter(solidParts, (t) => !lacquered(t))));
  addMesh(out, 'glass', shipped(made.glass), { mat: glass });
  addMesh(out, 'far', shipped(far));
  console.log(`  ${solidParts.idx.length / 3} near, ${far.idx.length / 3} far`);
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

/** The parts that move apart from one another, by the number the shader knows them by. */
const PARTS = ['body', 'steering', 'lower', 'front', 'rear'];

/** As it goes in the file: small whole numbers, and nothing only the tools needed. */
function shipped(mesh) {
  const { _LAMP, _PART } = mesh.extra;
  const small = ({ array }) => ({ size: 1, array: Uint8Array.from(array, Math.round) });
  return { ...mesh, extra: { _LAMP: small(_LAMP), _PART: small(_PART) } };
}

/** What each material is really like, and what the road has done to it. */
function age({ base, orm, normal, width, height, slots }, mesh) {
  const place = survey(mesh, width, height);
  const heights = new Float32Array(width * height);
  const put = (d, r, g, b, rough, metal) => {
    base.set([toSrgb(r), toSrgb(g), toSrgb(b)], d * 3);
    orm[d * 3 + 1] = Math.round(255 * rough);
    orm[d * 3 + 2] = Math.round(255 * metal);
  };
  for (const [name, { x: left, y: top, size }] of Object.entries(slots)) {
    for (let v = top; v < top + size; v++) {
      for (let u = left; u < left + size; u++) {
        const d = v * width + u;
        if (!place.set[d]) continue;
        const [x, y, z] = place.at.subarray(d * 3, d * 3 + 3);
        const [, ny] = place.facing.subarray(d * 3, d * 3 + 3);
        const ax = Math.abs(x);
        // The original's shading, which is worth keeping whatever else goes.
        const shade = Math.min(1, base[d * 3] / 255 + 0.35);
        const cloud = cloudy(x * 14, y * 14, z * 14);
        if (name === 'Shiny_props' && ax > 0.03 && y < 0.62 && z > -0.02 && z < 0.95) {
          pipe(put, d, x, y, z, cloud);
        } else if (name === 'Shiny_props' && orm[d * 3 + 2] < 200 && base[d * 3] < 130 && base[d * 3 + 2] > base[d * 3]) {
          const g = 0.03 * shade * (0.8 + 0.4 * cloud);
          put(d, g, g, g * 1.03, 0.68, 0);
        } else if (name === 'Wheels') {
          // Rubber is grey, not black, and paler where it meets the road.
          const tread = ax < 0.035 ? 0.012 : 0;
          const g = (0.03 + tread) * (0.75 + 0.5 * cloud);
          put(d, g * 1.03, g, g * 0.96, 0.94, 0);
        } else if (name === 'Black_props') {
          const disc = ax > 0.0145 && ax < 0.024 && [-0.769, 0.768].some((a) => { const r = Math.hypot(z - a, y - 0.302); return r > 0.05 && r < 0.104; });
          if (disc) put(d, 0.36, 0.35, 0.34, 0.36 + 0.12 * noise(x * 40, y * 300, z * 300), 1);
          else if (orm[d * 3 + 2] < 128) { const g = 0.022 * shade * (0.8 + 0.5 * cloud); put(d, g, g, g * 1.04, 0.62, 0.1); }
        } else if (name === 'Main') {
          const seat = y > 0.79 && y < 1 && z > 0.03 && z < 0.63 && ny > 0.1;
          if (seat) {
            const g = 0.024 * shade * (0.8 + 0.5 * cloud);
            put(d, g * 1.04, g, g * 0.95, 0.88, 0);
            // Stitched across, where the rider ends and the pillion begins, and piped down each side.
            const seam = Math.max(...[0.43, 0.5, 0.57].map((s) => bump(z, s, 0.0035)));
            heights[d] = -seam * 0.002 + 0.0012 * lines(x * 30, y * 30, z * 9, 6);
          } else {
            const g = 0.032 * shade * (0.85 + 0.3 * cloud);
            put(d, g, g, g * 1.03, 0.7, 0);
            heights[d] = 0;
          }
        } else if (name === 'Engine1') {
          // Cast metal with oil baked into the corners of it.
          const oil = ramp(cloudy(x * 70, y * 70, z * 70), 0.4, 0.8) * 0.22 + (1 - shade) * 1.6;
          const k = Math.min(1, Math.max(0, oil));
          const m = 0.25 * (0.85 + 0.25 * cloud) * shade;
          put(d, m * (1 - k) + 0.035 * k, m * (1 - k) * 0.98 + 0.026 * k, m * (1 - k) * 0.95 + 0.018 * k, 0.58 + 0.25 * k, 0.9 - 0.6 * k);
        } else if (name === 'Main2' && orm[d * 3] > 128) {
          // Under the lacquer the colour itself is not shiny, or quite even.
          for (let k = 0; k < 3; k++) base[d * 3 + k] = Math.round(base[d * 3 + k] * (0.9 + 0.12 * cloud));
          orm[d * 3 + 1] = Math.round(255 * (0.44 + 0.1 * cloud));
          orm[d * 3 + 2] = Math.round(255 * 0.12);
        }
      }
    }
  }
  engrave(normal, heights, place, width, height);
}

/** The exhaust, which is brushed along its length and coloured by how hot it gets. */
function pipe(put, d, x, y, z, cloud) {
  const HEAT = [[0, 0.26, 0.2, 0.17], [0.1, 0.24, 0.2, 0.27], [0.19, 0.2, 0.21, 0.36], [0.27, 0.33, 0.22, 0.3], [0.35, 0.44, 0.3, 0.15], [0.46, 0.42, 0.38, 0.32], [0.6, 0.4, 0.385, 0.365]];
  const at = Math.min(0.599, Math.max(0, z + (cloud - 0.5) * 0.09));
  const i = HEAT.findIndex(([s]) => s > at);
  const t = (at - HEAT[i - 1][0]) / (HEAT[i][0] - HEAT[i - 1][0]);
  // Along the pipe, which climbs once it is past the footpegs.
  const climb = z > 0.42 ? 0.476 : 0;
  const brushed = noise(x * 420, (y - (z - 0.42) * climb) * 420, z * 7);
  const stain = ramp(cloudy(x * 22 + 5, y * 22, z * 8), 0.5, 0.75);
  const soot = ramp(z, 0.845, 0.872);
  const k = (0.78 + 0.34 * brushed) * (1 - 0.4 * stain) * (1 - 0.85 * soot);
  const [r, g, b] = [1, 2, 3].map((c) => (HEAT[i - 1][c] * (1 - t) + HEAT[i][c] * t) * k);
  put(d, r, g, b, Math.min(0.9, 0.36 + 0.16 * brushed + 0.25 * stain + 0.4 * soot), 1 - 0.7 * soot);
}

/** Where the footpegs go, in finished metres. */
const PEG = { y: 0.305, z: 0.12 };
