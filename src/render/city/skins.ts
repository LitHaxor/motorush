// What towns are made of. The photographs come from tools/town/skins.mjs, and
// town.json says which layer each one is.

import type { Paint } from './shape';
import town from './town.json';

export type SkinName =
  | 'brick' | 'oldbrick' | 'palebrick' | 'ashlar' | 'plaster' | 'concrete' | 'sheet' | 'planks'
  | 'siding' | 'rubble' | 'slate' | 'clay' | 'thatch' | 'slabs' | 'setts' | 'tarmac' | 'gravel'
  | 'metal' | 'shutter' | 'granite';

export const SKIN = Object.fromEntries(town.skins.map((s, i) => [s.name, i])) as Record<SkinName, number>;
/** How many metres each picture covers. */
export const SKIN_TILES: readonly number[] = town.skins.map((s) => s.tile);
/** The colour of each picture on the whole, so that a wall can be given another. */
export const SKIN_MEANS: readonly (readonly number[])[] = town.skins.map((s) => s.mean);
/** Pictures from here up belong to one prop each, and are laid out to fit it. */
export const FIRST_PROP = 64;

export type Rgb = readonly [number, number, number];

/** A colour as it is written in a paint chart, in the linear light it is lit in. */
export function rgb(hex: number): Rgb {
  const channel = (shift: number): number => {
    const v = ((hex >> shift) & 255) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [channel(16), channel(8), channel(0)];
}

export const shade = ([r, g, b]: Rgb, by: number): Rgb => [r * by, g * by, b * by];

export function paint(
  skin: SkinName, colour?: number | Rgb, { rough = 1, metal = 0, glow = 0 } = {},
): Paint {
  const layer = SKIN[skin];
  const tint = colour === undefined ? (SKIN_MEANS[layer] as unknown as Rgb)
    : typeof colour === 'number' ? rgb(colour) : colour;
  return { skin: layer, tint, rough, metal, glow };
}

/** Smooth painted metal, plastic, cloth: things whose colour is the point. */
export const plain = (colour: number | Rgb, rough = 1, metal = 0, glow = 0): Paint =>
  paint('metal', colour, { rough, metal, glow });
