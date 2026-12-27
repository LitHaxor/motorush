// Loads the CC0 PBR ground textures (Poly Haven) that ship in public/textures.
//
// Everything here degrades gracefully: if the files cannot be fetched the game
// falls back to the procedural canvas textures and still runs, just flatter.

import * as THREE from 'three';
import type { Relief } from './ground';
import { download, HASTY, openImage, PATIENT } from './download';
import { loadPicture, type Kind } from './packing';
import { makeRoadTexture, makeGroundTexture, makeDirtTexture } from './textures';

export interface PbrSet {
  map: THREE.Texture;
  normalMap: THREE.Texture | null;
  /** AO/Roughness/Metalness packed into R/G/B. */
  armMap: THREE.Texture | null;
}

export interface RockSet extends PbrSet {
  /** The bumps in the photograph, for shaping the cliff it is laid on. */
  relief: Relief | null;
}

export interface GroundTextures {
  asphalt: PbrSet;
  grass: PbrSet;
  gravel: PbrSet;
  /** For slopes too steep for grass. Null if it did not load: they stay green. */
  rock: RockSet | null;
  /** Withered turf, for the dry patches. */
  dry: THREE.Texture | null;
  dispose(): void;
}

const BASE = '/textures';

async function loadTile(
  name: string, kind: Kind, repeat: THREE.Vector2, anisotropy: number, patience = HASTY,
): Promise<THREE.Texture> {
  const tex = await loadPicture(`${BASE}/${name}`, kind, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy,
  }, patience);
  tex.repeat.copy(repeat);
  return tex;
}

/**
 * A surface: its colour, its bumps and its shine.
 *
 * With `standIn`, the colour alone will do, and a drawn one will do for that.
 * Without, it is all or nothing.
 */
export async function loadSet(
  name: string, repeat: THREE.Vector2, aniso: number, standIn?: () => THREE.Texture,
): Promise<PbrSet> {
  const loads = await Promise.allSettled([
    // The ground is most of what there is to see, and drawn by hand it looks it.
    loadTile(`${name}_diff.jpg`, 'colour', repeat, aniso, standIn ? PATIENT : HASTY),
    loadTile(`${name}_nor_gl.jpg`, 'directions', repeat, aniso),
    loadTile(`${name}_arm.jpg`, 'data', repeat, aniso),
  ]);
  const [map, normalMap, armMap] = loads.map((l) => (l.status === 'fulfilled' ? l.value : null));
  const lost = loads.find((l) => l.status === 'rejected');
  if (lost) {
    if (map && standIn) {
      console.warn(`[motorush] ${name} will look flat`, lost.reason);
    } else {
      for (const t of [map, normalMap, armMap]) t?.dispose();
      if (!standIn) throw lost.reason;
      console.warn(`[motorush] no photograph of ${name}, using a drawn one`, lost.reason);
      return { map: standIn(), normalMap: null, armMap: null };
    }
  }
  return { map: map!, normalMap: normalMap!, armMap: armMap! };
}

/**
 * Read a displacement map back as numbers.
 *
 * It is the mesh that gets displaced, once, while the world is built - not the
 * graphics card, every frame. So the picture only needs to be as fine as the
 * mesh, which is thirty-two pixels.
 */
function readRelief(image: HTMLImageElement): Relief {
  const size = image.width;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.drawImage(image, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const depth = Float32Array.from({ length: size * size }, (_, i) => data[i * 4]);
  // Displacement maps use whatever part of the range they like. Measure it.
  const low = Math.min(...depth);
  const span = Math.max(...depth) - low || 1;
  return { size, depth: depth.map((d) => (d - low) / span - 0.5) };
}

async function loadRock(aniso: number): Promise<RockSet> {
  const [set, relief] = await Promise.all([
    loadSet('rock', new THREE.Vector2(1, 1), aniso),
    // A cliff that is only painted is still a cliff.
    download(`${BASE}/rock_disp.png`, HASTY).then(openImage).then(readRelief).catch(() => null),
  ]);
  return { ...set, relief };
}

export async function loadGroundTextures(
  renderer: THREE.WebGLRenderer,
  { grass = '#4a5c33', grassAccent = '#3a4a28' } = {},
): Promise<GroundTextures> {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const [asphalt, grassSet, gravel, rock, dry] = await Promise.all([
    // Road UVs run 0..1 across the full 18 m width, so repeat to land the
    // asphalt grain at roughly 4 m per tile.
    loadSet('asphalt', new THREE.Vector2(4.5, 4.5), aniso, makeRoadTexture),
    loadSet('grass', new THREE.Vector2(11, 11), aniso, () => makeGroundTexture({ base: grass, accent: grassAccent })),
    loadSet('gravel', new THREE.Vector2(1.5, 6), aniso, makeDirtTexture),
    // Sized by the geometry instead (`rockUv`).
    loadRock(aniso).catch((err) => {
      console.warn('[motorush] rock textures unavailable, leaving slopes green', err);
      return null;
    }),
    loadTile('dry_diff.jpg', 'colour', new THREE.Vector2(1, 1), aniso).catch(() => null),
  ]);
  return {
    asphalt,
    grass: grassSet,
    gravel,
    rock,
    dry,
    dispose() {
      dry?.dispose();
      for (const set of [asphalt, grassSet, gravel, rock]) {
        set?.map.dispose();
        set?.normalMap?.dispose();
        set?.armMap?.dispose();
      }
    },
  };
}

/** Apply a PBR set to a standard material, wiring the packed ARM channels. */
export function applyPbr(
  material: THREE.MeshStandardMaterial,
  set: PbrSet,
  { normalScale = 1, roughness = 1, metalness = 0 } = {},
): THREE.MeshStandardMaterial {
  material.map = set.map;
  if (set.normalMap) {
    material.normalMap = set.normalMap;
    material.normalScale = new THREE.Vector2(normalScale, normalScale);
  }
  if (set.armMap) {
    // Green channel is roughness, blue is metalness - three reads the right
    // one from each slot, so the same texture can serve both.
    material.roughnessMap = set.armMap;
    material.metalnessMap = set.armMap;
  }
  material.roughness = roughness;
  material.metalness = metalness;
  material.needsUpdate = true;
  return material;
}
