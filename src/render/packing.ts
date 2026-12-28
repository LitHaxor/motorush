// Loads pictures, and holds them on the graphics card at a quarter of the size.
//
// A picture is small as a file and large once it is open: a megabyte of leaves
// is thirty-eight on the card. Cards can draw from a packed form instead, which
// loses about as much as a careful JPEG does. There are files that arrive packed,
// but ours would be three times the download, so they are packed here: the card
// itself does it, in a few milliseconds each, while the loading screen is up.
//
// Every picture is checked after it is packed. If the card cannot do it, or does it
// badly, that picture is held in full, as it always was. Nothing here can stop a
// race: the worst it can do is save nothing.
//
// `loadPicture` is what a loader should call. A normal map comes back with only
// two of its three numbers, so a shader that reads one by hand reads it through
// `directionAt`; three's own shaders are seen to by `installPacking`.

import * as THREE from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { download, openImage, PATIENT } from './download';
import { COMPARE, EVERYWHERE, PACK, SPOT_LEVELS, SPOTS, SPOTS_BELOW } from './packshaders';

/**
 * What a picture is of, which decides what may be lost from it.
 *
 * - `colour`: something looked at.
 * - `data`: up to four numbers to a pixel, such as roughness and metal.
 * - `directions`: a normal map. Read it with `directionAt`.
 * - `pair`: the red and green of a picture, as they are.
 * - `cutout`: only the blue, which is where the plants keep their outlines and
 *   the towns how rough a wall is. It comes back as red.
 */
export type Kind = 'colour' | 'data' | 'directions' | 'pair' | 'cutout';

type Weights = [number, number, number, number];
interface Form {
  format: THREE.CompressedPixelFormat;
  /** Bytes in a block of sixteen pixels. */
  block: 8 | 16;
  defines: string[];
  /** How much a mistake in red, green, blue and alpha matters. */
  weigh?: Weights;
}

const FORMS: Record<Kind, Form> = {
  colour: { format: THREE.RGBA_BPTC_Format, block: 16, defines: ['COLOURS', 'LOOKED_AT'], weigh: [0.9, 1.3, 0.8, 1] },
  data: { format: THREE.RGBA_BPTC_Format, block: 16, defines: ['COLOURS'], weigh: [1, 1, 1, 1] },
  directions: { format: THREE.RED_GREEN_RGTC2_Format, block: 16, defines: ['DIRECTIONS'] },
  pair: { format: THREE.RED_GREEN_RGTC2_Format, block: 16, defines: ['PAIR'] },
  cutout: { format: THREE.RED_RGTC1_Format, block: 8, defines: ['CUT_OUT'] },
};
/** The most a copy may be off by, root mean square, out of 255. */
export const GOOD_ENOUGH = 5.5;
/** Further off than this and it is not a poor copy, it is some other picture. */
export const NONSENSE = 28;
/** Smaller than this across and it is not worth the trouble. */
const SMALLEST = 128;
/** How many are worked on at once. Each one open is tens of megabytes. */
const HANDS = 8;
/** How long the card may take over a picture, in milliseconds. */
const PATIENCE = 6000;
/** And over working out the shaders, which it has the whole of the download to do. */
const STUDY = 12_000;
const ONE_CHANNEL = 'COMPRESSED_RED_RGTC1_EXT';

/**
 * How a texture is to be drawn. Said when it is loaded rather than set on it
 * afterwards, which would have three make it over again.
 */
export type Settings = Partial<Pick<
  THREE.Texture, 'wrapS' | 'wrapT' | 'minFilter' | 'magFilter' | 'anisotropy' | 'flipY' | 'name'
>>;

// ------------------------------------------------------------------ the sums

/** Every size of a picture down to one pixel. */
export function sizes(width: number, height: number): { width: number; height: number }[] {
  const out = [{ width, height }];
  while (width > 1 || height > 1) {
    width = Math.max(1, width >> 1);
    height = Math.max(1, height >> 1);
    out.push({ width, height });
  }
  return out;
}

