// What the view does to the scene that can be checked without a graphics card.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { scrap } from '../../src/render/view';

describe('clearing away the start and the finish', () => {
  it('leaves nothing of them on the graphics card', () => {
    const map = new THREE.Texture();
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ map }));
    // The copies of a thing are held apart from its shape, and used to be left behind.
    const truss = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 193);
    const made = [cloth.geometry, cloth.material, map, truss, truss.geometry, truss.material];
    const gone = new Set<unknown>();
    for (const d of made) (d as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => gone.add(d));
    scrap(new THREE.Group().add(new THREE.Group().add(cloth), truss));
    expect(gone).toEqual(new Set(made));
  });
});
