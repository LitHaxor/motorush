import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cullByDistance, inLengths } from '../../src/render/cull';
import { ribbonGeometry } from '../../src/render/roadmesh';
import { Track } from '../../src/sim/track';

const track = new Track({ seed: 11 });
const whole = ribbonGeometry(track, [{ lateral: -7, u: 0 }, { lateral: 7, u: 1 }], 8, undefined, 4, 0, 3000);
const corners = (g: THREE.BufferGeometry): number[] => [...g.index!.array];

describe('a strip cut into lengths', () => {
  const pieces = inLengths(whole, 6);

  it('draws every triangle of the whole once, in the same order', () => {
    expect(pieces).toHaveLength(6);
    expect(pieces.flatMap(corners)).toEqual(corners(whole));
  });

  it('keeps one copy of the corners', () => {
    for (const p of pieces) expect(p.getAttribute('position')).toBe(whole.getAttribute('position'));
  });

  it('has each piece inside its own bounds, and those far smaller than the whole', () => {
    whole.computeBoundingSphere();
    const at = new THREE.Vector3();
    for (const p of pieces) {
      const { center, radius } = p.boundingSphere!;
      for (const i of corners(p)) {
        expect(at.fromBufferAttribute(p.getAttribute('position'), i).distanceTo(center)).toBeLessThanOrEqual(radius + 1e-3);
      }
      expect(radius).toBeLessThan(whole.boundingSphere!.radius / 2);
    }
  });

  it('leaves out what is behind', () => {
    const eye = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 5000);
    const [here, there] = [track.toWorld(1500, 0), track.toWorld(1520, 0)];
    eye.position.set(here.x, here.y + 2, here.z);
    eye.lookAt(there.x, there.y + 2, there.z);
    eye.updateMatrixWorld();
    const view = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse),
    );
    const seen = pieces.filter((p) => view.intersectsSphere(p.boundingSphere!));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(pieces[0]);
  });

  it('leaves a short one whole', () => {
    expect(inLengths(whole, 1.2)).toEqual([whole]);
  });

  it('is measured from its own bounds when the fog takes it', () => {
    const meshes = pieces.map((p) => new THREE.Mesh(p));
    const { center } = pieces[0]!.boundingSphere!;
    cullByDistance(meshes)(center.x, center.z, 50);
    expect(meshes[0]!.visible).toBe(true);
    expect(meshes.at(-1)!.visible).toBe(false);
  });
});