/** Blocks come whole. */
export const fits = (width: number, height: number): boolean =>
  width % 4 === 0 && height % 4 === 0 && Math.min(width, height) >= SMALLEST;

const blocks = (pixels: number): number => Math.ceil(pixels / 4);

/**
 * How far off a copy is, root mean square, from the differences the card wrote
 * down, in the worst of its layers if it has layers. Something looked at is off by
 * as much as its colour is, taken as a whole; something worked with, by as much as
 * the worst of the numbers in it.
 */
export function howFarOff(differences: Uint8Array, { weigh, layers = 1, levels = 1 }: {
  weigh?: Weights | undefined; layers?: number | undefined; levels?: number;
} = {}): number {
  // One pile for each layer, and one for the small sizes of all of them.
  const sums = Array.from({ length: layers + 1 }, () => ({ seen: 0, off: [0, 0, 0, 0] }));
  for (let spot = 0; spot * 4 < differences.length; spot++) {
    // Dealt out the way COMPARE deals them.
    const below = levels > SPOT_LEVELS && spot % SPOTS_BELOW === SPOTS_BELOW - 1;
    const pile = sums[below ? layers : Math.floor(spot / SPOTS_BELOW) % layers]!;
    pile.seen++;
    for (let c = 0; c < 4; c++) pile.off[c]! += differences[spot * 4 + c]! ** 2;
  }
  const marks = sums.map(({ seen, off }) => {
    const [r, g, b, a] = off.map((o) => o / (seen || 1)) as Weights;
    const colour = weigh ? (r * weigh[0] + g * weigh[1] + b * weigh[2]) / (weigh[0] + weigh[1] + weigh[2]) : Math.max(r, g, b);
    return Math.sqrt(Math.max(colour, a));
  });
  // The small ones are only asked to be the right picture.
  const small = marks.pop()!;
  return Math.max(small > NONSENSE ? small : 0, ...marks);
}

const DIRECTION_AT = `
// A normal map may have been packed down to two numbers. The third follows from
// them, these being directions.
vec3 directionAt(vec3 texel) {
  vec3 n = texel * 2.0 - 1.0;
  if (texel.z == 0.0) n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
  return n;
}
// And the blue of one, if it was packed by itself, is the red of another picture.
float blueOf(vec4 texel) { return texel.g + texel.b > 0.0 ? texel.b : texel.r; }
`;

/** Three's code for reading a normal map, made to read a packed one too. */
export const reading = (chunk: string): string => chunk.replaceAll(
  'texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0', 'directionAt( texture2D( normalMap, vNormalMapUv ).xyz )',
);

/** A page nobody is looking at has its timers held back, and still has to load. */
const nap = (ms: number): Promise<void> => new Promise((done) => {
  if (!document.hidden) {
    window.setTimeout(done, ms);
    return;
  }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => done();
  port2.postMessage(0);
});

/** A card that has once failed to say it was done is not waited for again. */
let answers = true;

/**
 * Wait until the card has done all it has been told to, while the page gets on
 * with other things. False if it never does.
 */
export async function caughtUp(gl: WebGL2RenderingContext): Promise<boolean> {
  if (!answers) return false;
  const work = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!work) return false;
  const until = performance.now() + PATIENCE;
  let state: number = gl.TIMEOUT_EXPIRED;
  while (state === gl.TIMEOUT_EXPIRED && performance.now() < until) {
    await nap(2);
    state = gl.clientWaitSync(work, 0, 0);
  }
  gl.deleteSync(work);
  const done = state === gl.ALREADY_SIGNALED || state === gl.CONDITION_SATISFIED;
  // One that has been lost will be back.
  if (!done && !gl.isContextLost()) answers = false;
  return done;
}

/** Pictures being put back on a card that was lost. */
const returning: Promise<void>[] = [];

/**
 * Have a texture filled again whenever three makes it afresh: when the card has been
 * lost and found, or a setting on it is changed. For those that three makes room for
 * and we fill, which it would otherwise leave empty.
 */
