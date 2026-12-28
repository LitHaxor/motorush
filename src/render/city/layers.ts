// Many pictures of one size, stacked into a single texture.
//
// A street has forty materials in it. Kept apart they would be forty materials
// to the graphics card too, and nothing made of two of them could be one mesh.
// Stacked, which picture a wall wears is a number on its corners.

import * as THREE from 'three';
import { download, HASTY } from '../download';
import { caughtUp, keepFull, packStack, sizes, type Kind, type Settings } from '../packing';

/** One picture file, and the squares cut out of it. Each square is a layer. */
export interface Sheet {
  url: string;
  cols?: number;
  rows?: number;
  /** Fewer than the sheet has room for, if the last row is not full. */
  count?: number;
}

export interface LayerOptions {
  width: number;
  height: number;
  /** What the pictures are of, or what each part of them is: see packing.ts. */
  kinds: readonly Kind[];
  /** What a layer is if its picture does not arrive, 0..255 a channel. */
  blank: readonly [number, number, number, number];
  repeat?: boolean;
  /** Told which files never came, or are not pictures, for a caller that would sooner do without than have it flat. */
  missing?(sheet: number): void;
}

const colourSpaceOf = (kinds: readonly Kind[]): THREE.ColorSpace =>
  (kinds.includes('colour') ? THREE.SRGBColorSpace : THREE.NoColorSpace);

/** A stack that is one flat colour all through, for when there is no picture. */
export function blankLayers(count: number, { kinds, blank }: LayerOptions): THREE.Texture[] {
  const px = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) px.set(blank, i * 4);
  const tex = new THREE.DataArrayTexture(px, 1, 1, count);
  tex.colorSpace = colourSpaceOf(kinds);
  tex.needsUpdate = true;
  return kinds.map(() => tex);
}

const PLAIN: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };

/** The layers a file holds, cut out of it. A file that never came is so many flat ones. */
async function cut(file: Blob | null, sheet: Sheet, { width, height, blank }: LayerOptions): Promise<ImageBitmap[]> {
  const { cols = 1, rows = 1, count = cols * rows } = sheet;
  const size: ImageBitmapOptions = { ...PLAIN, resizeWidth: width, resizeHeight: height };
  if (!file) {
    const flat = new ImageData(new Uint8ClampedArray(blank), 1, 1);
    return Promise.all(Array.from({ length: count }, () => createImageBitmap(flat, size)));
  }
  const whole = await createImageBitmap(file, PLAIN);
  if (cols * rows === 1 && whole.width === width && whole.height === height) return [whole];
  const w = whole.width / cols;
  const h = whole.height / rows;
  const out = await Promise.all(Array.from({ length: count }, (_, i) => createImageBitmap(
    whole, (i % cols) * w, Math.floor(i / cols) * h, w, h, { ...size, resizeQuality: 'high' },
  )));
  whole.close();
  return out;
}

/**
 * Fill a stack, and make the smaller copies of it, and let the pictures go. One at
 * a time, and only as fast as the card can take them: given all twenty at once it
 * makes the page wait, for the best part of a second.
 */
async function fill(renderer: THREE.WebGLRenderer, stack: WebGLTexture, pictures: readonly ImageBitmap[]): Promise<void> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  for (const [layer, picture] of pictures.entries()) {
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, stack);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, picture.width, picture.height, 1, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    picture.close();
    await caughtUp(gl);
  }
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, stack);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
}

/**
 * Load a stack straight onto the card, packed if it can be. One texture for each
 * of the kinds, or the same one for all of them if it could not.
 *
 * Three would have every picture read back out into one great array first, which
 * is a tenth of a second of nothing else happening. This hands each decoded
 * picture over as it is.
 */
export async function loadLayers(
  renderer: THREE.WebGLRenderer, sheets: readonly Sheet[], options: LayerOptions,
): Promise<THREE.Texture[]> {
  const { width, height, kinds, repeat = true, missing } = options;
  const without = (i: number, err: unknown): null => {
    console.warn('[motorush] picture unavailable, using flat colour', sheets[i]!.url, err);
    missing?.(i);
    return null;
  };
  const files = await Promise.all(sheets.map((s, i) => download(s.url, HASTY).catch((err) => without(i, err))));
  const open = async (): Promise<ImageBitmap[]> => {
    const all = await Promise.all(sheets.map((s, i) => cut(files[i]!, s, options).catch((err) => {
      if (!files[i]) throw err;
      // It came, but it is not a picture. That is no reason to lose the rest of the stack.
      files[i] = without(i, err);
      return cut(null, s, options);
    })));
    if (files.every((f) => !f)) throw new Error('no pictures at all');
    return all.flat();
  };
  const wrap = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  const settings: Settings = {
    wrapS: wrap, wrapT: wrap, anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()), name: sheets[0]!.url,
  };
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const packed = await packStack(kinds, settings, async () => {
    const pictures = await open();
    const stack = gl.createTexture()!;
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, stack);
    const format = kinds.includes('colour') ? gl.SRGB8_ALPHA8 : gl.RGBA8;
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, sizes(width, height).length, format, width, height, pictures.length);
    await fill(renderer, stack, pictures);
    return { width, height, layers: pictures.length, open: () => stack };
  });
  if (packed) return packed;

  const pictures = await open();
  const tex = new THREE.DataArrayTexture(null, width, height, pictures.length);
  Object.assign(tex, settings);
  tex.colorSpace = colourSpaceOf(kinds);
  tex.format = THREE.RGBAFormat;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  // Room made for it, nothing put in it: that comes below.
  tex.source.dataReady = false;
  tex.needsUpdate = true;
  renderer.initTexture(tex);

  const pour = async (from: readonly ImageBitmap[]): Promise<void> => {
    const { __webglTexture: held } = renderer.properties.get(tex) as { __webglTexture?: WebGLTexture };
    if (!held) throw new Error('no texture to fill');
    await fill(renderer, held, from);
  };
  keepFull(renderer, tex, async () => pour(await open()));
  await pour(pictures);
  return kinds.map(() => tex);
}
