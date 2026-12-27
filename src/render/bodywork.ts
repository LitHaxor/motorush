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

// ------------------------------------------------------------ what it is made of

/**
 * Grain in red and green, clouds of dirt in blue: see tools/models/detail.mjs.
 * Flat and clean until it has loaded, and for good if it does not.
 */
const detail = { value: flat() as THREE.Texture };
/** How wet everything is that can be ridden or driven, 0 to 1. The view sets it. */
export const wetness = { value: 0 };

function flat(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([128, 128, 90, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

export async function loadDetail(): Promise<void> {
  try {
    const t = await new THREE.TextureLoader().loadAsync('/models/detail.png');
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    detail.value.dispose();
    detail.value = t;
  } catch (err) {
    console.warn('[motorush] no grain for the leather', err);
  }
}

export interface Finish {
  /** A rider's helmet can be a different colour from their suit. */
  helmet: THREE.Color;
  /** How brightly the headlamps burn. */
  head: { value: number };
  /** Blue and red beacons, 0 to 1 each. */
  beacon: THREE.Vector2;
  /** How far the wheels have turned, in metres of road, for a body that carries its own. */
  roll: { value: number };
}

export type FinishedMaterial = THREE.MeshPhysicalMaterial & { userData: { finish: Finish } };

export interface FinishOptions {
  colour: THREE.Color;
  helmet?: THREE.Color;
  kind: 'bike' | 'car' | 'rider';
  /** How much of the road it is wearing, 0 to about 1.5. */
  dirt?: number;
  /** Where the wheels are along it, and their radius, for the dirt they throw up. */
  axles?: readonly [number, number, number];
}

/** How each kind of thing is lacquered, and how rough that lacquer has got. */
const LACQUER = { bike: [0.85, 0.17], car: [0.75, 0.13], rider: [0.4, 0.34] } as const;

/**
 * A copy of a model's material that can be told what colour it is.
 *
 * The material's own colour is its paint, and goes only where the picture says
 * there is some; so does the lacquer. Its emissive is the tail lamps, so a brake
 * light is worked the way it always was. Dirt is laid on by where a point is on
 * the thing rather than by its picture, since most of a car's paint is one square
 * of flat colour.
 */
export function finish(source: THREE.MeshStandardMaterial, options: FinishOptions): FinishedMaterial {
  const material = new THREE.MeshPhysicalMaterial() as FinishedMaterial;
  THREE.MeshStandardMaterial.prototype.copy.call(material, source);
  const own: Finish = {
    helmet: options.helmet ?? options.colour.clone(),
    head: { value: 1 },
    beacon: new THREE.Vector2(),
    roll: { value: 0 },
  };
  material.userData = { finish: own };
  material.color.copy(options.colour);
  [material.clearcoat, material.clearcoatRoughness] = LACQUER[options.kind];
  material.defines = { STANDARD: '', PHYSICAL: '', [`FINISH_${options.kind.toUpperCase()}`]: '' };
  const [front, back, radius] = options.axles ?? [0, 0, 0];
  const dirt = { value: new THREE.Vector4(front, back, radius, options.dirt ?? 1) };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uHelmet: { value: own.helmet }, uHead: own.head, uBeacon: { value: own.beacon }, uRoll: own.roll,
      uDirt: dirt, uDetail: detail, uWet: wetness,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>${VERTEX_NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX_PLACE}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vec3( 1.0 ), opacity );')
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>${FRAGMENT_PAINT}`)
      .replace('#include <normal_fragment_maps>', FRAGMENT_GRAIN)
      .replace('#include <emissivemap_fragment>', FRAGMENT_LAMPS)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
  material.clearcoat *= lacquered;
#endif`);
  };
  // The closure differs from copy to copy; what it does to the shader does not.
  material.customProgramCacheKey = () => 'finish';
  return material;
}