export function keepFull(renderer: THREE.WebGLRenderer, texture: THREE.Texture, again: () => Promise<unknown>): void {
  const held = (): unknown => (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
  let full = held();
  texture.onUpdate = () => {
    const now = held();
    if (now === full) return;
    full = now;
    returning.push(again().then(
      () => {}, (err) => console.warn(`[motorush] could not put ${texture.name || 'a picture'} back`, err),
    ));
  };
}

// ----------------------------------------------------------------- the press

/** A picture ready to go on the card. */
export interface Source {
  width: number;
  height: number;
  /** For a stack of pictures in one texture, how many. */
  layers?: number;
  /** Put it there in full, every size of it. It is thrown away once it has been packed. */
  open(gl: WebGL2RenderingContext): WebGLTexture;
  /** Let it go without. */
  drop?(): void;
}

class Press {
  private readonly gl: WebGL2RenderingContext;
  private readonly bptc;
  private readonly rgtc;
  private programs = new Map<string, WebGLProgram>();
  private readonly good = new WeakSet<WebGLProgram>();
  private free = HANDS;
  private readonly waiting: (() => void)[] = [];
  /** Shut for good if the card turns out not to be trusted with it. */
  open: boolean;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.bptc = this.gl.getExtension('EXT_texture_compression_bptc');
    this.rgtc = this.gl.getExtension('EXT_texture_compression_rgtc');
    this.open = !!this.bptc && !!this.rgtc && typeof createImageBitmap === 'function';
    if (!this.open) return;
    // Three has a slip in it over this one format, and can only be told by name.
    Object.assign(this.gl, { [ONE_CHANNEL]: this.rgtc!.COMPRESSED_RED_RGTC1_EXT });
    // On its return and not on its loss: what is made in between is no good either.
    this.gl.canvas.addEventListener('webglcontextrestored', () => { this.programs = new Map(); });
    // Begun now, to be ready by the time there is a picture to use them on.
    for (const kind of Object.keys(FORMS) as Kind[]) for (const what of [PACK, COMPARE]) this.program(what, kind, false);
  }

  private program(source: string, kind: Kind, stacked: boolean): WebGLProgram {
    const { gl } = this;
    const { defines, block } = FORMS[kind];
    const key = `${kind} ${source === PACK} ${stacked}`;
    const had = this.programs.get(key);
    if (had) return had;
    const top = [
      '#version 300 es', ...defines.map((d) => `#define ${d}`), `#define BLOCKS_A_PIXEL ${16 / block}`,
      ...(source === COMPARE ? ['#define COMPARING'] : []), ...(stacked ? ['#define STACKED'] : []),
    ].join('\n');
    const program = gl.createProgram()!;
    for (const [type, text] of [
      [gl.VERTEX_SHADER, EVERYWHERE], [gl.FRAGMENT_SHADER, source.replace('#version 300 es', top)],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    this.programs.set(key, program);
    return program;
  }

  /** Wait for a shader without the page having to. */
  private async ready(source: string, kind: Kind, stacked: boolean): Promise<void> {
    const { gl } = this;
    const program = this.program(source, kind, stacked);
    if (this.good.has(program)) return;
    const aside = gl.getExtension('KHR_parallel_shader_compile');
    const until = performance.now() + STUDY;
    while (aside && !gl.getProgramParameter(program, aside.COMPLETION_STATUS_KHR)) {
      if (gl.isContextLost() || performance.now() > until) this.shut('the shader is not ready');
      await nap(4);
    }
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`no shader: ${gl.getProgramInfoLog(program)}`);
    this.good.add(program);
  }

  /** Give up on packing altogether, so that nothing else has to wait to find out. */
  private shut(why: string): never {
    this.open = false;
    throw new Error(why);
  }

  private async hand(): Promise<() => void> {
    if (this.free > 0) this.free--;
    else await new Promise<void>((go) => this.waiting.push(go));
    return () => {
      const next = this.waiting.shift();
      if (next) next();
      else this.free++;
    };
  }

  /**
   * Pack a picture, once for each kind. All of them come back or none do, and if
   * none do it is for the caller to hold it in full.
   */
  async pack(
    kinds: readonly Kind[], settings: Settings, source: () => Promise<Source>, stacked = false,
  ): Promise<THREE.CompressedTexture[] | null> {
    const letGo = await this.hand();
    const made: THREE.CompressedTexture[] = [];
    try {
      // It may have been shut while this one waited its turn.
      if (!this.open) return null;
      // Before the picture is opened, which is the part that takes up room.
      await this.allReady(kinds, stacked);
      const from = await source();
      if (!fits(from.width, from.height)) {
        from.drop?.();
        return null;
      }
      for (const kind of kinds) made.push(this.room(kind, from, settings));
      (await this.fill(made, kinds, from)).forEach((off, i) => {
        if (off < GOOD_ENOUGH) return;
        const why = `${kinds[i]} came out ${off.toFixed(1)} off`;
        if (off > NONSENSE) this.shut(why);
        throw new Error(why);
      });
      made.forEach((texture, i) => keepFull(this.renderer, texture, () => this.again(texture, kinds[i]!, source)));
      return made;
    } catch (err) {
      console.info(`[motorush] holding ${settings.name ?? 'a picture'} in full`, err);
      for (const t of made) t.dispose();
      return null;
    } finally {
      letGo();
    }
  }

  private async allReady(kinds: readonly Kind[], stacked: boolean): Promise<void> {
    await Promise.all(kinds.flatMap((k) => [this.ready(PACK, k, stacked), this.ready(COMPARE, k, stacked)]));
  }

  /** An empty texture of the right shape, which three looks after like any other. */
  private room(kind: Kind, { width, height, layers }: Source, settings: Settings): THREE.CompressedTexture {
    const levels = sizes(width, height).map((s) => ({ ...s, data: new Uint8ClampedArray(0) }));
    const { format } = FORMS[kind];
    const single = format === THREE.RED_RGTC1_Format;
    const known = single ? THREE.RED_GREEN_RGTC2_Format : format;
    const texture = layers
      ? new THREE.CompressedArrayTexture(levels as never, width, height, layers, known)
      : new THREE.CompressedTexture(levels as never, width, height, known);
    if (single) texture.internalFormat = ONE_CHANNEL as THREE.PixelFormatGPU;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    // Turned the right way up already.
    Object.assign(texture, settings, { flipY: false });
    texture.colorSpace = kind === 'colour' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    // Three is to make the room, and put nothing in it. That is for us to do.
    texture.source.dataReady = false;
    texture.needsUpdate = true;
    this.renderer.initTexture(texture);
    return texture;
  }

  private held(texture: THREE.Texture): WebGLTexture {
    const { __webglTexture: held } = this.renderer.properties.get(texture) as { __webglTexture?: WebGLTexture };
    if (!held) throw new Error('no room was made for it');
    return held;
  }

  private codeFor(kind: Kind): number {
    if (kind === 'colour') return this.bptc!.COMPRESSED_SRGB_ALPHA_BPTC_UNORM_EXT;
    if (kind === 'data') return this.bptc!.COMPRESSED_RGBA_BPTC_UNORM_EXT;
    if (kind === 'cutout') return this.rgtc!.COMPRESSED_RED_RGTC1_EXT;
    return this.rgtc!.COMPRESSED_RED_GREEN_RGTC2_EXT;
  }

  /** Pack into textures made by `room`, and say how far off each came out. */
  private async fill(made: readonly THREE.Texture[], kinds: readonly Kind[], from: Source): Promise<number[]> {
    const { gl } = this;
    const each = SPOTS * SPOTS * 4;
    const notes = gl.createBuffer();
    const tidy: (() => void)[] = [];
    let seen: Uint8Array | null = null;
    // Between here and `resetState` three does not know what is going on, so
    // nothing in between may wait.
    try {
      for (const what of [gl.BLEND, gl.CULL_FACE, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.STENCIL_TEST]) gl.disable(what);
      gl.colorMask(true, true, true, true);
      gl.activeTexture(gl.TEXTURE0);
      const corners = gl.createVertexArray();
      const frame = gl.createFramebuffer();
      const parcel = gl.createBuffer();
      tidy.push(() => {
        gl.deleteVertexArray(corners);
        gl.deleteFramebuffer(frame);
        gl.deleteBuffer(parcel);
      });
      gl.bindVertexArray(corners);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
      const picture = from.open(gl);
      tidy.push(() => gl.deleteTexture(picture));

      const tray = this.scratch(gl.RGBA32UI, blocks(from.width), blocks(from.height));
      const card = this.scratch(gl.RGBA8, SPOTS, SPOTS);
      tidy.push(() => {
        gl.deleteTexture(tray);
        gl.deleteTexture(card);
      });
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tray, 0);
      made.forEach((texture, i) => this.packInto(this.held(texture), kinds[i]!, from, picture, parcel));

      // Now look at them, the way the game will.
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, card, 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, notes);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, each * made.length, gl.STREAM_READ);
      gl.viewport(0, 0, SPOTS, SPOTS);
      made.forEach((texture, i) => {
        this.compare(this.held(texture), kinds[i]!, from, picture);
        gl.readPixels(0, 0, SPOTS, SPOTS, gl.RGBA, gl.UNSIGNED_BYTE, i * each);
      });
      seen = new Uint8Array(each * made.length);
    } finally {
      for (const t of tidy) t();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.bindVertexArray(null);
      this.renderer.resetState();
      if (!seen) gl.deleteBuffer(notes);
    }

    if (!await caughtUp(gl)) this.shut('the card never finished');
    // Not whether the card reported an error. Asking stops the page until it gets
    // round to answering, about everything it has been told so far, and an error
    // that matters has left a hole in the picture.
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, notes);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, seen);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(notes);
    const levels = sizes(from.width, from.height).length;
    return made.map((_, i) => howFarOff(seen.subarray(i * each, (i + 1) * each), {
      weigh: kinds[i] === 'colour' ? FORMS.colour.weigh : undefined, layers: from.layers, levels,
    }));
  }

  private packInto(into: WebGLTexture, kind: Kind, from: Source, picture: WebGLTexture, parcel: WebGLBuffer | null): void {
    const { gl } = this;
    const { block, weigh } = FORMS[kind];
    const code = this.codeFor(kind);
    const target = from.layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const program = this.program(PACK, kind, !!from.layers);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const [levelAt, layerAt, acrossAt] = [at('level'), at('layer'), at('across')];
    gl.useProgram(program);
    if (weigh) gl.uniform4f(at('weigh'), ...weigh);

    // Each pixel drawn is sixteen bytes, which is one block or two. A row of them
    // is a row of blocks, and with two to a pixel the last row may be half empty.
    let bytes = 0;
    const levels = sizes(from.width, from.height).map(({ width, height }) => {
      const wide = blocks(width);
      const rows = Math.ceil((blocks(height) * block) / 16);
      const starts = bytes;
      bytes += wide * rows * 16;
      return { width, height, wide, rows, starts, size: wide * blocks(height) * block };
    });
    for (let layer = 0; layer < (from.layers ?? 1); layer++) {
      gl.bindTexture(target, picture);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, parcel);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_COPY);
      gl.uniform1i(layerAt, layer);
      levels.forEach(({ wide, rows, starts }, level) => {
        gl.viewport(0, 0, wide, rows);
        gl.uniform1i(levelAt, level);
        gl.uniform1i(acrossAt, wide);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readPixels(0, 0, wide, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, starts);
      });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      // Straight from one part of the card to another. It never comes back here.
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, parcel);
      gl.bindTexture(target, into);
      levels.forEach(({ width, height, starts, size }, level) => {
        if (from.layers) gl.compressedTexSubImage3D(target, level, 0, 0, layer, width, height, 1, code, size, starts);
        else gl.compressedTexSubImage2D(target, level, 0, 0, width, height, code, size, starts);
      });
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    }
  }

  private compare(copy: WebGLTexture, kind: Kind, from: Source, picture: WebGLTexture): void {
    const { gl } = this;
    const target = from.layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const program = this.program(COMPARE, kind, !!from.layers);
    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'copy'), 1);
    gl.uniform1i(gl.getUniformLocation(program, 'levels'), sizes(from.width, from.height).length);
    gl.uniform1i(gl.getUniformLocation(program, 'layers'), from.layers ?? 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(target, copy);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(target, picture);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private scratch(format: number, width: number, height: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
    return texture;
  }

  /** Pack a picture again, into a texture that has been emptied. */
  private async again(texture: THREE.Texture, kind: Kind, source: () => Promise<Source>): Promise<void> {
    const letGo = await this.hand();
    try {
      const from = await source();
      await this.allReady([kind], !!from.layers);
      await this.fill([texture], [kind], from);
    } finally {
      letGo();
    }
  }
}

