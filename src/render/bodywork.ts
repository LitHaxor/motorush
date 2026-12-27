// Loading and lighting the models that tools/models builds.
//
// Every one of them is the same shape of thing: a few named meshes sharing one
// set of pictures. What makes two of them different - paint, lamps, a wheel
// turning - goes along with each instance as it is drawn, so there is one material
// however many of them are about.

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { download, HASTY, openImage, PATIENT } from './download';
import { FORK_TRAVEL, FRONT_AXLE, HEADSTOCK, NOSE_DOWN, REAR_AXLE, STEER_AXIS } from './fit';
import { keepPictures, packPicture } from './packing';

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

/** Read one of the files tools/models writes, which are packed. */
export async function loadPacked(url: string, patience = PATIENT): Promise<GLTF> {
  loader ??= keepPictures(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder));
  return loader.parseAsync(await (await download(url, patience)).arrayBuffer(), '');
}

export async function loadBody(url: string, patience = PATIENT): Promise<Body> {
  const { scene } = await loadPacked(url, patience);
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
  const given = [material.map, material.roughnessMap, material.normalMap];
  for (const t of given) if (t) t.anisotropy = 8;
  const pictures = await Promise.all(given.map((t, i) => t && packPicture(t, (['colour', 'data', 'directions'] as const)[i]!)));
  [material.map, material.roughnessMap, material.normalMap] = pictures as [THREE.Texture, THREE.Texture, THREE.Texture];
  material.metalnessMap = material.roughnessMap;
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
    const t = new THREE.Texture(await openImage(await download('/models/detail.png', HASTY)));
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    detail.value.dispose();
    detail.value = t;
  } catch (err) {
    console.warn('[motorush] no grain for the leather', err);
  }
}

export interface FinishOptions {
  kind: 'bike' | 'car' | 'rider';
  /** For what is seen from a way off: no grain, no lacquer, no clouds in the dirt. */
  far?: boolean;
  /** Painted and lacquered. The lacquer is a second lot of highlights to work out, so
   *  only what is really under one has it. */
  lacquer?: boolean;
  /** Where the wheels are along it, and their radius, for the dirt they throw up. */
  axles?: readonly [number, number, number];
  /** Riders: everybody's bones, a row to each. */
  bones?: THREE.DataTexture;
  /** Riders: what is written across the back, in two rows. */
  words?: THREE.Texture;
}

/**
 * A model's material, for drawing any number of them with.
 *
 * What differs from one to the next comes with each instance (see fleet.ts):
 * `paint` is a colour, which goes only where the picture says there is paint;
 * `glow` is how brightly its lamps burn; `motion` is how far its wheels have
 * turned and its bars. Dirt is laid on by where a point is on the thing rather
 * than by its picture, since most of a car's paint is one square of flat colour.
 */
export function finish(source: THREE.MeshStandardMaterial, options: FinishOptions): THREE.MeshStandardMaterial {
  const material = options.lacquer ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(material, source);
  if (options.lacquer) {
    material.defines = { STANDARD: '', PHYSICAL: '' };
    Object.assign(material, options.kind === 'bike' ? { clearcoat: 0.85, clearcoatRoughness: 0.17 } : { clearcoat: 0.75, clearcoatRoughness: 0.13 });
  }
  return adapt(material, options, true);
}

/** Glass you can just about see into, and that gives back the sky. */
export function glazing(source: THREE.MeshStandardMaterial, options: FinishOptions): THREE.MeshPhysicalMaterial {
  const glass = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(glass, source);
  glass.defines = { STANDARD: '', PHYSICAL: '' };
  glass.color.setRGB(0.008, 0.01, 0.012);
  glass.opacity = 0.8;
  glass.roughness = 0.04;
  // Two faces of glass throw back twice what one does.
  glass.ior = 1.85;
  // Three draws see-through things back and then front, turning the material over
  // each time. A windscreen has no back worth a second draw.
  glass.forceSinglePass = true;
  return adapt(glass, options, false);
}

/** What the sun sees of one, put together the same way so that it is in the same place. */
export function shadowOf(options: FinishOptions): THREE.MeshDepthMaterial {
  return adapt(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), options, false);
}

