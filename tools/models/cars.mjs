// The traffic: seven vehicles and a patrol car by Daniel Zhabotinsky, and a bus
// by Jan Blaha, each boiled down to one body and one pane of glass.
//
// What comes in is a workshop full of parts - doors, engines, seats, badges. What
// goes out knows only what the game asks of it: which bits are paint, which are
// lamps, and which are wheels and where their axles are.
import * as THREE from 'three';
import { bounds, compact, components, filter, io, merge, readParts, simplify, tag, transform, visible, weld } from './lib/mesh.mjs';
import { bake, plate } from './lib/atlas.mjs';
import { addMesh, save, start } from './lib/write.mjs';

/** The boxes the simulation collides with: CAR_TYPES in src/sim/traffic.ts. */
const BOX = {
  sedan: { length: 4.5, width: 1.9, height: 1.45 },
  hatch: { length: 4.0, width: 1.85, height: 1.5 },
  van: { length: 5.4, width: 2.05, height: 2.25 },
  truck: { length: 8.6, width: 2.35, height: 3.1 },
  bus: { length: 7.8, width: 2.35, height: 3.1 },
};
const HEAD = 1;
const TAIL = 2;
const BLUE = 3;
const RED = 4;
const by = 'Daniel Zhabotinsky';

/** Any of it that is a maker's name, or that only matters with the bonnet up. */
const DROP = /BADGE|badge|Engine|Hood_inner|hood_inner|Anthena|Doorcard|doorcard|gearknob|Gearknob|Steering_column/;

const DARK = { UCB_BOTTOM: 512, GEN4DR_INTERIOR: 256, Material_31: 256, Numberplates: 128 };

