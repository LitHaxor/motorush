// The boulders start as low-poly models, a couple of dozen flat sides painted
// brown and teal. Next to a photographed cliff they looked like they had rolled
// in from another game.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { stoneBoulder } from '../../src/render/boulders';
import type { LoadedModel } from '../../src/render/models';

const rock = { map: new THREE.Texture(), normalMap: new THREE.Texture(), armMap: new THREE.Texture() };

/** A box in two halves, "dirt" sides and a "grass" lid, as the kit splits them. */
function crate(height = 1): LoadedModel {
  const box = new THREE.BoxGeometry(height * 1.6, height, height * 1.2).toNonIndexed();
  box.translate(0, height / 2, 0);
  const at = box.getAttribute('position');
  const pick = (lid: boolean) => {
    const keep: number[] = [];
    for (let i = 0; i < at.count; i += 3) {
      const top = [0, 1, 2].every((k) => at.getY(i + k) > height * 0.99);
      if (top === lid) for (let k = 0; k < 3; k++) keep.push(at.getX(i + k), at.getY(i + k), at.getZ(i + k));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
    return geometry;
  };
  const part = (name: string, lid: boolean) => {
    const material = new THREE.MeshStandardMaterial();
    material.name = name;
    return { geometry: pick(lid), material, matrix: new THREE.Matrix4() };
  };
  return {
    name: 'rock',
    parts: [part('dirt', false), part('grass', true)],
    box: new THREE.Box3(),
    size: new THREE.Vector3(height * 1.6, height, height * 1.2),
    scene: new THREE.Group(),
  };
}

const vertices = (geo: THREE.BufferGeometry, name: string) => {
  const a = geo.getAttribute(name);
  return Array.from({ length: a.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(a, i));
};

/** Smallest and largest texture area per unit of surface, over every facet. */
function density(geo: THREE.BufferGeometry): [number, number] {
  const p = vertices(geo, 'position');
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const t = Array.from({ length: uv.count }, (_, i) => new THREE.Vector2().fromBufferAttribute(uv, i));
  let least = Infinity;
  let most = 0;
  for (let i = 0; i < p.length; i += 3) {
    const real = new THREE.Triangle(p[i], p[i + 1], p[i + 2]).getArea();
    if (real < 1e-9) continue;
    const flat = Math.abs(t[i + 1].sub(t[i]).cross(t[i + 2].sub(t[i]))) / 2;
    least = Math.min(least, flat / real);
    most = Math.max(most, flat / real);
  }
  return [least, most];
}

describe('stoneBoulder', () => {
  it('is one rounded stone, with no edge left on it', () => {
    const { parts } = stoneBoulder(crate(), rock);
    expect(parts).toHaveLength(1);
    const at = vertices(parts[0].geometry, 'position');
    const facing = vertices(parts[0].geometry, 'normal');
    // Every facet that meets at a point agrees which way the surface faces
    // there. A hard edge is two that do not.
    const agreed = new Map<string, THREE.Vector3>();
    at.forEach((p, i) => {
      const key = p.toArray().map((v) => v.toFixed(4)).join();
      const first = agreed.get(key);
      if (first) expect(first.distanceTo(facing[i])).toBeLessThan(1e-3);
      else agreed.set(key, facing[i]);
    });
    expect(agreed.size).toBeGreaterThan(100);
  });

  it('is knocked about, not blown up like a balloon', () => {
    // Smoothing alone turns a box into an egg. How far the surface wanders from
    // a perfectly even curve, as a share of the boulder's height.
    const at = vertices(stoneBoulder(crate(), rock).parts[0].geometry, 'position');
    const mirrored = at.map((p) => {
      let nearest = Infinity;
      for (const q of at) nearest = Math.min(nearest, Math.hypot(p.x + q.x, p.y - q.y, p.z + q.z));
      return nearest;
    });
    expect(Math.max(...mirrored)).toBeGreaterThan(0.05);
  });

  it('stays the size it was', () => {
    const box = new THREE.Box3().setFromBufferAttribute(
      stoneBoulder(crate(2), rock).parts[0].geometry.getAttribute('position') as THREE.BufferAttribute,
    );
    const size = box.getSize(new THREE.Vector3());
    expect(size.x / 3.2).toBeCloseTo(1, 1);
    expect(size.y / 2).toBeCloseTo(1, 1);
    expect(size.z / 2.4).toBeCloseTo(1, 1);
    expect(box.min.y).toBeCloseTo(0, 1);
  });

  it('makes a boulder of a paving slab', () => {
    // One of the kit's rocks is four times as long as it is tall. Planted by
    // its height, it came out fourteen metres long and lay about like a surfboard.
    const slab = crate(1);
    slab.parts.forEach((p) => p.geometry.scale(3, 1, 1));
    slab.size.x *= 3;
    const { size, parts } = stoneBoulder(slab, rock);
    expect(size.y / size.x).toBeGreaterThan(0.5);
    const drawn = new THREE.Box3().setFromBufferAttribute(
      parts[0].geometry.getAttribute('position') as THREE.BufferAttribute,
    ).getSize(new THREE.Vector3());
    expect(drawn.y / size.y).toBeCloseTo(1, 1);
  });

  it('wraps the photograph round it without smearing it', () => {
    const [least, most] = density(stoneBoulder(crate(), rock).parts[0].geometry);
    expect(least).toBeGreaterThan(0);
    // Laid on from the nearest of three directions, so no part of it is ever
    // turned further than 55 degrees from the picture.
    expect(most / least).toBeLessThan(Math.sqrt(3) + 0.01);
  });

  it('puts the same amount of stone on a boulder however the kit sized it', () => {
    const [small] = density(stoneBoulder(crate(0.2), rock).parts[0].geometry);
    const [large] = density(stoneBoulder(crate(0.8), rock).parts[0].geometry);
    expect((small * 0.2 * 0.2) / (large * 0.8 * 0.8)).toBeCloseTo(1, 3);
  });

  it('grows moss on top and none underneath', () => {
    const { geometry } = stoneBoulder(crate(), rock).parts[0];
    const facing = vertices(geometry, 'normal');
    const colour = vertices(geometry, 'color');
    const green = (keep: (up: number) => boolean) => {
      const of = colour.filter((_, i) => keep(facing[i].y));
      return of.reduce((a, { x: r, y: g, z: b }) => a + g - (r + b) / 2, 0) / of.length;
    };
    expect(green((up) => up > 0.95)).toBeGreaterThan(0.3);
    expect(green((up) => up < 0.2)).toBeCloseTo(0, 5);
  });

  it('leaves the loaded model as it was, because every race reuses it', () => {
    const model = crate();
    const before = model.parts.map((p) => Array.from(p.geometry.getAttribute('position').array));
    stoneBoulder(model, rock);
    model.parts.forEach((p, i) => {
      expect(Array.from(p.geometry.getAttribute('position').array)).toEqual(before[i]);
    });
  });
});
