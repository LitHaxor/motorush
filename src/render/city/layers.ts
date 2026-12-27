// Many pictures of one size, stacked into a single texture.
//
// A street has forty materials in it. Kept apart they would be forty materials
// to the graphics card too, and nothing made of two of them could be one mesh.
// Stacked, which picture a wall wears is a number on its corners.

import * as THREE from 'three';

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
  srgb: boolean;
  /** What a layer is if its picture does not arrive, 0..255 a channel. */
  blank: readonly [number, number, number, number];
  repeat?: boolean;
}

/** A stack that is one flat colour all through, for when there is no picture. */
export function blankLayers(count: number, { srgb, blank }: LayerOptions): THREE.DataArrayTexture {
  const px = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) px.set(blank, i * 4);
  const tex = new THREE.DataArrayTexture(px, 1, 1, count);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

async function cut(sheet: Sheet, { width, height }: LayerOptions): Promise<ImageBitmap[]> {
  const got = await fetch(sheet.url);
  if (!got.ok) throw new Error(`failed to load ${sheet.url}`);
  const plain: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
  const whole = await createImageBitmap(await got.blob(), plain);
  const { cols = 1, rows = 1 } = sheet;
  if (cols * rows === 1 && whole.width === width && whole.height === height) return [whole];
  const w = whole.width / cols;
  const h = whole.height / rows;
  const out = await Promise.all(Array.from({ length: sheet.count ?? cols * rows }, (_, i) => createImageBitmap(
    whole, (i % cols) * w, Math.floor(i / cols) * h, w, h,
    { ...plain, resizeWidth: width, resizeHeight: height, resizeQuality: 'high' },
  )));
  whole.close();
  return out;
}

/**
 * Load a stack straight onto the card.
 *
 * Three would have every picture read back out into one great array first, which
 * is a tenth of a second of nothing else happening. This hands each decoded
 * picture over as it is.
 */
export async function loadLayers(
  renderer: THREE.WebGLRenderer, sheets: readonly Sheet[], options: LayerOptions,
): Promise<THREE.DataArrayTexture> {
  const { width, height, srgb, repeat = true } = options;
  const pictures = (await Promise.all(sheets.map((s) => cut(s, options)))).flat();
  const tex = new THREE.DataArrayTexture(null, width, height, pictures.length);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.format = THREE.RGBAFormat;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  // Room made for it, nothing put in it: that comes below.
  tex.source.dataReady = false;
  tex.needsUpdate = true;
  renderer.initTexture(tex);

  const gl = renderer.getContext() as WebGL2RenderingContext;
  const held = (renderer.properties.get(tex) as { __webglTexture?: WebGLTexture }).__webglTexture;
  if (!held) throw new Error('no texture to fill');
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, held);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  pictures.forEach((picture, layer) => {
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    picture.close();
  });
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  return tex;
}