export const CARS = {
  sedan: {
    file: '7fd6e15785fa4aa9bfd6e31eb7c97ba6', by, box: BOX.sedan, triangles: 7000,
    paint: 'solar_body', wheels: /^wheels_/, rims: 'solar_bottom', drop: /_solar_glass_0$/, glass: /^glass_solar_glass/,
    lamps: (p, front) => (p.mat === 'solar_headlights' ? (front ? HEAD : TAIL) : 0),
    sizes: { solar_bottom: 512, solar_headlights: 512, solar_tier: 256 },
  },
  suv: {
    file: '2866efdfa943484391ef8313768e074d', by, box: { ...BOX.sedan, height: 1.62 }, triangles: 7500,
    paint: 'dust_body', wheels: /^wheels_/, rims: 'dust_bottom', glass: /^glass_dust_glass/,
    lamps: (p, front) => (p.mat === 'dust_headlights' ? (front ? HEAD : TAIL) : 0),
    sizes: { dust_bottom: 512, dust_headlights: 512, WX220_tier_1t: 256 },
  },
  hatch: {
    file: '055ff8a21b8d4d279debca089e2fafcd', by, box: BOX.hatch, triangles: 7000,
    paint: 'MODERNHATCH_body', wheels: /^wheel_/, drop: /^headlights_GLASS/, glass: /GLASS/,
    lamps: (p, front) => (/^headlights_/.test(p.name) ? HEAD : 0), redIsTail: 'MODERNHATCH_body',
    // One picture for the whole car. The paint in it is the pale part that is
    // shiny and not metal, and not the corner the wheels are in.
    painted: (c, rough, metal, u, v) => (c[0] > 0.3 && c[2] > 0.3 && rough < 0.45 && metal < 0.4 && !(u > 0.74 && v < 0.24) ? 1 : 0),
    sizes: { MODERNHATCH_body: 1024, MODERNHATCH_INTERIOR: 256 }, atlas: [2048, 1024],
  },
  hatch_small: {
    file: '122a22d210234596ad23623588d0d166', by, box: BOX.hatch, triangles: 7500,
    paint: 'body', wheels: /^Wheel_/, glass: /GLASS_CLEAN/,
    lamps: (p) => (/^Headlights_glass_krml/.test(p.name) ? HEAD : /Brakelights/.test(p.name) ? TAIL : 0),
    sizes: { ...DARK, RB3_StampedEuro_chrome: 512, krmlgtbdy85_headlights: 256 },
  },
  pickup: {
    file: '6c48c94be8974dc7a5932f697c0ba68f', by, box: { ...BOX.van, height: 2.1 }, triangles: 7500,
    paint: 'body', wheels: /^Wheel_/, glass: /GLASS_CLEAN/,
    lamps: (p) => (/^Headlights_Riverside/.test(p.name) ? HEAD : /^Stioplights/.test(p.name) ? TAIL : 0),
    sizes: { ...DARK, RB4_StampedEuro_black: 512, Riverside88_lights: 256 },
  },
  van: {
    file: '09d718c9cf72401b8534d265a06a803f', by, box: BOX.van, triangles: 7500,
    paint: 'Body', wheels: /^Wheel_/, glass: /GLASS_CLEAN/,
    lamps: (p) => (/^Headlight_glass/.test(p.name) ? HEAD : /^Stoplights/.test(p.name) ? TAIL : 0),
    sizes: { ...DARK, RIMSTOCK_01: 512, SHVAN95_HEADLIGHTS: 256 },
  },
  truck: {
    file: '3be03b6a43aa41898c9ca806b8787052', by, box: BOX.truck, triangles: 7000,
    // The lenses go, so that what they are in front of can be seen.
    paint: 'BODY', wheels: /^wheel_/, drop: /LIGHTS_GLASS/, glass: /^GLASS_/,
    lamps: (p, front) => (/^LIGHT/.test(p.mat) ? (front ? HEAD : TAIL) : 0),
    // A cab in some colour with a white box behind it, and the box made longer.
    recolour: (p, b) => (p.mat === 'BODY' && b.min.z > -2.6 ? 'BOX' : p.mat),
    stretch: [-1.1, 1.1],
    // Scratches that repeat every hand's breadth, on parts nobody gets close to.
    plain: /PLASTIC|METALL/,
    sizes: { BOTTOM: 512, material: 512, PLASTIC: 32, METALL: 32, TIRE: 256, LIGHT: 512 },
  },
  bus: {
    file: '21262813724e401b88333d381c4626f7', by: 'Jan Blaha', box: BOX.bus, triangles: 6500,
    paint: 'bake_outside', wheels: /^Wheels/, opaque: true,
    // Its lamps are odds and ends in a box of odds and ends, so go by where they are.
    lamps: (p, front, b) => {
      const x = Math.abs(b.min.x + b.max.x) / 2;
      const y = (b.min.y + b.max.y) / 2;
      if (p.mat !== 'bake_misc' || x < 0.62 || x > 1.02 || b.max.y - b.min.y > 0.5) return 0;
      if (b.max.z < -3.5 && y > 0.65 && y < 0.95) return HEAD;
      return b.min.z > 3.6 && y > 0.6 && y < 1.3 ? TAIL : 0;
    },
    tidy: shutDoors,
    // The blue bands are what changes from one bus to the next.
    painted: (c) => (c[2] > c[0] * 1.7 && c[2] > 0.03 ? 1 : 0),
    // A full-size coach is too long for the road it has to share, so it loses
    // one window's length out of the middle.
    cut: [-2.03, -0.335],
    sizes: { bake_outside: 1024, bake_misc: 512, bake_wheels: 512, bake_inside: 256, bake_seats: 256 }, atlas: [2048, 1024],
  },
  police: {
    file: '61766c1e6e1e4b2b803c174f33433a74', by, box: BOX.sedan, triangles: 7500,
    paint: null, wheels: /^Wheel_/, glass: /GLASS_CLEAN/,
    lamps: (p, front, b) => (/^Headlights_Glass/.test(p.name) ? HEAD : /^Stoplights/.test(p.name) ? TAIL
      : /^Lightbar_glass/.test(p.name) ? (b.min.x + b.max.x < 0 ? BLUE : RED) : 0),
    sizes: { ...DARK, Bodycolor: 1024, RIMSTOCK_05: 512, Riverside88_lights: 256 }, atlas: [2048, 1024],
  },
};