// ------------------------------------------------------------------- loading

let card: THREE.WebGLRenderer | null = null;
let press: Press | null = null;

/** Has to happen before the first picture is loaded, or material compiled. */
export function installPacking(renderer: THREE.WebGLRenderer): void {
  if (!THREE.ShaderChunk.common.includes('directionAt')) THREE.ShaderChunk.common += DIRECTION_AT;
  THREE.ShaderChunk.normal_fragment_maps = reading(THREE.ShaderChunk.normal_fragment_maps);
  card = renderer;
  try {
    press = new Press(renderer);
  } catch (err) {
    console.info('[motorush] pictures will be held in full', err);
    press = null;
  }
}

/** Opened off to one side, where the page does not have to wait for it. */
const decode = (from: Blob | HTMLCanvasElement, flip: boolean): Promise<ImageBitmap> => createImageBitmap(from, {
  imageOrientation: flip ? 'flipY' : 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
});

/** A decoded picture. Nothing is left of it here once it is on the card. */
const fromBitmap = (bitmap: ImageBitmap, kinds: readonly Kind[]): Source => ({
  width: bitmap.width,
  height: bitmap.height,
  open(gl) {
    const { width, height } = bitmap;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    // Shrunk as light, if it is something that gets looked at.
    const format = kinds.includes('colour') ? gl.SRGB8_ALPHA8 : gl.RGBA8;
    gl.texStorage2D(gl.TEXTURE_2D, sizes(width, height).length, format, width, height);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    bitmap.close();
    return texture;
  },
  drop: () => bitmap.close(),
});