const v3 = (v: THREE.Vector3): string => `vec3(${v.toArray().map((n) => n.toFixed(5)).join(', ')})`;

function adapt<T extends THREE.Material>(material: T, options: FinishOptions, painted: boolean): T {
  const { kind, far = false, axles, bones, words } = options;
  material.defines = { ...material.defines, [`FINISH_${kind.toUpperCase()}`]: '', ...(far ? { FINISH_FAR: '' } : {}) };
  const wheels = { value: new THREE.Vector3(...(axles ?? [0, 0, 0])) };
  const lit = material instanceof THREE.MeshStandardMaterial;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uWheels: wheels, uDetail: detail, uWet: wetness, uBones: { value: bones ?? null }, uWords: { value: words ?? null },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <beginnormal_vertex>', lit ? '#include <beginnormal_vertex>\nvec3 placed = position;\nvFacing = objectNormal;\narticulate(placed, objectNormal);' : '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${lit ? '' : 'vec3 placed = position;\nvec3 unused = vec3(0.0, 1.0, 0.0);\narticulate(placed, unused);\n'}transformed = placed;${VERTEX_PLACE}`);
    if (!painted) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>${FRAGMENT_PAINT}`)
      .replace('#include <normal_fragment_maps>', FRAGMENT_GRAIN)
      .replace('#include <emissivemap_fragment>', FRAGMENT_LAMPS)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
  material.clearcoat *= lacquered;
#endif`);
  };
  // The closure differs from one to the next; what it does to the shader does not.
  material.customProgramCacheKey = () => `finish ${lit} ${painted}`;
  return material;
}

/** The names across riders' backs: their own on top, the law's underneath. */
export function letters(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 192);
  g.fillStyle = '#fff';
  g.font = 'italic 900 88px Helvetica, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('MOTORUSH', 256, 50, 490);
  g.fillText('POLICE', 256, 146, 400);
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}

/** Metres round where it was hit that a car is bent. */
const DENT_REACH = 0.85;

/**
 * Knock a car in here, this deep, in its own space; or beat it out again. Packed
 * into the three numbers a car has no other use for: how deep, in whole
 * centimetres, goes on top of how high up, which is never ten metres.
 */