/** The best straight line for a wheel to turn about: the way it is thinnest. */
function axleOf(mesh) {
  const c = bounds(mesh).getCenter(new THREE.Vector3());
  const a = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < mesh.pos.length; i += 3) {
    const [x, y, z] = [mesh.pos[i] - c.x, mesh.pos[i + 1] - c.y, mesh.pos[i + 2] - c.z];
    [x * x, x * y, x * z, y * y, y * z, z * z].forEach((v, k) => { a[k] += v; });
  }
  // Power iteration on what is left when the spread is taken away.
  const trace = a[0] + a[3] + a[5];
  const m = new THREE.Matrix3().set(trace - a[0], -a[1], -a[2], -a[1], trace - a[3], -a[4], -a[2], -a[4], trace - a[5]);
  const axis = new THREE.Vector3(1, 0.01, 0.01);
  for (let i = 0; i < 200; i++) axis.applyMatrix3(m).normalize();
  if (axis.x < 0) axis.negate();
  return { centre: c, axis };
}

/** Take a slice out of a mesh between two places along the road, and close it up. */
function cutOut(mesh, a, b) {
  const attributes = [[mesh.pos, 3], [mesh.nor, 3], [mesh.uv, 2], ...Object.values(mesh.extra).map((e) => [e.array, e.size])];
  const out = attributes.map(() => []);
  const idx = [];
  const clip = (poly, at, sign) => {
    const r = [];
    poly.forEach((p, i) => {
      const n = poly[(i + 1) % poly.length];
      const [dp, dn] = [(p[0][2] - at) * sign, (n[0][2] - at) * sign];
      if (dp >= 0) r.push(p);
      if (dp >= 0 !== dn >= 0) {
        const t = dp / (dp - dn);
        r.push(p.map((v, k) => v.map((x, j) => x + (n[k][j] - x) * t)));
      }
    });
    return r;
  };
  for (let t = 0; t < mesh.idx.length; t += 3) {
    const tri = [0, 1, 2].map((c) => attributes.map(([arr, size]) => [...arr.subarray(mesh.idx[t + c] * size, (mesh.idx[t + c] + 1) * size)]));
    for (const [at, sign, shift] of [[a, -1, 0], [b, 1, a - b]]) {
      const poly = clip(tri, at, sign);
      if (poly.length < 3) continue;
      const base = out[0].length / 3;
      for (const p of poly) p.forEach((v, k) => out[k].push(...(k === 0 ? [v[0], v[1], v[2] + shift] : v)));
      for (let i = 1; i < poly.length - 1; i++) idx.push(base, base + i, base + i + 1);
    }
  }
  const names = Object.keys(mesh.extra);
  return {
    pos: Float32Array.from(out[0]), nor: Float32Array.from(out[1]), uv: Float32Array.from(out[2]), idx: Uint32Array.from(idx),
    extra: Object.fromEntries(names.map((k, i) => [k, { size: mesh.extra[k].size, array: Float32Array.from(out[3 + i]) }])),
  };
}

