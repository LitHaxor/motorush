// Steam out of the street and smoke out of chimneys.
//
// A few soft puffs over each place it comes from, each growing and thinning as
// it rises. The card works all of that out from the time, so nothing is written
// to it after the town is built.

import * as THREE from 'three';
import { makeGlowTexture } from '../textures';
import type { SkyPreset } from '../palette';

const PUFFS = { steam: 7, smoke: 9 };

export function buildSmoke(
  from: readonly { at: THREE.Vector3; kind: 'steam' | 'smoke' }[], preset: SkyPreset, clock: { value: number },
): { mesh: THREE.InstancedMesh | null; setSky(preset: SkyPreset): void; dispose(): void } {
  const count = from.reduce((n, f) => n + PUFFS[f.kind], 0);
  if (!count) return { mesh: null, setSky() {}, dispose() {} };
  const geo = new THREE.PlaneGeometry(1, 1);
  const puff = new Float32Array(count * 4);
  const soft = makeGlowTexture({ size: 64, color: '255,255,255' });
  const material = new THREE.MeshBasicMaterial({ map: soft, transparent: true, depthWrite: false });
  const setSky = (sky: SkyPreset): void => {
    material.color.set(sky.ambient).multiplyScalar(sky.ambientIntensity * 0.9)
      .add(new THREE.Color(sky.sun).multiplyScalar(sky.sunIntensity * 0.12));
  };
  setSky(preset);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.clock = clock;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 puff;\nuniform float clock;\nvarying float vThin;')
      .replace('#include <project_vertex>', `
float age = fract(clock * puff.y + puff.x);
bool chimney = puff.z > 0.5;
vec3 at = instanceMatrix[3].xyz;
float drift = age * age;
at.y += age * (chimney ? 7.5 : 3.2);
at.x += drift * (chimney ? 4.2 : 1.3) + sin(puff.w * 9.0 + age * 5.0) * 0.25 * age;
at.z += drift * (chimney ? 2.6 : 0.8) + cos(puff.w * 7.0 + age * 4.0) * 0.25 * age;
float wide = chimney ? 0.5 + age * 3.4 : 0.6 + age * 2.3;
vThin = smoothstep(0.0, 0.12, age) * (1.0 - age) * (1.0 - age) * (chimney ? 0.3 : 0.42);
vec4 mvPosition = viewMatrix * vec4(at, 1.0);
float turned = puff.w * 6.28 + age;
mvPosition.xy += mat2(cos(turned), sin(turned), -sin(turned), cos(turned)) * position.xy * wide;
gl_Position = projectionMatrix * mvPosition;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vThin;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = diffuse;\ndiffuseColor.a *= vThin;');
  };
  const mesh = new THREE.InstancedMesh(geo, material, count);
  const m = new THREE.Matrix4();
  let i = 0;
  from.forEach(({ at, kind }, n) => {
    for (let k = 0; k < PUFFS[kind]; k++, i++) {
      mesh.setMatrixAt(i, m.makeTranslation(at.x, at.y, at.z));
      puff.set([k / PUFFS[kind], kind === 'smoke' ? 0.11 : 0.24, kind === 'smoke' ? 1 : 0, (n * 0.37 + k * 0.61) % 1], i * 4);
    }
  });
  geo.setAttribute('puff', new THREE.InstancedBufferAttribute(puff, 4));
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return {
    mesh,
    setSky,
    dispose() {
      geo.dispose();
      material.dispose();
      soft.dispose();
      mesh.dispose();
    },
  };
}
