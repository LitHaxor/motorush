// What the view does to the scene that can be checked without a graphics card.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { MoverList } from '../../src/render/post';
import { addMover, alwaysAnswer, scrap } from '../../src/render/view';
import { World } from '../../src/sim/world';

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

describe('what a thing that moves is cut off from', () => {
  // The steepest of a few courses, going up and going down, whichever way they face.
  const steep = [5, 31, 43].flatMap((seed) => {
    const { track } = new World({ seed });
    const climb = (s: number): number => track.sampleAt(s + 5).y - track.sampleAt(s - 5).y;
    const spots = Array.from({ length: 300 }, (_, i) => 200 + i * 20).filter((s) => Math.abs(track.sampleAt(s).curvature) < 0.004);
    spots.sort((a, b) => climb(a) - climb(b));
    return [spots[0]!, spots.at(-1)!].map((s) => ({ track, s, climb: climb(s) / 10 }));
  });
  /** Whether the shader would take this for part of it. */
  const carried = (list: MoverList, at: THREE.Vector3): boolean => {
    const off = at.clone().sub(new THREE.Vector3().copy(list.at[0]!));
    const road = list.road[0]!;
    return off.length() < list.at[0]!.w && off.y - (road.x * off.x + road.y * off.z) > -road.z;
  };

  it('is the road, however it has come to rest', () => {
    expect(Math.max(...steep.map(({ climb }) => Math.abs(climb)))).toBeGreaterThan(0.04);
    for (const { track, s } of steep) {
      // Where the race has it, knocked on up the road from there, and on its roof.
      for (const [along, up] of [[0, 0], [6, 0], [-6, 0], [2, 1.4]] as const) {
        const spot = track.toWorld(s + along, 2);
        const list = new MoverList();
        list.begin();
        addMover(list, 1, new THREE.Vector3(spot.x, spot.y + up, spot.z), 1.2, 4, track, s);
        for (const ds of [-2, -1, 0, 1, 2]) {
          const p = track.toWorld(s + along + ds, 2.4);
          expect(carried(list, new THREE.Vector3(p.x, p.y, p.z)), 'the road').toBe(false);
          expect(carried(list, new THREE.Vector3(p.x, p.y + 0.06, p.z)), 'what stands on it').toBe(true);
        }
      }
    }
  });

  it('is its own feet, on a verge below the road', () => {
    const { track, s } = steep[0]!;
    const p = track.toWorld(s, 14);
    const list = new MoverList();
    list.begin();
    addMover(list, 1, new THREE.Vector3(p.x, p.y - 0.8, p.z), 0.95, 1.5, track, s);
    expect(carried(list, new THREE.Vector3(p.x, p.y - 0.75, p.z))).toBe(true);
  });
});

describe('a card that has been taken away', () => {
  it('still answers when three asks what was the matter with a shader', () => {
    // It says null, which three takes for words, and falls over in the middle of drawing.
    let gone = false;
    const said = (_: object): string => (gone ? null as unknown as string : 'ERROR: 0:1');
    const gl = { getProgramInfoLog: said, getShaderInfoLog: said };
    alwaysAnswer(gl);
    expect([gl.getProgramInfoLog({}), gl.getShaderInfoLog({})]).toEqual(['ERROR: 0:1', 'ERROR: 0:1']);
    gone = true;
    expect([gl.getProgramInfoLog({}), gl.getShaderInfoLog({})]).toEqual(['', '']);
  });
});