/** Held in full, but put on the card now rather than when it first comes into view. */
async function whole(file: Blob, kind: Kind, settings: Settings): Promise<THREE.Texture> {
  const texture = new THREE.Texture(await openImage(file));
  Object.assign(texture, settings);
  texture.colorSpace = kind === 'colour' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  card?.initTexture(texture);
  return texture;
}

/**
 * Load one picture for more than one use. Packed, each part is a texture of its
 * own; held in full, they are all the one texture, so ask which you were given.
 */
export async function loadParts(
  url: string, kinds: readonly Kind[], settings: Settings = {}, patience = PATIENT,
): Promise<THREE.Texture[]> {
  const named = { name: url.slice(url.lastIndexOf('/') + 1), ...settings };
  const file = await download(url, patience);
  const packed = press?.open
    && await press.pack(kinds, named, async () => fromBitmap(await decode(file, settings.flipY ?? true), kinds));
  if (packed) return packed;
  const one = await whole(file, kinds[0]!, named);
  return kinds.map(() => one);
}

/**
 * Load a picture, and hold it packed if the card can. Fails if there is no such
 * picture, or it is too long coming; what then is for the caller to say.
 */
export async function loadPicture(url: string, kind: Kind, settings: Settings = {}, patience = PATIENT): Promise<THREE.Texture> {
  return (await loadParts(url, [kind], settings, patience))[0]!;
}