async function one(from, to, name, car) {
  const doc = await io.read(`${from}/${car.file}.glb`);
  let parts = readParts(doc).filter((p) => !(car.drop?.test(p.name)) && !/BADGE/.test(p.mat) && !DROP.test(p.name));

  // Every one of them faces along -X. Ours drive down -Z.
  const turn = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  for (const p of parts) transform(p.mesh, turn);
  car.tidy?.(parts);
  if (car.cut) for (const p of parts) if (!car.wheels.test(p.name)) p.mesh = compact(cutOut(p.mesh, ...car.cut));

  // Mirrors stick out of the box a car is hit by, as they do in life.
  const paintOf = (p) => p.mat === (car.paint ?? 'Bodycolor');
  const shell = bounds(...parts.filter(paintOf).map((p) => p.mesh));
  let all = bounds(...parts.filter((p) => !car.wheels.test(p.name)).map((p) => p.mesh));
  const wheelsLow = bounds(...parts.filter((p) => car.wheels.test(p.name)).map((p) => p.mesh)).min.y;
  const [long, tall, wide] = [all.max.z - all.min.z, all.max.y - wheelsLow, shell.max.x - shell.min.x];
  // The size it wants to be is the length's, unless it is to be made longer or
  // shorter in the middle, when it is the height's.
  const size = car.stretch || car.cut ? car.box.height / tall : car.box.length / long;
  const broad = Math.min(1.12, Math.max(0.9, car.box.width / (wide * size)));
  const deep = car.cut ? car.box.length / (long * size) : 1;
  const fit = new THREE.Matrix4().makeScale(size * broad, size, size * deep).multiply(new THREE.Matrix4().makeTranslation(
    -(shell.min.x + shell.max.x) / 2, -wheelsLow, -(all.min.z + all.max.z) / 2,
  ));

  // Wheels: one to each corner, stood up straight, and told where their axle is.
  const corners = new Map();
  for (const p of parts) {
    if (!car.wheels.test(p.name)) continue;
    // Quarters of the car, about the middle of the wheels rather than of the body.
    p.pieces = components(p.mesh);
  }
  const wheelBox = bounds(...parts.filter((p) => p.pieces).map((p) => p.mesh));
  if (car.cut) {
    for (const p of parts) {
      for (const m of p.pieces ?? []) {
        if (bounds(m).min.z > car.cut[1]) for (let i = 2; i < m.pos.length; i += 3) m.pos[i] += car.cut[0] - car.cut[1];
      }
    }
  }
  const mid = wheelBox.getCenter(new THREE.Vector3());
  for (const p of parts) {
    for (const m of p.pieces ?? []) {
      const c = bounds(m).getCenter(new THREE.Vector3());
      const key = `${c.x < mid.x ? 'l' : 'r'}${c.z < mid.z ? 'f' : 'b'}`;
      if (!corners.has(key)) corners.set(key, []);
      corners.get(key).push({ name: p.name, mat: p.mat, mesh: m });
    }
  }
  parts = parts.filter((p) => !p.pieces);
  for (const p of parts) transform(p.mesh, fit);
  let slide = (z) => z;
  if (car.stretch) {
    const b = bounds(...parts.map((p) => p.mesh));
    const more = car.box.length - (b.max.z - b.min.z);
    const [s0, s1] = car.stretch;
    slide = (z) => (z <= s0 ? z : z >= s1 ? z + more : z + more * (z - s0) / (s1 - s0)) - more / 2;
    for (const p of parts) for (let i = 2; i < p.mesh.pos.length; i += 3) p.mesh.pos[i] = slide(p.mesh.pos[i]);
  }
  for (const p of parts) tag(p.mesh, '_AXLE', [0, 0]);
  /** Where the front and back wheels are along the car, and their radius. */
  const axles = [0, 0, 0];
  for (const list of corners.values()) {
    const joined = merge(list.map((p) => ({ ...p.mesh, extra: {} })));
    const { centre, axis } = axleOf(joined);
    const upright = new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(axis, new THREE.Vector3(1, 0, 0)));
    const at = centre.clone().applyMatrix4(fit);
    at.z = slide(at.z);
    const b = bounds(transform({ ...joined, pos: joined.pos.slice(), nor: joined.nor.slice() }, new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z).premultiply(upright)));
    const radius = Math.max(b.max.y, b.max.z) * size;
    axles[at.z < 0 ? 0 : 1] = +at.z.toFixed(3);
    axles[2] = +radius.toFixed(3);
    // Turned wheels stick out through the arches once they are straightened.
    const reach = car.box.width / 2 - b.max.x * size * broad;
    at.x = Math.sign(at.x) * Math.min(Math.abs(at.x), reach);
    const m = new THREE.Matrix4().makeTranslation(at.x, radius, at.z)
      .multiply(new THREE.Matrix4().makeScale(size * broad, size, size)).multiply(upright)
      .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z));
    for (const p of list) {
      transform(p.mesh, m);
      tag(p.mesh, '_AXLE', [radius, at.z]);
      p.wheel = true;
      parts.push(p);
    }
  }

  // Lamps, and whatever changes colour apart from the rest.
  const texel = await sampler(doc, car.redIsTail);
  const split = [];
  for (const p of parts) {
    for (const m of p.wheel ? [p.mesh] : components(p.mesh)) {
      const b = bounds(m);
      const mat = car.recolour?.({ ...p }, b) ?? p.mat;
      let piece = { ...p, mat, mesh: m };
      const kind = p.wheel ? 0 : car.lamps(p, b.max.z < 0, b);
      if (car.redIsTail === p.mat && !kind && !p.wheel) {
        const red = (t) => {
          const [u, v] = [0, 1].map((k) => (m.uv[m.idx[t * 3] * 2 + k] + m.uv[m.idx[t * 3 + 1] * 2 + k] + m.uv[m.idx[t * 3 + 2] * 2 + k]) / 3);
          const z = (m.pos[m.idx[t * 3] * 3 + 2] + m.pos[m.idx[t * 3 + 1] * 3 + 2]) / 2;
          const [r, g] = texel(u, v);
          return z > car.box.length * 0.36 && r > 70 && r > g * 2.2;
        };
        const lamp = filter(m, red);
        if (lamp.idx.length) split.push({ ...p, mat, mesh: tag(lamp, '_LAMP', [TAIL]) });
        piece = { ...piece, mesh: filter(m, (t) => !red(t)) };
        if (!piece.mesh.idx.length) continue;
      }
      tag(piece.mesh, '_LAMP', [kind]);
      split.push(piece);
    }
  }
  parts = split;

  // Wheels painted white in the original are cast metal here.
  if (car.rims) {
    doc.createMaterial('RIM').setBaseColorFactor([0.3, 0.31, 0.32, 1]).setRoughnessFactor(0.42).setMetallicFactor(0.85);
    for (const p of parts) if (p.wheel && p.mat === car.rims) p.mat = 'RIM';
  }
  doc.createMaterial('PANE').setBaseColorFactor([0.008, 0.01, 0.012, 1]).setRoughnessFactor(0.08).setMetallicFactor(0);
  if (car.recolour) doc.createMaterial('BOX').setBaseColorFactor([0.62, 0.63, 0.64, 1]).setRoughnessFactor(0.45).setMetallicFactor(0);
  const glassy = (p) => !car.opaque && car.glass.test(p.name);
  const solids = parts.filter((p) => !glassy(p));
  const panes = parts.filter(glassy).map((p) => ({ ...p, mat: 'PANE' }));
  for (const p of [...solids, ...panes]) tag(p.mesh, '_PAINTED', [paintOf(p) ? 1 : 0]);
  const [width, height] = car.atlas ?? [1024, 1024];
  const number = car.sizes.Numberplates ? await plate(car.sizes.Numberplates, car.sizes.Numberplates, PLATES[name] ?? 'MR 1138').raw().toBuffer() : null;
  // Plates share a sheet of dozens; ours has the one, so theirs is spread over it.
  for (const p of solids) {
    if (p.mat !== 'Numberplates') continue;
    const lo = [Infinity, Infinity];
    const hi = [-Infinity, -Infinity];
    for (let i = 0; i < p.mesh.uv.length; i++) { lo[i % 2] = Math.min(lo[i % 2], p.mesh.uv[i]); hi[i % 2] = Math.max(hi[i % 2], p.mesh.uv[i]); }
    for (let i = 0; i < p.mesh.uv.length; i++) p.mesh.uv[i] = (p.mesh.uv[i] - lo[i % 2]) / (hi[i % 2] - lo[i % 2]);
  }

  const pictures = await bake(doc, [...solids, ...panes], {
    width, height, sizes: car.sizes,
    paint: (mat, c, rough, metal, u, v) => (mat !== car.paint ? 0 : car.painted ? car.painted(c, rough, metal, u, v) : 1),
    async edit(mat, tile) {
      if (mat === 'Numberplates') {
        const n = tile.size;
        const from = car.sizes.Numberplates;
        for (let y = 0; y < n; y++) {
          for (let x = 0; x < n; x++) {
            // Their sheet is upside down, and so must ours be.
            const s = (Math.floor((n - 1 - y) / n * from) * from + Math.floor(x / n * from)) * 3;
            for (let k = 0; k < 3; k++) tile.base[(y * n + x) * 3 + k] = number[s + k];
          }
        }
      }
      if (name === 'bus' && mat === 'bake_outside') await repaintBus(tile);
      // Any shinier and the sun is a searchlight in every wing.
      if (mat === car.paint && !car.painted) { tile.rough = 0.32; tile.metal = 0; }
      if (mat === car.paint && car.painted && tile.mr) for (let i = 1; i < tile.mr.length; i += 3) tile.mr[i] = Math.max(tile.mr[i], 82);
      if (name === 'bus') tile.rough = Math.max(tile.rough, 0.4);
      // Glossy black trim reads as wet; nothing under a car is polished.
      if (/BOTTOM|bottom|VOID|void|INTERIOR|PLASTIC/.test(mat)) tile.rough = Math.max(tile.rough, 0.72);
      if (/TIRE|tier/.test(mat)) tile.rough = 0.9;
      // A lens is seen lit from behind, not as a mirror for the sun.
      if (/ight|LIGHT/.test(mat)) { tile.rough = Math.max(tile.rough, 0.35); tile.metal = 0; }
      if (car.plain?.test(mat)) { tile.mr = null; tile.normal = null; }
    },
  });

  const opaque = merge(solids.map((p) => p.mesh));
  const pane = panes.length ? merge(panes.map((p) => p.mesh)) : null;
  // What cannot be seen from the road goes, looking in through the windows too.
  const together = pane ? merge([opaque, pane]) : opaque;
  const count = opaque.idx.length / 3;
  const seen = visible(together, { glass: (t) => t >= count, below: -0.12, views: 110 });
  const kept = weld(filter(opaque, (t) => seen[t]));
  kept.extra._LAMP.weight = 1;
  kept.extra._AXLE.weight = 0;
  kept.extra._PAINTED.weight = 1;
  const body = simplify(kept, car.triangles, 0.006).mesh;

  const out = start({ ...pictures, copyright: `By ${car.by}, CC-BY 4.0, https://sketchfab.com/3d-models/${car.file}` });
  // Lacquer costs more to light than anything else on a car, so what has it is kept
  // apart. Further off the whole thing is one light mesh, windows and all, and the
  // same one does for the shadow at any distance.
  const lacquered = (t) => body.extra._PAINTED.array[body.idx[t * 3]] > 0.5;
  addMesh(out, 'paint', shipped(filter(body, lacquered)));
  addMesh(out, 'rest', shipped(filter(body, (t) => !lacquered(t))));
  const whole = weld(pane ? merge([body, pane]) : body);
  whole.extra._LAMP.weight = 1;
  whole.extra._AXLE.weight = 0.2;
  const far = simplify(whole, 1600, 0.05, { uvs: 0.25 }).mesh;
  addMesh(out, 'far', shipped(far));
  if (pane) {
    const glass = out.doc.createMaterial('glass').setBaseColorFactor([0.012, 0.016, 0.018, 0.62]).setRoughnessFactor(0.04)
      .setMetallicFactor(0).setAlphaMode('BLEND').setDoubleSided(true);
    addMesh(out, 'glass', shipped(simplify(weld(pane), 600, 0.004).mesh), { mat: glass });
  }
  // Where to hang a glow. One either side of the middle.
  const places = (kind) => [-1, 1].map((side) => {
    const m = filter(body, (t) => body.extra._LAMP.array[body.idx[t * 3]] === kind && body.pos[body.idx[t * 3] * 3] * side > 0);
    if (!m.idx.length) return null;
    const c = bounds(m).getCenter(new THREE.Vector3());
    if (kind === HEAD) c.z = bounds(m).min.z; else c.z = bounds(m).max.z;
    return c.toArray().map((x) => +x.toFixed(3));
  }).filter(Boolean);
  all = bounds(body);
  const s = all.getSize(new THREE.Vector3());
  const bytes = await save(out, `${to}/traffic/${name}.glb`, { head: places(HEAD), tail: places(TAIL), axles, length: car.box.length });
  console.log(`  ${name.padEnd(12)} ${opaque.idx.length / 3} -> ${count && kept.idx.length / 3} seen -> ${body.idx.length / 3} near, ${far.idx.length / 3} far, ${s.toArray().map((x) => x.toFixed(2)).join(' x ')} m (body x${broad.toFixed(2)}), ${bytes}, lamps ${JSON.stringify(places(HEAD))} ${JSON.stringify(places(TAIL))}`);
}

