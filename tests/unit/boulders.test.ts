// The boulders are low-poly models painted in flat brown and teal. Next to a
// photographed cliff they looked like they had rolled in from another game.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { stoneBoulder } from '../../src/render/boulders';
import type { LoadedModel } from '../../src/render/models';

const rock = { map: new THREE.Texture(), normalMap: new THREE.Texture(), armMap: new THREE.Texture() };

/** A lumpy stand-in with a "dirt" body and a "grass" cap, as the kit has them. */
function boulder(height = 1): LoadedModel {
  const part = (name: string, y: number) => {
    const material = new THREE.MeshStandardMaterial({ color: 0xe28357 });
    material.name = name;
    return {
      geometry: new THREE.IcosahedronGeometry(height / 2, 1) as THREE.BufferGeometry,
      material,
      matrix: new THREE.Matrix4().makeTranslation(0, y, 0),
    };
  };
  return {
    name: 'rock',
    parts: [part('dirt', height / 2), part('grass', height / 2)],
    box: new THREE.Box3(),
    size: new THREE.Vector3(height, height, height),
    scene: new THREE.Group(),
  };
}

/** Smallest and largest texture area per unit of surface, over every facet. */
function density(geo: THREE.BufferGeometry): [number, number] {
  const at = geo.getAttribute('position');
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const p = [0, 1, 2].map(() => new THREE.Vector3());
  const t = [0, 1, 2].map(() => new THREE.Vector2());
  let least = Infinity;
  let most = 0;
  for (let i = 0; i < at.count; i += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(at, i + k));
    t.forEach((v, k) => v.fromBufferAttribute(uv, i + k));
    const real = new THREE.Triangle(p[0], p[1], p[2]).getArea();
    const flat = Math.abs(t[1].sub(t[0]).cross(t[2].sub(t[0]))) / 2;
    least = Math.min(least, flat / real);
    most = Math.max(most, flat / real);
  }
  return [least, most];
}

describe('stoneBoulder', () => {
  it('wraps the photograph round every facet without smearing it', () => {
    for (const { geometry } of stoneBoulder(boulder(), rock).parts) {
      const [least, most] = density(geometry);
      expect(least).toBeGreaterThan(0);
      // Laid on from the nearest of three directions, so no facet is ever
      // turned further than 55 degrees from the picture.
      expect(most / least).toBeLessThan(Math.sqrt(3) + 0.01);
    }
  });

  it('puts the same amount of stone on a boulder however the kit sized it', () => {
    // The kit's models differ threefold in height, and each is scaled to fit.
    const [small] = density(stoneBoulder(boulder(0.2), rock).parts[0].geometry);
    const [large] = density(stoneBoulder(boulder(0.8), rock).parts[0].geometry);
    expect(small * 0.2 * 0.2).toBeCloseTo(large * 0.8 * 0.8, 5);
  });

  it('is stone all over, greener on top', () => {
    const [body, cap] = stoneBoulder(boulder(), rock).parts.map(
      (p) => p.material as THREE.MeshStandardMaterial,
    );
    for (const m of [body, cap]) {
      expect(m.map).toBe(rock.map);
      expect(m.normalMap).toBe(rock.normalMap);
    }
    const green = ({ r, g, b }: THREE.Color) => g - (r + b) / 2;
    expect(green(body.color)).toBeCloseTo(0, 5);
    expect(green(cap.color)).toBeGreaterThan(0.1);
  });

  it('leaves the loaded model as it was, because every race reuses it', () => {
    const model = boulder();
    const before = model.parts.map((p) => ({ ...p, uv: p.geometry.getAttribute('uv') }));
    stoneBoulder(model, rock);
    model.parts.forEach((p, i) => {
      expect(p.material).toBe(before[i].material);
      expect(p.geometry.getAttribute('uv')).toBe(before[i].uv);
    });
  });
});
