// What is drawn over the finished world rather than with it.
//
// The world is smoothed by averaging each picture with the ones before it. Rain is
// in a different place every time, and averaged with where it is not it is gone; so
// are sparks, and the letters over a rider's head. These go on afterwards, as fire
// does in exhaust.ts. By then there is no depth buffer to hide them behind things,
// so they read what is in the way for themselves.

import * as THREE from 'three';

/** What is in the way, if it can be read. One set for all of them. */
export const INFRONT = { nearest: { value: null as THREE.Texture | null }, hides: { value: false } };

const ENTRY = /void\s+main\s*\(\s*(void)?\s*\)\s*\{/;

/** The shader with a look at what is in front of it before anything else. */
export const hidden = (fragmentShader: string): string => fragmentShader.replace(ENTRY, (main) => `
uniform sampler2D nearest;
uniform bool hides;
${main}
if (hides && gl_FragCoord.z > texelFetch(nearest, ivec2(gl_FragCoord.xy), 0).r) discard;
`);

/** Have a material hide behind whatever is nearer. */
export function behindThings<T extends THREE.Material>(material: T): T {
  if (material instanceof THREE.ShaderMaterial) {
    Object.assign(material.uniforms, INFRONT);
    material.fragmentShader = hidden(material.fragmentShader);
  } else {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, INFRONT);
      shader.fragmentShader = hidden(shader.fragmentShader);
    };
  }
  return material;
}

/** Draw `over` on top of a finished picture. */
export function overlay(
  renderer: THREE.WebGLRenderer, over: THREE.Scene, onto: THREE.WebGLRenderTarget,
  camera: THREE.Camera, depths: THREE.Texture | null,
): void {
  INFRONT.nearest.value = depths;
  INFRONT.hides.value = depths !== null;
  const { autoClear } = renderer;
  renderer.autoClear = false;
  renderer.setRenderTarget(onto);
  renderer.render(over, camera);
  renderer.autoClear = autoClear;
}
