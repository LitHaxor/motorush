// The banners over the start and the finish: a truss on two towers with a sheet
// of printed cloth hung from it, moving in the wind.

import * as THREE from 'three';
import type { Track } from '../sim/track';

/** What goes across the road at each end of the race. */
export type RaceEnd = 'START' | 'FINISH';

const HIGH = 7.6;
const DEEP = 2;

function print(word: RaceEnd): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 192;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.fillStyle = '#c93f16';
  ctx.fillRect(0, 0, 2048, 192);
  const check = 32;
  for (let y = 0; y < 6; y++) {
    for (let x = 0; x < 9; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#f6efe2' : '#14110e';
      ctx.fillRect(x * check, y * check, check, check);
      ctx.fillRect(2048 - (x + 1) * check, y * check, check, check);
    }
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff6e6';
  ctx.font = '900 150px Impact, "Arial Black", sans-serif';
  ctx.fillText(word, 1024, 102);
  ctx.font = '700 62px "Avenir Next", "Trebuchet MS", Verdana, sans-serif';
  for (const x of [540, 1508]) ctx.fillText('MOTORUSH', x, 100, 400);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** `clock` is seconds, for the wind. */
export function buildRaceBanner(track: Track, s: number, word: RaceEnd, clock: { value: number }): THREE.Group {
  const group = new THREE.Group();
  group.name = `banner-${word.toLowerCase()}`;
  const p = track.toWorld(s, 0);
  // Out past where anybody can ride, whichever side of a split that is.
  const [left, right] = [-1, 1].map((side) => side * (track.limitAt(s, side) + 0.45)) as [number, number];
  const ground = [left, right].map((lateral) => track.toWorld(s, lateral).y - p.y);
  group.position.set(p.x, p.y, p.z);
  group.rotation.y = p.heading;

  const steel = new THREE.MeshStandardMaterial({ color: 0x3b4046, roughness: 0.5, metalness: 0.6 });
  const bars: THREE.Matrix4[] = [];
  const [from, to, up] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0)];
  const bar = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number): void => {
    from.set(ax, ay, az);
    to.set(bx, by, bz);
    const long = from.distanceTo(to);
    bars.push(new THREE.Matrix4().compose(
      from.clone().add(to).multiplyScalar(0.5),
      new THREE.Quaternion().setFromUnitVectors(up, to.clone().sub(from).normalize()),
      new THREE.Vector3(thick, long, thick),
    ));
  };
  // Three legs to a tower and a bar from each to the next, all the way up.
  const legs = [[-0.28, -0.24], [0.28, -0.24], [0, 0.3]] as const;
  [left, right].forEach((x, i) => {
    const foot = ground[i]! - 0.3;
    for (const [dx, dz] of legs) bar(x + dx, foot, dz, x + dx, HIGH + 0.7, dz, 0.075);
    for (let y = 0.4, k = 0; y < HIGH; y += 0.75, k++) {
      legs.forEach(([ax, az], n) => {
        const [bx, bz] = legs[(n + 1) % 3]!;
        bar(x + (k % 2 ? bx : ax), y, k % 2 ? bz : az, x + (k % 2 ? ax : bx), y + 0.75, k % 2 ? az : bz, 0.035);
      });
    }
  });
  for (const [y, z] of [[HIGH, -0.24], [HIGH, 0.24], [HIGH + 0.55, 0]] as const) bar(left, y, z, right, y, z, 0.075);
  const bays = Math.round((right - left) / 0.9);
  for (let i = 0; i < bays; i++) {
    const [a, b] = [left + ((right - left) * i) / bays, left + ((right - left) * (i + 1)) / bays];
    for (const z of [-0.24, 0.24]) {
      bar(a, HIGH, z, (a + b) / 2, HIGH + 0.55, 0, 0.032);
      bar((a + b) / 2, HIGH + 0.55, 0, b, HIGH, z, 0.032);
    }
  }
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const truss = new THREE.InstancedMesh(unit, steel, bars.length);
  bars.forEach((m, i) => truss.setMatrixAt(i, m));
  truss.castShadow = true;
  group.add(truss);

  const wide = right - left - 0.9;
  const tex = print(word);
  const cloth = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.18 });
  cloth.onBeforeCompile = (shader) => {
    shader.uniforms.clock = clock;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float clock;')
      .replace('#include <beginnormal_vertex>', `
// Held along the top and at the corners. Everything else is the wind's.
float slack = (1.0 - uv.y) * (1.0 - pow(abs(uv.x * 2.0 - 1.0), 6.0));
float slow = clock * 1.9 + position.x * 0.7 + position.y * 0.9;
float quick = clock * 4.3 - position.x * 1.7;
vec3 objectNormal = normalize(vec3(-slack * (0.13 * cos(slow) - 0.12 * cos(quick)), 0.0, 1.0));`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed.z += slack * (0.19 * sin(slow) + 0.07 * sin(quick));`);
  };
  cloth.customProgramCacheKey = () => 'race-banner';
  const sheetGeo = new THREE.PlaneGeometry(wide, DEEP, 48, 6);
  const sheet = new THREE.Mesh(sheetGeo, cloth);
  sheet.position.set((left + right) / 2, HIGH - DEEP / 2 - 0.1, 0);
  sheet.castShadow = true;
  group.add(sheet);
  return group;
}
