// What kerbs, islands, barriers and bridges are made of.

import * as THREE from 'three';
import { applyPbr, type PbrSet } from './assets';
import { makePavementTexture } from './textures';

/** Metres one photograph covers, on a side. */
export const CONCRETE_TILE = 2.7;
export const SETTS_TILE = 2;

export interface MasonryTextures {
  concrete: PbrSet | null;
  setts: PbrSet | null;
}

/** Load the photographs. Without them the same things are built in plain grey. */
export async function loadMasonry(renderer: THREE.WebGLRenderer): Promise<MasonryTextures> {
  const loader = new THREE.TextureLoader();
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const load = async (name: string): Promise<PbrSet | null> => {
    try {
      const [map, normalMap, armMap] = await Promise.all(['diff', 'nor_gl', 'arm'].map(async (kind) => {
        const tex = await loader.loadAsync(`/textures/${name}_${kind}.jpg`);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = anisotropy;
        tex.colorSpace = kind === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        return tex;
      }));
      return { map: map!, normalMap: normalMap!, armMap: armMap! };
    } catch (err) {
      console.warn(`[motorush] ${name} textures unavailable, using plain grey`, err);
      return null;
    }
  };
  const [concrete, setts] = await Promise.all([load('concrete'), load('setts')]);
  return { concrete, setts };
}

export interface Masonry {
  /** Pale cast concrete: kerbs, barriers, parapets. */
  concrete: THREE.MeshStandardMaterial;
  /** The same, weathered darker: piers and undersides. */
  pier: THREE.MeshStandardMaterial;
  setts: THREE.MeshStandardMaterial;
  paving: THREE.MeshStandardMaterial;
  paint: THREE.MeshStandardMaterial;
  yellow: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  dispose(): void;
}

/** Made fresh for each race. The photographs are kept, and belong to the caller. */
export function makeMasonry({ concrete, setts }: MasonryTextures): Masonry {
  const cast = (colour: number, plain: number): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ color: concrete ? colour : plain, roughness: 0.94 });
    return concrete ? applyPbr(m, concrete, { normalScale: 0.9 }) : m;
  };
  const stones = new THREE.MeshStandardMaterial({ color: setts ? 0xffffff : 0x7d7871, roughness: 0.92 });
  if (setts) applyPbr(stones, setts, { normalScale: 1.1 });
  const slabs = makePavementTexture({ kerb: false });
  const line = (color: number) => new THREE.MeshStandardMaterial({
    color, roughness: 0.72, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5,
  });
  const all = {
    concrete: cast(0xffffff, 0xaaa79e),
    pier: cast(0xa9a69c, 0x77746c),
    setts: stones,
    paving: new THREE.MeshStandardMaterial({ map: slabs, roughness: 0.92 }),
    paint: line(0xd9d9d1),
    yellow: line(0xcfa62c),
    steel: new THREE.MeshStandardMaterial({ color: 0x9da3a8, roughness: 0.48, metalness: 0.75 }),
  };
  // The photograph is of a wall in shade; the sun on a kerb is a good deal lighter.
  if (concrete) all.concrete.color.setRGB(2.1, 2.1, 2.15);
  return {
    ...all,
    dispose() {
      for (const m of Object.values(all)) m.dispose();
      slabs.dispose();
    },
  };
}
