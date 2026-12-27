// A tree is a few hundred cut-out cards, and a verge is thousands of grass
// clumps. Both live or die on how few triangles do how much work.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { makeRng } from '../../src/sim/mathx';
import {
  buildCanopy, clumpGeometry, coverageAlpha, CONIFER_SPRAYS, leafCells, leafMaterial, scatterTurf,
  TURF,
} from '../../src/render/foliage';

const vectors = (geo: THREE.BufferGeometry, name: string) => {
  const a = geo.getAttribute(name);
  return Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i));
};

describe('leaf sheets', () => {
  it('cuts out whole leaves, not strips across several', () => {
    // The maple sheet is three by three and the oak three by two. Both used to
    // be sliced into four columns, so every card was a ribbon of several leaves.
    for (const [cols, rows] of [[3, 3], [3, 2]]) {
      const cells = leafCells(cols, rows);
      expect(cells).toHaveLength(cols * rows);
      for (const c of cells) {
        expect(Math.floor(c.x * cols)).toBe(Math.floor((c.x + c.w - 1e-9) * cols));
        expect(Math.floor(c.y * rows)).toBe(Math.floor((c.y + c.h - 1e-9) * rows));
      }
    }
  });
});

describe('a canopy', () => {
  const crown = () => buildCanopy(makeRng(4), { cards: 70, shape: 'crown', radius: 0.36, cardSize: 0.3 });

  it('is a fraction of the triangles it was', () => {
    // It was 420 single leaves at four triangles each. A card carries a whole
    // clump now, so far fewer of them fill the same crown.
    expect(crown().index!.count / 3).toBeLessThan(420);
  });

  it('is solid all round, not a stack of upright boards', () => {
    // Every card used to stand upright, so from above, or below, there was
    // next to nothing there.
    const geo = crown();
    const at = vectors(geo, 'position');
    const index = geo.index!;
    const seen = new THREE.Vector3();
    const facet = new THREE.Triangle();
    for (let i = 0; i < index.count; i += 3) {
      facet.set(at[index.getX(i)], at[index.getX(i + 1)], at[index.getX(i + 2)]);
      const n = facet.getNormal(new THREE.Vector3()).multiplyScalar(facet.getArea());
      seen.add(new THREE.Vector3(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)));
    }
    expect(seen.y / Math.max(seen.x, seen.z)).toBeGreaterThan(0.4);
  });

  it('is lit as one rounded mass', () => {
    // Lit card by card, neighbouring leaves flash light and dark at random.
    const geo = crown();
    const middle = new THREE.Vector3(0, 0.62, 0);
    vectors(geo, 'normal').forEach((n, i) => {
      const out = vectors(geo, 'position')[i].sub(middle).normalize();
      if (i % 40 === 0) expect(n.dot(out)).toBeGreaterThan(0.3);
    });
  });

  it('stands on its own trunk', () => {
    for (const shape of ['crown', 'cone', 'bush'] as const) {
      const box = new THREE.Box3().setFromBufferAttribute(
        buildCanopy(makeRng(2), { cards: 60, shape, radius: 0.35, cardSize: 0.28, crops: CONIFER_SPRAYS })
          .getAttribute('position') as THREE.BufferAttribute,
      );
      expect(box.min.y).toBeGreaterThan(-0.12);
      expect(box.max.y).toBeLessThan(1.2);
      expect(Math.abs(box.min.x + box.max.x)).toBeLessThan(0.3);
    }
  });
});

describe('light through leaves', () => {
  it('finds the places it hooks into in the shader three really ships', () => {
    // The road runs toward the sun, so most leaves are seen from their dark
    // side. Without light coming through them a wood is a row of black shapes.
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const shader = { vertexShader, fragmentShader, uniforms: {} };
    const material = leafMaterial(new THREE.Texture(), { fadeAt: 90 });
    material.onBeforeCompile(shader as never, null as never);
    expect(shader.fragmentShader).toContain('leafGlow');
    expect(shader.fragmentShader).not.toContain('gl_FrontFacing ? 1.0 : - 1.0');
    expect(shader.vertexShader).toContain('FADE_AT');
    // What it reads has to be there to read.
    expect(THREE.ShaderChunk.lights_pars_begin).toContain('directionalLights[ NUM_DIR_LIGHTS ]');
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('vec3 geometryViewDir');
  });
});

describe('cut-outs in the distance', () => {
  it('keeps as much leaf in a shrunken copy as in the full one', () => {
    // Averaging a sparse cut-out down fades its edges below the cutting point,
    // so far-off trees thin out and vanish. Each smaller copy is thickened back.
    const size = 64;
    const full = new Uint8ClampedArray(size * size * 4);
    const rng = makeRng(9);
    for (let i = 0; i < size * size; i++) full[i * 4 + 3] = rng() < 0.3 ? 255 : 0;
    const solid = (px: Uint8ClampedArray) => {
      let n = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 0.4 * 255) n++;
      return n / (px.length / 4);
    };
    const want = solid(full);
    const half = new Uint8ClampedArray(16 * 16 * 4);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      let a = 0;
      for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) a += full[((y * 4 + j) * size + x * 4 + k) * 4 + 3];
      half[(y * 16 + x) * 4 + 3] = a / 16;
    }
    expect(solid(half)).toBeLessThan(want * 0.7);
    coverageAlpha(half, want, 0.4);
    expect(solid(half)).toBeGreaterThan(want * 0.9);
    expect(solid(half)).toBeLessThan(want * 1.15);
  });
});

describe('turf', () => {
  const plant = (seed = 3, keep = () => true) =>
    scatterTurf(makeRng(seed), { from: 0, to: 2000, edgeAt: () => 13.5, keep });

  it('is thousands of copies of a few clumps', () => {
    const clumps = plant();
    expect(clumps.length).toBeGreaterThan(6000);
    expect(new Set(clumps.map((c) => c.kind)).size).toBe(TURF.length);
    expect(TURF.length).toBeLessThanOrEqual(5);
    for (const { spec } of TURF.map((spec) => ({ spec }))) {
      expect(clumpGeometry(makeRng(1), spec).index!.count / 3).toBeLessThanOrEqual(12);
    }
  });

  it('is thickest at the roadside, where it is seen', () => {
    const out = plant().map((c) => Math.abs(c.lateral) - 13.5);
    expect(Math.min(...out)).toBeGreaterThan(0.2);
    const near = out.filter((d) => d < 6).length / 6;
    const far = out.filter((d) => d > 14 && d < 20).length / 6;
    expect(near).toBeGreaterThan(far * 2);
  });

  it('grows in drifts, with thin patches between', () => {
    const perStretch = new Array(100).fill(0);
    for (const c of plant()) perStretch[Math.min(99, Math.floor(c.s / 20))]++;
    const mean = perStretch.reduce((a, b) => a + b) / 100;
    const spread = Math.sqrt(perStretch.reduce((a, b) => a + (b - mean) ** 2, 0) / 100);
    // Scattered evenly at random this would be about a tenth.
    expect(spread / mean).toBeGreaterThan(0.2);
  });

  it('does not reshuffle the rest when one patch cannot grow', () => {
    const all = plant(5);
    const some = scatterTurf(makeRng(5), {
      from: 0, to: 2000, edgeAt: () => 13.5, keep: (s) => s > 1000,
    });
    expect(some.length).toBeGreaterThan(0);
    expect(some).toEqual(all.filter((c) => c.s > 1000));
  });
});