// -------------------------------------------------------- pictures in models

/** The file each picture out of a model came from. */
const files = new WeakMap<object, Blob>();

/** Opens the pictures in a model, and remembers what it opened them from. */
class Opener extends THREE.Loader {
  readonly isImageBitmapLoader = true;

  override load(url: string, onLoad: (image: ImageBitmap) => void, _: unknown, onError?: (err: unknown) => void): void {
    const open = async (): Promise<ImageBitmap> => {
      const file = await (await fetch(url)).blob();
      const image = await decode(file, false);
      files.set(image, file);
      return image;
    };
    // An ordinary image does as well for everything but packing.
    open().then(onLoad, () => new THREE.ImageLoader().load(url, onLoad as never, undefined, onError));
  }
}

/** Have a model loader keep what `packPicture` needs. */
export function keepPictures(loader: GLTFLoader): GLTFLoader {
  return loader.register((parser) => {
    if (press?.open) parser.textureLoader = new Opener(parser.options.manager) as never;
    return { name: 'motorush_pictures' };
  });
}

/**
 * Pack a picture that came in a model, or was drawn here. Gives back what to use
 * instead of it, which may be the same one.
 */
export async function packPicture(texture: THREE.Texture, kind: Kind): Promise<THREE.Texture> {
  const image = texture.image as ImageBitmap | HTMLCanvasElement;
  const from = image instanceof HTMLCanvasElement ? image : files.get(image);
  if (!press?.open || !from) return texture;
  const flip = texture.flipY;
  let inHand = image instanceof HTMLCanvasElement ? null : image;
  const usedUp = inHand;
  const { wrapS, wrapT, minFilter, magFilter, anisotropy, name } = texture;
  const packed = await press.pack([kind], { wrapS, wrapT, minFilter, magFilter, anisotropy, name }, async () => {
    const bitmap = inHand ?? await decode(from, flip);
    inHand = null;
    return fromBitmap(bitmap, [kind]);
  });
  if (packed) {
    texture.dispose();
    return packed[0]!;
  }
  // It may have been used up in the attempt.
  if (usedUp && !inHand) texture.source.data = await decode(from, flip);
  return texture;
}

