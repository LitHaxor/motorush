// Loads the CC0 PBR ground textures (Poly Haven) that ship in public/textures.
//
// Everything here degrades gracefully: if the files cannot be fetched the game
// falls back to the procedural canvas textures and still runs, just flatter.

import * as THREE from 'three';
import type { Relief } from './ground';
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

/**
 * One photographic building front, and the grid its windows sit on.
 *
 * The grid is the reason this is not just a texture. A facade tile is a real
 * photograph of a real building, so its windows fall where they fall - and the
 * lit windows we draw at dusk have to land on them rather than between them.
 * Counting the rows and columns in the tile once, here, is what lets the two
 * line up.
 */
export interface FacadeSet extends PbrSet {
  /** Window columns in one tile of the texture. */
  bays: number;
  /** Window rows in one tile. */
  floors: number;
  /** Roughly how wide one tile is in metres, for sizing the repeat. */
  tileWidth: number;
  /** ...and how tall. A storey is about three metres. */
  tileHeight: number;
}

export interface FacadeTextures {
  sets: FacadeSet[];
  /** False when the files could not be fetched and the canvas fallback is on. */
  pbr: boolean;
  dispose(): void;
}

/**
 * The three fronts the city is built from, and what is in each tile.
 *
 * Counted off the textures themselves rather than guessed: get these wrong and
 * the lit windows sit in the brickwork.
 */
const FACADES = [
  { name: 'facade_brick', bays: 6, floors: 6, tileWidth: 21, tileHeight: 19 },
  { name: 'facade_office', bays: 5, floors: 6, tileWidth: 19, tileHeight: 19 },
  { name: 'facade_tower', bays: 14, floors: 8, tileWidth: 42, tileHeight: 25 },
] as const;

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

function configure(tex: THREE.Texture, repeat: THREE.Vector2, srgb: boolean, aniso: number): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.copy(repeat);
  tex.anisotropy = aniso;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function loadOne(loader: THREE.TextureLoader, url: string): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, () => reject(new Error(`failed to load ${url}`)));
  });
}

async function loadSet(
  loader: THREE.TextureLoader,
  name: string,
  repeat: THREE.Vector2,
  aniso: number,
): Promise<PbrSet> {
  const [map, normalMap, armMap] = await Promise.all([
    loadOne(loader, `${BASE}/${name}_diff.jpg`),
    loadOne(loader, `${BASE}/${name}_nor_gl.jpg`),
    loadOne(loader, `${BASE}/${name}_arm.jpg`),
  ]);
  return {
    map: configure(map, repeat, true, aniso),
    normalMap: configure(normalMap, repeat, false, aniso),
    armMap: configure(armMap, repeat, false, aniso),
  };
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

async function loadRock(loader: THREE.TextureLoader, aniso: number): Promise<RockSet> {
  const [set, bumps] = await Promise.all([
    loadSet(loader, 'rock', new THREE.Vector2(1, 1), aniso),
    // A cliff that is only painted is still a cliff.
    loadOne(loader, `${BASE}/rock_disp.png`).catch(() => null),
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
  const loader = new THREE.TextureLoader();
  try {
    const [asphalt, grassSet, gravel, rock, dry] = await Promise.all([
      // Road UVs run 0..1 across the full 18 m width, so repeat to land the
      // asphalt grain at roughly 4 m per tile.
      loadSet(loader, 'asphalt', new THREE.Vector2(4.5, 4.5), aniso),
      loadSet(loader, 'grass', new THREE.Vector2(11, 11), aniso),
      loadSet(loader, 'gravel', new THREE.Vector2(1.5, 6), aniso),
      // Sized by the geometry instead (`rockUv`), and caught on its own: green
      // cliffs are no reason to give up the photographed road with them.
      loadRock(loader, aniso).catch((err) => {
        console.warn('[motorush] rock textures unavailable, leaving slopes green', err);
        return null;
      }),
      loadOne(loader, `${BASE}/dry_diff.jpg`)
        .then((t) => configure(t, new THREE.Vector2(1, 1), true, aniso))
        .catch(() => null),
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

/**
 * Load the building fronts.
 *
 * Kept apart from the ground set because it fails apart from it too: a city
 * with flat-shaded buildings is a worse city, not a broken one, so a 404 here
 * drops back to the drawn facades rather than taking the race with it.
 */
export async function loadFacadeTextures(
  renderer: THREE.WebGLRenderer,
): Promise<FacadeTextures> {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();
  const one = new THREE.Vector2(1, 1);
  try {
    const sets = await Promise.all(
      FACADES.map(async (f): Promise<FacadeSet> => {
        const [map, normalMap, roughnessMap] = await Promise.all([
          loadOne(loader, `${BASE}/${f.name}_diff.jpg`),
          loadOne(loader, `${BASE}/${f.name}_nor_gl.jpg`),
          loadOne(loader, `${BASE}/${f.name}_rough.jpg`),
        ]);
        return {
          // Repeat is set per building, from its own size, so these start at 1.
          map: configure(map, one.clone(), true, aniso),
          normalMap: configure(normalMap, one.clone(), false, aniso),
          // Not an ARM pack: ambientCG ships roughness on its own, and the
          // buildings want nothing from the metalness channel anyway.
          armMap: configure(roughnessMap, one.clone(), false, aniso),
          bays: f.bays,
          floors: f.floors,
          tileWidth: f.tileWidth,
          tileHeight: f.tileHeight,
        };
      }),
    );
    return {
      sets,
      pbr: true,
      dispose() {
        for (const set of sets) {
          set.map.dispose();
          set.normalMap?.dispose();
          set.armMap?.dispose();
        }
      },
    };
  } catch (err) {
    console.warn('[motorush] facade textures unavailable, using drawn buildings', err);
    return { sets: [], pbr: false, dispose() {} };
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
