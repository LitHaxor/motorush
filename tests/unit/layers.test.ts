// Stacks of pictures on a card that cannot hold them packed, with nothing to draw
// them with here: what goes into which layer, and what happens when it is lost.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { loadLayers, type LayerOptions } from '../../src/render/city/layers';
import { picturesBack } from '../../src/render/packing';
import { loadPlants, PLANTS, STACKS } from '../../src/render/plants';

/** Files by the end of their name: gone, or there but not pictures. */
const gone = new Set<string>();
const spoilt = new Set<string>();

interface Bitmap { width: number; height: number; of: string; close(): void }

/** As much of a renderer as this needs, which makes textures the way three does. */
class Card {
  /** What is in each layer of each texture there is. */
  readonly textures: Map<number, string>[] = [];
  private bound: Map<number, string> | null = null;
  private kept = new Map<object, Record<string, unknown>>();
  readonly capabilities = { getMaxAnisotropy: () => 16 };
  readonly properties = {
    get: (o: object) => {
      if (!this.kept.has(o)) this.kept.set(o, {});
      return this.kept.get(o)!;
    },
  };
  readonly state = { bindTexture: (_: number, t: unknown) => { this.bound = t as Map<number, string>; } };
  readonly gl = new Proxy({
    CONDITION_SATISFIED: 2,
    fenceSync: () => ({}),
    clientWaitSync: () => 2,
    isContextLost: () => false,
    texSubImage3D: (...args: unknown[]) => { this.bound!.set(args[4] as number, (args[10] as Bitmap).of); },
  } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (/^[A-Z0-9_]+$/.test(k) ? 1 : () => null) });
  getContext = () => this.gl;

  initTexture(tex: THREE.Texture): void {
    const mine = this.properties.get(tex);
    if (mine['__webglTexture']) return;
    this.textures.push(new Map());
    mine['__webglTexture'] = this.textures.at(-1);
    (tex.onUpdate as (() => void) | null)?.();
  }

  /** Lose the card and find it again, with nothing on it. */
  lose(): void {
    this.kept = new Map();
    this.textures.length = 0;
  }

  readonly renderer = this as unknown as THREE.WebGLRenderer;
}

const OPTIONS: LayerOptions = { width: 4, height: 4, kinds: ['colour'], blank: [0, 0, 0, 0] };

beforeEach(() => {
  gone.clear();
  spoilt.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('ImageData', class {});
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('window', { setTimeout: (done: () => void) => setTimeout(done, 0) });
  vi.stubGlobal('fetch', async (url: string) => {
    const name = String(url).split('/').pop()!;
    if (gone.has(name)) return new Response(null, { status: 404 });
    return new Response(name, { status: 200, headers: { 'content-type': 'image/webp' } });
  });
  vi.stubGlobal('createImageBitmap', async (from: Blob | object): Promise<Bitmap> => {
    const of = from instanceof Blob ? await from.text() : (from as Partial<Bitmap>).of ?? 'flat';
    if (spoilt.has(of)) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    return { width: 4, height: 4, of, close: () => {} };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a stack of pictures', () => {
  const sheets = ['a.webp', 'b.webp', 'c.webp'].map((url) => ({ url }));
  const load = (card: Card, missing?: (i: number) => void) => loadLayers(card.renderer, sheets, { ...OPTIONS, missing });

  it('goes flat only where a file never came or is not a picture, and says which', async () => {
    gone.add('a.webp');
    spoilt.add('c.webp');
    const card = new Card();
    const lost = new Set<number>();
    await load(card, (i) => lost.add(i));
    expect([...card.textures[0]!.values()]).toEqual(['flat', 'b.webp', 'flat']);
    expect([...lost].sort()).toEqual([0, 2]);
  });

  it('is not made at all of nothing', async () => {
    gone.add('a.webp');
    for (const name of ['b.webp', 'c.webp']) spoilt.add(name);
    await expect(load(new Card())).rejects.toThrow('no pictures at all');
  });

  it('is filled again when the card has been lost, before anybody rides on', async () => {
    const card = new Card();
    const [tex] = await load(card);
    for (let times = 0; times < 2; times++) {
      card.lose();
      card.initTexture(tex!);
      expect([...card.textures[0]!.values()]).toEqual([]);
      await picturesBack();
      expect([...card.textures[0]!.values()]).toEqual(['a.webp', 'b.webp', 'c.webp']);
    }
  });

  it('is left alone while nothing is wrong', async () => {
    const card = new Card();
    const [tex] = await load(card);
    card.textures[0]!.clear();
    (tex!.onUpdate as unknown as () => void)();
    await picturesBack();
    expect(card.textures[0]!.size).toBe(0);
  });
});

describe('the woods', () => {
  it('lose one plant to one bad file, and no more', async () => {
    for (const [which, name] of [[gone, 'fir_a_c'], [spoilt, 'fir_a_c'], [spoilt, 'bush_b_n']] as const) {
      gone.clear();
      spoilt.clear();
      which.add(`${name}.webp`);
      const library = await loadPlants(new Card().renderer);
      expect([...library!.keys()].sort()).toEqual(Object.keys(PLANTS).filter((p) => p !== name.slice(0, -2)).sort());
    }
  });

  it('are photographs again after the card has been lost', async () => {
    const card = new Card();
    const library = await loadPlants(card.renderer);
    card.lose();
    const pictures = new Set([...library!.values()].flatMap(({ pictures: p }) => [p.colour, p.facing, p.outline]));
    for (const tex of pictures) card.initTexture(tex);
    await picturesBack();
    const wanted = STACKS.flatMap(({ plants }) => ['c', 'n'].map((k) => plants.map((p) => `${p}_${k}.webp`).join()));
    expect(card.textures.map((t) => [...t.values()].join()).sort()).toEqual(wanted.sort());
  });
});