/**
 * Pack a stack of pictures into textures of as many layers, or null if they must
 * be held in full. `source` is asked again if the card is ever lost.
 */
export async function packStack(
  kinds: readonly Kind[], settings: Settings, source: () => Promise<Source>,
): Promise<THREE.Texture[] | null> {
  return press?.open ? press.pack(kinds, settings, source, true) : null;
}

// --------------------------------------------------------------- being ready

/**
 * Wait for the pictures that had to go up again because the card was lost. Until
 * they have, what wears them is lit by nonsense, and the glow spreads it about.
 */
export async function picturesBack(): Promise<void> {
  await Promise.all(returning.splice(0));
}

/**
 * Put every picture a scene is drawn with on the card now. Left to itself each
 * one goes when something wearing it first comes into view, and that is in the
 * middle of a race.
 */
export function sendAhead(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  const pictures = new Set<THREE.Texture>();
  const look = (value: unknown): void => {
    if (value instanceof THREE.Texture && !value.isRenderTargetTexture && value.version > 0) pictures.add(value);
  };
  scene.traverse((o) => {
    const { material, customDepthMaterial } = o as THREE.Mesh;
    for (const m of [material, customDepthMaterial].flat()) {
      if (!m) continue;
      Object.values(m).forEach(look);
      // And those a shader of ours was given, which three only knows about once it is compiled.
      const { uniforms = {} } = renderer.properties.get(m) as { uniforms?: Record<string, THREE.IUniform> };
      for (const { value } of Object.values(uniforms)) for (const v of [value].flat()) look(v);
    }
  });
  for (const t of pictures) renderer.initTexture(t);
}
