// Loads every model there is a file for: the CC0 roadside props (Kenney's nature
// kit), turned into instanced parts, and the bike, rider and traffic that
// tools/models builds.
//
// Like the textures, this degrades gracefully - if a model fails to load the
// caller falls back to primitives and the game still runs.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadBody, loadDetail, type Body } from './bodywork';
import { bikeHerd } from './bikemodel';
import { CAR_MODELS, carHerd } from './carmodel';
import { type BikeHerd, Fleet, type Herd, RiderHerd } from './fleet';
import { loadCrowd, type CrowdKit } from './crowd';

/**
 * The roadside roster. Conifers dominate deliberately - they suit the setting
 * and give the long sightlines their vertical rhythm - with broadleaf types
 * mixed in so the verge is not a monoculture.
 */
export const TREE_MODELS = [
  // Conifers
  'tree_pineTallA', 'tree_pineTallB', 'tree_pineTallC', 'tree_pineTallD',
  'tree_pineTallA_detailed', 'tree_pineTallB_detailed',
  'tree_pineTallC_detailed', 'tree_pineTallD_detailed',
  'tree_pineRoundA', 'tree_pineRoundB', 'tree_pineRoundC',
  'tree_pineRoundD', 'tree_pineRoundE', 'tree_pineRoundF',
  'tree_pineDefaultA', 'tree_pineDefaultB',
  'tree_pineGroundA', 'tree_pineGroundB',
  'tree_pineSmallA', 'tree_pineSmallB', 'tree_pineSmallC', 'tree_pineSmallD',
  // Broadleaf
  'tree_default', 'tree_default_dark',
  'tree_detailed', 'tree_detailed_dark',
  'tree_oak', 'tree_oak_dark',
  'tree_tall', 'tree_thin', 'tree_fat', 'tree_simple', 'tree_small', 'tree_cone',
] as const;

/** Index into TREE_MODELS at which the broadleaf types start. */
export const FIRST_BROADLEAF = 22;

export const ROCK_MODELS = ['rock_largeA', 'rock_smallB', 'rock_tallC'] as const;

/** One drawable piece of a model, with its transform baked relative to the root. */
export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrix: THREE.Matrix4;
}

export interface LoadedModel {
  name: string;
  parts: ModelPart[];
  /** Bounding box of the whole model, in its own units. */
  box: THREE.Box3;
  size: THREE.Vector3;
  scene: THREE.Group;
}

export interface ModelLibrary {
  trees: LoadedModel[];
  rocks: LoadedModel[];
  /** The real bikes and riders, or null for the built ones. */
  bike: BikeHerd | null;
  rider: RiderHerd | null;
  /** Everybody on the pavement, or null for the plain figures. */
  crowd: CrowdKit | null;
  /** Whichever of the vehicles loaded, by the names in CAR_MODELS. */
  cars: Map<string, Herd>;
  /** All of those, for drawing. */
  fleet: Fleet;
  ok: boolean;
  dispose(): void;
}

/** Flatten a glTF scene into parts with world matrices baked in. */
function flatten(root: THREE.Object3D, name: string): LoadedModel {
  const parts: ModelPart[] = [];
  root.updateWorldMatrix(true, true);
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    // A mesh with several materials also has geometry groups; keep them paired.
    if (mats.length === 1) {
      parts.push({
        geometry: mesh.geometry,
        material: mats[0],
        matrix: mesh.matrixWorld.clone(),
      });
    } else {
      mesh.geometry.groups.forEach((g) => {
        const sub = mesh.geometry.clone();
        sub.clearGroups();
        sub.addGroup(g.start, g.count, 0);
        parts.push({
          geometry: sub,
          material: mats[g.materialIndex ?? 0],
          matrix: mesh.matrixWorld.clone(),
        });
      });
    }
  });

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  return { name, parts, box, size, scene: root as THREE.Group };
}

function load(loader: GLTFLoader, url: string, name: string): Promise<LoadedModel> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        const model = flatten(gltf.scene, name);
        for (const p of model.parts) {
          const mat = p.material as THREE.MeshStandardMaterial;
          // Kenney kits ship unlit-ish materials; nudge them toward the game's
          // lighting so they sit in the scene properly.
          if (mat.isMeshStandardMaterial) {
            mat.roughness = Math.min(1, (mat.roughness ?? 1) * 0.9 + 0.25);
            mat.metalness = Math.min(mat.metalness ?? 0, 0.15);
            if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
          }
        }
        resolve(model);
      },
      undefined,
      () => reject(new Error(`failed to load ${url}`)),
    );
  });
}

/** A model the game can do without, and says so in the console if it has to. */
async function optional(url: string): Promise<Body | null> {
  try {
    return await loadBody(url);
  } catch (err) {
    console.warn(`[motorush] ${url} unavailable, building a plain one instead`, err);
    return null;
  }
}

async function loadRoadside(): Promise<{ trees: LoadedModel[]; rocks: LoadedModel[] } | null> {
  const loader = new GLTFLoader();
  try {
    const [trees, rocks] = await Promise.all([
      Promise.all(TREE_MODELS.map((n) => load(loader, `/models/nature/${n}.glb`, n))),
      Promise.all(ROCK_MODELS.map((n) => load(loader, `/models/nature/${n}.glb`, n))),
    ]);
    return { trees, rocks };
  } catch (err) {
    console.warn('[motorush] glTF props unavailable, falling back to primitives', err);
    return null;
  }
}

/** Everything loads side by side, and anything missing costs only itself. */
export async function loadModels(): Promise<ModelLibrary> {
  const names = [...new Set(Object.values(CAR_MODELS).flat())];
  const [roadside, bike, rider, crowd, vehicles] = await Promise.all([
    loadRoadside(),
    optional('/models/bike/bike.glb'),
    optional('/models/people/rider.glb'),
    loadCrowd(),
    Promise.all(names.map((n) => optional(`/models/traffic/${n}.glb`))),
    loadDetail(),
  ]);
  const cars = new Map(names.flatMap((n, i): [string, Herd][] => (vehicles[i] ? [[n, carHerd(vehicles[i])]] : [])));
  const bikes = bike && bikeHerd(bike);
  const riders = rider && new RiderHerd(rider);
  const fleet = new Fleet([bikes, riders, ...cars.values()].filter((h) => h !== null));
  const { trees, rocks } = roadside ?? { trees: [], rocks: [] };
  return {
    trees,
    rocks,
    bike: bikes,
    rider: riders,
    crowd,
    cars,
    fleet,
    ok: roadside !== null,
    dispose() {
      for (const m of [...trees, ...rocks]) {
        for (const p of m.parts) {
          p.geometry.dispose();
          p.material.dispose();
        }
      }
      fleet.dispose();
      for (const b of [bike, rider, ...vehicles]) b?.dispose();
      crowd?.dispose();
    },
  };
}

/**
 * Build one InstancedMesh per part of a model. All instances share the same
 * transform list, so a 6-part tree costs 6 draw calls no matter how many of
 * them are scattered along the track.
 */
export function instanceModel(
  model: LoadedModel,
  transforms: THREE.Matrix4[],
  { castShadow = true, receiveShadow = false } = {},
): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = [];
  const combined = new THREE.Matrix4();
  for (const part of model.parts) {
    const inst = new THREE.InstancedMesh(part.geometry, part.material, transforms.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = receiveShadow;
    transforms.forEach((m, i) => {
      // Instance transform first, then the part's own offset within the model.
      combined.multiplyMatrices(m, part.matrix);
      inst.setMatrixAt(i, combined);
    });
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    out.push(inst);
  }
  return out;
}