/** As it goes in the file: a lamp is a small whole number, and the tools' own marks stay here. */
function shipped(mesh) {
  const { _LAMP, _AXLE } = mesh.extra;
  return { ...mesh, extra: { _LAMP: { size: 1, array: Uint8Array.from(_LAMP.array, Math.round) }, _AXLE } };
}

const PLATES = { hatch_small: 'JK 804', pickup: 'RT 2210', van: 'HV 675', police: 'PD 1138', bus: 'CB 4410' };

/** Read a material's picture at a UV, for finding lamps that are only painted on. */
async function sampler(doc, mat) {
  if (!mat) return null;
  const { default: sharp } = await import('sharp');
  const m = doc.getRoot().listMaterials().find((q) => q.getName() === mat);
  const n = 512;
  const data = await sharp(m.getBaseColorTexture().getImage()).removeAlpha().resize(n, n).raw().toBuffer();
  const wrap = (v) => Math.min(n - 1, Math.floor((v - Math.floor(v)) * n));
  return (u, v) => data.subarray((wrap(v) * n + wrap(u)) * 3);
}

/** The bus was modelled with its front doors slid open. Slide them to. */
function shutDoors(parts) {
  for (const p of parts) {
    if (!/bake_outside|bake_misc|Glass/.test(p.mat)) continue;
    p.mesh = merge(components(p.mesh).map((m) => {
      const b = bounds(m);
      const c = b.getCenter(new THREE.Vector3());
      if (b.max.x > 1.268 && b.max.y > 2.5 && b.max.z - b.min.z < 0.5) {
        const slide = c.z < -4.6 && c.z > -5.1 ? 0.28 : c.z > -4.1 && c.z < -3.6 ? -0.365 : 0;
        if (slide) transform(m, new THREE.Matrix4().makeTranslation(-0.03, 0, slide));
      }
      return m;
    }));
  }
}

/** The bus has a badge on its nose and a real country's plates. Paint them out. */
async function repaintBus(tile) {
  const n = tile.size;
  const at = (x, y) => (Math.round(y / 1600 * n) * n + Math.round(x / 1600 * n)) * 3;
  for (let y = 622; y < 676; y += 0.7) {
    for (let x = 366; x < 432; x += 0.7) tile.base.copy(tile.base, at(x, y), at(x + 72, y), at(x + 72, y) + 3);
  }
  for (const [x0, y0, x1, y1] of [[324, 477, 481, 509], [1296, 472, 1366, 520]]) {
    const [w, h] = [Math.ceil((x1 - x0) / 1600 * n), Math.ceil((y1 - y0) / 1600 * n)];
    const number = await plate(w, h, PLATES.bus).raw().toBuffer();
    const corner = at(x0, y0);
    // Upside down, as the whole sheet is.
    for (let y = 0; y < h; y++) tile.base.set(number.subarray((h - 1 - y) * w * 3, (h - y) * w * 3), corner + y * n * 3);
  }
}

export async function build(from, to) {
  for (const [name, car] of Object.entries(CARS)) await one(from, to, name, car);
}
