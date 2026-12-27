// Roundabouts, streets and expressways as the game builds them, for things to
// crash into. The signs are painted on canvases, which node has none of, so they
// are painted on nothing.

import * as THREE from 'three';
import type { Track } from '../../../src/sim/track';
import type { Ground } from '../../../src/render/ground';
import { buildRoadFeatures } from '../../../src/render/roadfeatures';
import type { Soaking } from '../../../src/render/weather';
import type { Drawn } from '../../../src/render/physics/surroundings';

/** Takes any instruction a canvas would, and does nothing about it. */
const brush = (canvas: object): object => new Proxy({ canvas } as Record<string, unknown>, {
  get: (target, name: string) => {
    if (name in target) return target[name];
    if (name === 'measureText') return () => ({ width: 10 });
    if (name === 'getImageData' || name === 'createImageData') {
      return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray((w || 1) * (h || 1) * 4) });
    }
    if (name.startsWith('create')) return () => ({ addColorStop() {} });
    return () => {};
  },
  set: (target, name: string, value) => { target[name] = value; return true; },
});

function withCanvas<T>(work: () => T): T {
  const had = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const canvas = { width: 1, height: 1, getContext: () => context };
      const context = brush(canvas);
      return canvas;
    },
  } as unknown as Document;
  try {
    return work();
  } finally {
    globalThis.document = had;
  }
}

export function builtAlong(track: Track, ground: Ground): Drawn[] {
  const plain = (): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial();
  return withCanvas(() => buildRoadFeatures(
    track, ground, { asphalt: plain(), gravel: plain(), lawn: plain(), land: plain(), rail: plain() },
    { concrete: null, setts: null }, 0, { soaking: {} as Soaking, patches: new THREE.Texture() },
  )).solids;
}
