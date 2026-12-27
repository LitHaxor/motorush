// Loading and lighting the models that tools/models builds.
//
// Every one of them is the same shape of thing: a few named meshes sharing one
// set of pictures, so a whole vehicle is one material. What makes two of them
// different - paint, lamps, a wheel turning - is a uniform or two on a copy of
// that material, and the pictures and the geometry are never copied at all.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/** What a vertex's `_lamp` means. The same numbers as tools/models writes. */
export const LAMP = { none: 0, head: 1, tail: 2, blue: 3, red: 4 } as const;

export interface Body {
  meshes: Map<string, THREE.Mesh>;
  /** The one material everything opaque is drawn with. */
  material: THREE.MeshStandardMaterial;
  scene: THREE.Group;
  dispose(): void;
}

let loader: GLTFLoader | null = null;

/**
 * How long to wait for a model, in milliseconds. The race does not start until
 * every one has arrived or been given up on, and a connection that hangs without
 * failing would otherwise hold it up for good.
 */
const PATIENCE = 40_000;

/** Read one of the files tools/models writes, which are packed. */
export async function loadPacked(url: string): Promise<GLTF> {
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let timer = 0;
  try {
    return await Promise.race([
      loader.loadAsync(url),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error(`gave up waiting for ${url}`)), PATIENCE);
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function loadBody(url: string): Promise<Body> {
  const { scene } = await loadPacked(url);
  const meshes = new Map<string, THREE.Mesh>();
  let material: THREE.MeshStandardMaterial | undefined;
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes.set(mesh.name, mesh);
    const m = mesh.material as THREE.MeshStandardMaterial;
    if (m.map) material = m;
  });
  if (!material) throw new Error(`nothing to draw in ${url}`);
  const pictures = [material.map, material.roughnessMap, material.normalMap];
  for (const t of pictures) if (t) t.anisotropy = 8;
  return {
    meshes,
    material,
    scene,
    dispose() {
      for (const t of pictures) t?.dispose();
      for (const m of meshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    },
  };
}

/** The mesh a model must have, or a reason to fall back to something simpler. */
export function part(body: Body, name: string): THREE.Mesh {
  const mesh = body.meshes.get(name);
  if (!mesh) throw new Error(`the model has no ${name}`);
  return mesh;
}

export interface Finish {
  /** A rider's helmet can be a different colour from their suit. */
  helmet: THREE.Color;
  /** How brightly the headlamps burn. */
  head: { value: number };
  /** Blue and red beacons, 0 to 1 each. */
  beacon: THREE.Vector2;
  /** How far the wheels have turned, radians, for a body that carries its own. */
  roll: { value: number };
}

export type FinishedMaterial = THREE.MeshStandardMaterial & { userData: { finish: Finish } };

/**
 * A copy of a model's material that can be told what colour it is.
 *
 * The material's own colour is its paint, and goes only where the picture says
 * there is some. Its emissive is the tail lamps, so a brake light is worked the
 * way it always was.
 */
export function finish(
  source: THREE.MeshStandardMaterial,
  options: { colour: number; helmet?: number; kind: 'bike' | 'car' | 'rider' },
): FinishedMaterial {
  const material = source.clone() as FinishedMaterial;
  const own: Finish = {
    helmet: new THREE.Color(options.helmet ?? options.colour),
    head: { value: 1 },
    beacon: new THREE.Vector2(),
    roll: { value: 0 },
  };
  material.userData = { finish: own };
  material.color.setHex(options.colour);
  material.defines = { ...material.defines, [`FINISH_${options.kind.toUpperCase()}`]: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHelmet = { value: own.helmet };
    shader.uniforms.uHead = own.head;
    shader.uniforms.uBeacon = { value: own.beacon };
    shader.uniforms.uRoll = own.roll;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${VERTEX_NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_PLACE}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vec3( 1.0 ), opacity );')
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>${FRAGMENT_PAINT}`)
      .replace('#include <emissivemap_fragment>', FRAGMENT_LAMPS);
  };
  // The closure differs from copy to copy; what it does to the shader does not.
  material.customProgramCacheKey = () => 'finish';
  return material;
}

const VERTEX_HEAD = /* glsl */ `
#ifdef FINISH_RIDER
  attribute float _helmet;
#else
  attribute float _lamp;
#endif
#ifdef FINISH_CAR
  attribute vec2 _axle;
  uniform float uRoll;
#endif
varying float vPart;
`;

const VERTEX_NORMAL = /* glsl */ `
#ifdef FINISH_CAR
  // A car's wheels are part of its body, and turn about the axle they remember.
  float wheelTurn = _axle.x > 0.0 ? uRoll / _axle.x : 0.0;
  mat2 wheelSpin = mat2(cos(wheelTurn), -sin(wheelTurn), sin(wheelTurn), cos(wheelTurn));
  objectNormal.yz = wheelSpin * objectNormal.yz;
#endif
`;

const VERTEX_PLACE = /* glsl */ `
#ifdef FINISH_RIDER
  vPart = _helmet;
#else
  vPart = _lamp;
#endif
#ifdef FINISH_CAR
  transformed.yz = wheelSpin * (transformed.yz - _axle) + _axle;
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 uHelmet;
uniform float uHead;
uniform vec2 uBeacon;
varying float vPart;
`;

// The red channel of the roughness picture says how much of a point is paint.
const FRAGMENT_PAINT = /* glsl */ `
#ifdef FINISH_RIDER
  vec3 colourOfPaint = mix(diffuse, uHelmet, step(0.5, vPart));
#else
  vec3 colourOfPaint = diffuse;
#endif
diffuseColor.rgb *= mix(vec3(1.0), colourOfPaint, texelRoughness.r);
`;

const FRAGMENT_LAMPS = /* glsl */ `
#ifndef FINISH_RIDER
  int lamp = int(vPart + 0.5);
  if (lamp == 1) {
    totalEmissiveRadiance = vec3(1.0, 0.93, 0.8) * uHead * (0.25 + diffuseColor.rgb);
  } else if (lamp == 2) {
    // Only the red of a cluster: the amber and the reversing lamp are off.
    float red = clamp((diffuseColor.r - 1.6 * diffuseColor.g) / max(diffuseColor.r, 0.02), 0.0, 1.0);
    totalEmissiveRadiance *= red;
  } else if (lamp == 3) {
    totalEmissiveRadiance = vec3(0.05, 0.2, 1.0) * uBeacon.x * 6.0;
  } else if (lamp == 4) {
    totalEmissiveRadiance = vec3(1.0, 0.04, 0.03) * uBeacon.y * 6.0;
  } else {
    totalEmissiveRadiance = vec3(0.0);
  }
#endif
`;