export function dentAt(motion: THREE.Vector4, at: THREE.Vector3 | null, depth = 0): void {
  if (at) motion.set(motion.x, at.x, Math.round(depth * 100) * 10 + Math.min(9.9, Math.max(0, at.y)), at.z);
  else motion.set(motion.x, 0, 0, 0);
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 paint;
attribute vec4 glow;
attribute vec4 motion;
varying vec4 vPaint;
varying vec4 vGlow;
varying float vPart;
varying vec3 vPlace;
varying vec3 vFacing;

vec3 turned(vec3 p, vec3 axis, float angle) {
  float c = cos(angle);
  return p * c + cross(axis, p) * sin(angle) + axis * dot(axis, p) * (1.0 - c);
}
void swing(inout vec3 p, inout vec3 n, vec3 about, vec3 axis, float angle) {
  p = about + turned(p - about, axis, angle);
  n = turned(n, axis, angle);
}

#ifdef FINISH_RIDER
  attribute float _helmet;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  uniform highp sampler2D uBones;
  // Three rows of a matrix, side by side; paint.w is which rider this is.
  mat4 boneOf(float index) {
    ivec2 at = ivec2(int(index) * 3, int(paint.w + 0.5));
    return transpose(mat4(texelFetch(uBones, at, 0), texelFetch(uBones, at + ivec2(1, 0), 0), texelFetch(uBones, at + ivec2(2, 0), 0), vec4(0.0, 0.0, 0.0, 1.0)));
  }
  void articulate(inout vec3 p, inout vec3 n) {
    mat4 m = boneOf(skinIndex.x) * skinWeight.x + boneOf(skinIndex.y) * skinWeight.y
      + boneOf(skinIndex.z) * skinWeight.z + boneOf(skinIndex.w) * skinWeight.w;
    p = (m * vec4(p, 1.0)).xyz;
    n = mat3(m) * n;
  }
#else
  attribute float _lamp;
#endif

#ifdef FINISH_BIKE
  // motion: how far the bars are turned, how far the forks are down, and how far
  // round each wheel is.
  attribute float _part;
  void articulate(inout vec3 p, inout vec3 n) {
    const vec3 across = vec3(1.0, 0.0, 0.0);
    int piece = int(_part + 0.5);
    if (piece == 3) swing(p, n, ${v3(FRONT_AXLE)}, across, motion.z);
    if (piece == 4) {
      swing(p, n, ${v3(REAR_AXLE)}, across, motion.w);
      return;
    }
    if (piece >= 2) p += ${v3(STEER_AXIS)} * (motion.y * ${FORK_TRAVEL.toFixed(4)});
    if (piece >= 1) swing(p, n, ${v3(HEADSTOCK)}, ${v3(STEER_AXIS)}, motion.x);
    swing(p, n, ${v3(REAR_AXLE)}, across, -motion.y * ${NOSE_DOWN.toFixed(5)});
  }
#endif

#ifdef FINISH_CAR
  // A car's wheels remember their axles, and motion.x is how far it has gone. The
  // rest is where it has been hit, and how hard: see dentAt.
  attribute vec2 _axle;
  void articulate(inout vec3 p, inout vec3 n) {
    if (_axle.x > 0.0) {
      swing(p, n, vec3(0.0, _axle), vec3(1.0, 0.0, 0.0), -motion.x / _axle.x);
      return;
    }
    float depth = floor(motion.z / 10.0) * 0.01;
    if (depth == 0.0) return;
    vec3 at = vec3(motion.y, motion.z - floor(motion.z / 10.0) * 10.0, motion.w);
    vec3 away = p - at;
    float r = max(length(away), 1e-4);
    float near = 1.0 - r / ${DENT_REACH.toFixed(2)};
    if (near <= 0.0) return;
    // In toward the middle of the car. Crumpled rather than pressed: each point
    // goes by its own amount, and the surface tips by how fast that changes.
    vec3 way = normalize(vec3(-at.x, 0.0, clamp(at.z, -1.1, 1.1) - at.z) + vec3(0.0, 0.0, 1e-4));
    const vec3 fine = vec3(41.0, 67.0, 53.0);
    float wave = dot(p, fine);
    float crease = 0.65 + 0.35 * sin(wave);
    vec3 slope = away * (-4.0 * depth * near * crease / (r * ${DENT_REACH.toFixed(2)}))
      + fine * (0.7 * depth * near * near * cos(wave));
    n = normalize(n - slope * (dot(way, n) / max(0.4, 1.0 + dot(way, slope))));
    p += way * (2.0 * depth * near * near * crease);
    p.y -= depth * near * 0.25;
  }
#endif
`;

const VERTEX_PLACE = /* glsl */ `
vPaint = paint;
vGlow = glow;
vPlace = position;
#ifdef FINISH_RIDER
  vPart = _helmet;
#else
  vPart = _lamp;
#endif
#ifdef FINISH_CAR
  if (_axle.x > 0.0) vPart = -1.0;
#endif
#ifdef FINISH_BIKE
  if (_part > 2.5) vPart = -1.0;
#endif
`;

const FRAGMENT_HEAD = /* glsl */ `
uniform vec3 uWheels;
uniform sampler2D uDetail;
uniform float uWet;
varying vec4 vPaint;
varying vec4 vGlow;
varying float vPart;
varying vec3 vPlace;
varying vec3 vFacing;
#ifdef FINISH_RIDER
  uniform sampler2D uWords;
#endif
`;

// The red channel of the roughness picture says how much of a point is paint.
const FRAGMENT_PAINT = /* glsl */ `
float painted = texelRoughness.r;
float lacquered = 0.0;
#ifdef FINISH_RIDER
  // A rider's glow is not a glow: it is the colour of their helmet, and which side they are on.
  float shell = step(0.5, vPart);
  diffuseColor.rgb *= mix(vec3(1.0), mix(vPaint.rgb, vGlow.rgb, shell), painted);
  // Printed across the yoke, where the picture has been left plain for it.
  vec2 on = vec2((vPlace.x + 0.14) / 0.28, (1.3185 - vPlace.y) / 0.053);
  if (vFacing.z > 0.3 && shell < 0.5 && on.x > 0.0 && on.x < 1.0 && on.y > 0.0 && on.y < 1.0) {
    float ink = texture2D(uWords, vec2(on.x, (on.y + step(0.5, vGlow.w)) * 0.5)).r;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.4, 0.4, 0.38) * (0.6 + 8.0 * diffuseColor.g), ink * 0.9);
  }
