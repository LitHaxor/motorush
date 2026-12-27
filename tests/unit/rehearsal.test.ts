// Every kind of thing gets drawn before the race, and nothing is left any different.
// What the graphics card makes of it can only be seen in a browser; what it is handed
// can be checked here.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { rehearse } from '../../src/render/rehearsal';
import { hideFromMirror } from '../../src/render/water';

const plain = new THREE.MeshStandardMaterial();
const box = (): THREE.Mesh => new THREE.Mesh(new THREE.BoxGeometry(), plain);
const copies = (coloured: boolean): THREE.InstancedMesh => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), plain, 4);
  if (coloured) mesh.setColorAt(0, new THREE.Color());
  mesh.count = 0;
  return mesh;
};

/** What three would get as far as handing to the card, the way it goes about it. */
function handed(scene: THREE.Scene, camera: THREE.PerspectiveCamera): { drawn: THREE.Object3D[]; lit: number } {
  const view = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
  const drawn: THREE.Object3D[] = [];
  let lit = 0;
  const look = (o: THREE.Object3D): void => {
    if (!o.visible) return;
    if (o.layers.test(camera.layers)) {
      if (o instanceof THREE.Light) lit++;
      const { count = 1, geometry } = o as THREE.InstancedMesh;
      const { instanceCount = 1 } = (geometry ?? {}) as THREE.InstancedBufferGeometry;
      if (o instanceof THREE.Mesh && count && instanceCount && (!o.frustumCulled || view.intersectsObject(o))) drawn.push(o);
    }
    o.children.forEach(look);
  };
  look(scene);
  return { drawn, lit };
}

const rehearsed = (scene: THREE.Scene, which: 'all' | 'reflected' = 'all'): ReturnType<typeof handed> => {
  scene.updateMatrixWorld(true);
  let out: ReturnType<typeof handed> | null = null;
  rehearse(scene, (all, reflected) => { out = handed(scene, { all, reflected }[which]); });
  return out!;
};

describe('a rehearsal', () => {
  it('draws one of each kind, however far off, and hidden or not', () => {
    const [near, alike, far] = [box(), box(), box()];
    far.material = new THREE.MeshStandardMaterial();
    far.position.z = -6800;
    const away = new THREE.Group().add(new THREE.Group().add(far));
    away.visible = false;
    expect(rehearsed(new THREE.Scene().add(near, alike, away)).drawn).toEqual([near, far]);
  });

  it('counts as another kind whatever the card would have to be told about', () => {
    // The same material every time. It is what it is put on that differs.
    const caster = box();
    caster.castShadow = true;
    const worn = box();
    worn.geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(72), 3, true));
    const kinds = [box(), caster, worn, copies(false), copies(true)];
    expect(rehearsed(new THREE.Scene().add(...kinds, copies(true))).drawn).toEqual(kinds);
  });

  it('draws one of a thing there are none of yet', () => {
    const cloud = new THREE.InstancedBufferGeometry();
    cloud.setAttribute('position', new THREE.BoxGeometry().getAttribute('position'));
    cloud.instanceCount = 0;
    const spray = new THREE.Mesh(cloud, plain);
    // One that says how many there are at the very last moment.
    const late = copies(false);
    late.onBeforeRender = () => { late.count = 0; };
    const scene = new THREE.Scene().add(spray, late);
    rehearse(scene, () => late.onBeforeRender(...([] as unknown as Parameters<typeof late.onBeforeRender>)));
    expect(rehearsed(scene).drawn).toEqual([spray, late]);
  });

  it('is lit as the race will be', () => {
    const scene = new THREE.Scene().add(new THREE.DirectionalLight(), new THREE.HemisphereLight(), box());
    expect(rehearsed(scene).lit).toBe(2);
    expect(rehearsed(scene, 'reflected').lit).toBe(2);
  });

  it('shows the lake only what a lake shows', () => {
    const [shown, kept] = [box(), box()];
    hideFromMirror(kept);
    const scene = new THREE.Scene().add(shown, kept);
    expect(rehearsed(scene).drawn).toEqual([shown, kept]);
    expect(rehearsed(scene, 'reflected').drawn).toEqual([shown]);
  });

  it('has everything ask for a shadow of its own', () => {
    // They share a material, and three goes by its version to know whether to look.
    const depth = new THREE.MeshDepthMaterial();
    const casters = [box(), copies(false), copies(true)];
    for (const c of casters) c.castShadow = true;
    rehearse(new THREE.Scene().add(...casters), () => {
      casters.forEach((c, i) => {
        c.onBeforeShadow(null as never, null as never, null as never, null as never, c.geometry, depth, null as never);
        expect(depth.version).toBe(i + 1);
      });
    });
  });

  it('leaves everything as it was, even if the drawing fails', () => {
    const shared = new THREE.InstancedBufferGeometry();
    shared.setAttribute('position', new THREE.BoxGeometry().getAttribute('position'));
    shared.instanceCount = 0;
    const [one, two] = [new THREE.Mesh(shared, plain), new THREE.Mesh(shared, new THREE.MeshBasicMaterial())];
    const crowd = copies(false);
    const away = new THREE.Group().add(box());
    away.visible = false;
    hideFromMirror(crowd);
    const scene = new THREE.Scene().add(new THREE.DirectionalLight(), one, two, crowd, away);
    const state = (): unknown[] => {
      const out: unknown[] = [shared.instanceCount];
      scene.traverse((o) => out.push(
        o.visible, o.layers.mask, o.frustumCulled, (o as THREE.InstancedMesh).count, o.onBeforeRender, o.onBeforeShadow, o.onAfterShadow,
      ));
      return out;
    };
    const before = state();
    expect(() => rehearse(scene, () => { throw new Error('the graphics went'); })).toThrow('the graphics went');
    expect(state()).toEqual(before);
  });
});
