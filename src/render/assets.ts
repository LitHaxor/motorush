// Loads the CC0 PBR ground textures (Poly Haven) that ship in public/textures.
//
// Everything here degrades gracefully: if the files cannot be fetched the game
// falls back to the procedural canvas textures and still runs, just flatter.

import * as THREE from 'three';
import type { Relief } from './ground';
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
  /** False when we fell back to the procedural set. */
  pbr: boolean;
  dispose(): void;
}

const BASE = '/textures';

async function loadTile(name: string, kind: Kind, repeat: THREE.Vector2, anisotropy: number): Promise<THREE.Texture> {
  const tex = await loadPicture(`${BASE}/${name}`, kind, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy,
  });
  tex.repeat.copy(repeat);
  return tex;
}

async function loadSet(
  name: string,
  repeat: THREE.Vector2,
  aniso: number,
): Promise<PbrSet> {
  const [map, normalMap, armMap] = await Promise.all([
    loadTile(`${name}_diff.jpg`, 'colour', repeat, aniso),
    loadTile(`${name}_nor_gl.jpg`, 'directions', repeat, aniso),
    loadTile(`${name}_arm.jpg`, 'data', repeat, aniso),
  ]);
  return { map, normalMap, armMap };
}

/**
 * Read a displacement map back as numbers.
 *
 * It is the mesh that gets displaced, once, while the world is built - not the
 * graphics card, every frame. So the picture only needs to be as fine as the
 * mesh, which is thirty-two pixels.
 */
function readRelief(texture: THREE.Texture): Relief {
  const image = texture.image as HTMLImageElement;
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
  const [set, bumps] = await Promise.all([
    loadSet('rock', new THREE.Vector2(1, 1), aniso),
    // A cliff that is only painted is still a cliff.
    new THREE.TextureLoader().loadAsync(`${BASE}/rock_disp.png`).catch(() => null),
  ]);
  const relief = bumps ? readRelief(bumps) : null;
  bumps?.dispose();
  return { ...set, relief };
}

/** Procedural stand-in so the game never hard-fails on a texture 404. */
function fallback(grass: string, grassAccent: string): GroundTextures {
  const asphalt = makeRoadTexture();
  const grassTex = makeGroundTexture({ base: grass, accent: grassAccent });
  const gravel = makeDirtTexture();
  return {
    asphalt: { map: asphalt, normalMap: null, armMap: null },
    grass: { map: grassTex, normalMap: null, armMap: null },
    gravel: { map: gravel, normalMap: null, armMap: null },
    rock: null,
    dry: null,
    pbr: false,
    dispose() {
      asphalt.dispose();
      grassTex.dispose();
      gravel.dispose();
    },
  };
}

export async function loadGroundTextures(
  renderer: THREE.WebGLRenderer,
  { grass = '#4a5c33', grassAccent = '#3a4a28' } = {},
): Promise<GroundTextures> {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  try {
    const [asphalt, grassSet, gravel, rock, dry] = await Promise.all([
      // Road UVs run 0..1 across the full 18 m width, so repeat to land the
      // asphalt grain at roughly 4 m per tile.
      loadSet('asphalt', new THREE.Vector2(4.5, 4.5), aniso),
      loadSet('grass', new THREE.Vector2(11, 11), aniso),
      loadSet('gravel', new THREE.Vector2(1.5, 6), aniso),
      // Sized by the geometry instead (`rockUv`), and caught on its own: green
      // cliffs are no reason to give up the photographed road with them.
      loadRock(aniso).catch((err) => {
        console.warn('[motorush] rock textures unavailable, leaving slopes green', err);
        return null;
      }),
      loadTile('dry_diff.jpg', 'colour', new THREE.Vector2(1, 1), aniso).catch(() => null),
    ]);
    const all = rock ? [asphalt, grassSet, gravel, rock] : [asphalt, grassSet, gravel];
    return {
      asphalt,
      grass: grassSet,
      gravel,
      rock,
      dry,
      pbr: true,
      dispose() {
        dry?.dispose();
        for (const set of all) {
          set.map.dispose();
          set.normalMap?.dispose();
          set.armMap?.dispose();
        }
      },
    };
  } catch (err) {
    console.warn('[motorush] PBR textures unavailable, using procedural ground', err);
    return fallback(grass, grassAccent);
  }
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