#else
  diffuseColor.rgb *= mix(vec3(1.0), vPaint.rgb, painted);
  lacquered = painted;
  #ifdef FINISH_FAR
    float clouds = 0.5;
  #else
    float clouds = texture2D(uDetail, vPlace.zy * 0.62 + vPlace.x * 0.31).b * 0.65
      + texture2D(uDetail, vPlace.zy * 2.3 + vPlace.x * 1.7 + 0.37).b * 0.35;
  #endif
  // Thrown up off the road: thickest along the sills, round the wheels and up the
  // back, and hardly any of it above the waist.
  float low = 1.0 - smoothstep(0.12, 0.85, vPlace.y);
  float nearest = min(length(vec2(vPlace.z - uWheels.x, vPlace.y - uWheels.z)), length(vec2(vPlace.z - uWheels.y, vPlace.y - uWheels.z)));
  float arches = 1.0 - smoothstep(uWheels.z * 1.05, uWheels.z * 2.1, nearest);
  float behind = smoothstep(0.72, 1.0, vPlace.z / max(uWheels.y + uWheels.z * 1.6, 0.1)) * (1.0 - smoothstep(0.5, 1.5, vPlace.y));
  float dirt = clamp((low * 0.7 + arches * 0.6 + behind * 0.5) * smoothstep(0.22, 0.75, clouds) * vPaint.w, 0.0, 0.82);
  // And a film of dust on whatever faces up.
  dirt = max(dirt, (0.03 + 0.12 * smoothstep(0.35, 0.8, clouds)) * smoothstep(0.2, 0.9, vFacing.y) * vPaint.w * painted);
  // Lamps get wiped, and tyres scrub themselves clean on the road.
  if (abs(vPart) > 0.5) dirt *= 0.4;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.118, 0.1, 0.08) * (0.75 + 0.5 * clouds), dirt);
  metalnessFactor *= 1.0 - dirt;
  roughnessFactor = mix(roughnessFactor, 0.95, dirt);
  lacquered *= 1.0 - dirt;
  #ifndef USE_CLEARCOAT
    // Without a coat of its own to shine, paint shines a little itself.
    roughnessFactor = mix(roughnessFactor, 0.3, lacquered * 0.7);
  #endif
#endif
// Rain washes the dust down, darkens what soaks it up and films over what does not.
float soaks = smoothstep(0.45, 0.8, roughnessFactor) * (1.0 - metalnessFactor);
diffuseColor.rgb *= 1.0 - 0.38 * uWet * soaks;
roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.42), uWet * 0.75);
`;

// Hide, rubber and moulded plastic all have a grain, and are what is rough.
const FRAGMENT_GRAIN = /* glsl */ `
#ifdef USE_NORMALMAP_TANGENTSPACE
  vec3 mapN = directionAt(texture2D( normalMap, vNormalMapUv ).xyz);
  #if !defined( FINISH_CAR ) && !defined( FINISH_FAR ) && !defined( USE_CLEARCOAT )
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
    totalEmissiveRadiance = vec3(1.0, 0.93, 0.8) * vGlow.y * (0.04 + diffuseColor.rgb * diffuseColor.rgb);
  } else if (lamp == 2) {
    // Only the red of a cluster: the amber and the reversing lamp are off.
    float red = clamp((diffuseColor.r - 1.6 * diffuseColor.g) / max(diffuseColor.r, 0.02), 0.0, 1.0);
    totalEmissiveRadiance = vec3(1.0, 0.03, 0.012) * vGlow.x * red;
  } else if (lamp == 3) {
    totalEmissiveRadiance = vec3(0.05, 0.2, 1.0) * vGlow.z;
  } else if (lamp == 4) {
    totalEmissiveRadiance = vec3(1.0, 0.04, 0.03) * vGlow.w;
  }
#endif
`;