/** Glass you can just about see into, and that gives back the sky. */
export function glazing(source: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const glass = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(glass, source);
  glass.defines = { STANDARD: '', PHYSICAL: '' };
  glass.color.setRGB(0.008, 0.01, 0.012);
  glass.opacity = 0.8;
  glass.roughness = 0.04;
  // Two faces of glass throw back twice what one does.
  glass.ior = 1.85;
  return glass;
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
varying vec3 vPlace;
varying vec3 vFacing;
`;

const VERTEX_NORMAL = /* glsl */ `
vFacing = objectNormal;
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
vPlace = position;
#ifdef FINISH_CAR
  if (_axle.x > 0.0) vPart = -1.0;
  transformed.yz = wheelSpin * (transformed.yz - _axle) + _axle;
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 uHelmet;
uniform float uHead;
uniform vec2 uBeacon;
uniform vec4 uDirt;
uniform sampler2D uDetail;
uniform float uWet;
varying float vPart;
varying vec3 vPlace;
varying vec3 vFacing;
`;

// The red channel of the roughness picture says how much of a point is paint.
const FRAGMENT_PAINT = /* glsl */ `
float painted = texelRoughness.r;
#ifdef FINISH_RIDER
  float shell = step(0.5, vPart);
  diffuseColor.rgb *= mix(vec3(1.0), mix(diffuse, uHelmet, shell), painted);
  float lacquered = shell;
  float dirt = 0.0;
#else
  diffuseColor.rgb *= mix(vec3(1.0), diffuse, painted);
  float lacquered = painted;
  float clouds = texture2D(uDetail, vPlace.zy * 0.62 + vPlace.x * 0.31).b * 0.65
    + texture2D(uDetail, vPlace.zy * 2.3 + vPlace.x * 1.7 + 0.37).b * 0.35;
  // Thrown up off the road: thickest along the sills, round the wheels and up the
  // back, and hardly any of it above the waist.
  float low = 1.0 - smoothstep(0.12, 0.85, vPlace.y);
  float nearest = min(length(vec2(vPlace.z - uDirt.x, vPlace.y - uDirt.z)), length(vec2(vPlace.z - uDirt.y, vPlace.y - uDirt.z)));
  float arches = 1.0 - smoothstep(uDirt.z * 1.05, uDirt.z * 2.1, nearest);
  float behind = smoothstep(0.72, 1.0, vPlace.z / max(uDirt.y + uDirt.z * 1.6, 0.1)) * (1.0 - smoothstep(0.5, 1.5, vPlace.y));
  float dirt = clamp((low * 0.7 + arches * 0.6 + behind * 0.5) * smoothstep(0.22, 0.75, clouds) * uDirt.w, 0.0, 0.82);
  // And a film of dust on whatever faces up.
  dirt = max(dirt, (0.03 + 0.12 * smoothstep(0.35, 0.8, clouds)) * smoothstep(0.2, 0.9, vFacing.y) * uDirt.w * painted);
  // Lamps get wiped, and tyres scrub themselves clean on the road.
  if (abs(vPart) > 0.5) dirt *= 0.4;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.118, 0.1, 0.08) * (0.75 + 0.5 * clouds), dirt);
  metalnessFactor *= 1.0 - dirt;
  roughnessFactor = mix(roughnessFactor, 0.95, dirt);
  lacquered *= 1.0 - dirt;
#endif
// Rain washes the dust down, darkens what soaks it up and films over what does not.
float soaks = smoothstep(0.45, 0.8, roughnessFactor) * (1.0 - metalnessFactor);
diffuseColor.rgb *= 1.0 - 0.38 * uWet * soaks;
roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.42), uWet * 0.75);
`;

// Hide, rubber and moulded plastic all have a grain, and are what is rough.
const FRAGMENT_GRAIN = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
  #ifndef FINISH_CAR
    // Laid on from whichever side it faces, so the pebbles are one size all over.
    vec3 side = abs(vFacing);
    vec2 lie = side.y > max(side.x, side.z) ? vPlace.zx : side.z > side.x ? vPlace.xy : vPlace.zy;
    vec2 grain = texture2D(uDetail, lie * 13.0).xy * 2.0 - 1.0;
    mapN.xy += grain * 0.6 * smoothstep(0.55, 0.74, texelRoughness.g) * (1.0 - 0.6 * uWet);
  #endif
  mapN.xy *= normalScale;
  normal = normalize( tbn * mapN );
#endif
`;

const FRAGMENT_LAMPS = /* glsl */ `
#ifndef FINISH_RIDER
  int lamp = int(vPart + 0.5);
  if (lamp == 1) {
    totalEmissiveRadiance = vec3(1.0, 0.93, 0.8) * uHead * (0.04 + diffuseColor.rgb * diffuseColor.rgb);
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
