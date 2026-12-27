import { afterEach, describe, it, expect } from 'vitest';
import * as THREE from 'three';
import type { BikeRig } from '../../src/render/bikemesh';
import { Exhausts, HOT_SPOTS, type Bang } from '../../src/render/exhaust';
import { FLAMES, SHINE } from '../../src/render/headlamps';
import { ParticleField } from '../../src/render/particles';
import { World } from '../../src/sim/world';
import type { Racer } from '../../src/sim/types';

const DT = 1 / 60;

/** Ten bikes with two pipes each, nose to tail in front of the camera. */
function field() {
  const world = new World({ seed: 4 });
  world.state = 'racing';
  world.spawnCop();
  const extra = { ...world.racers[1]!, id: 50 } as Racer;
  world.racers.push(extra);
  const bikes = new Map<number, BikeRig>();
  world.field.forEach((r, i) => {
    const root = new THREE.Group();
    const chassis = new THREE.Group();
    root.add(chassis);
    root.position.set(0, 0, -i * 4);
    r.speed = 60;
    r.state = 'ride';
    r.s = 300 + i * 4;
    bikes.set(r.id, {
      root, chassis, exhausts: [new THREE.Vector3(-0.2, 0.5, 0.8), new THREE.Vector3(0.2, 0.5, 0.8)],
    } as unknown as BikeRig);
  });
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.3, 5000);
  camera.position.set(0, 2, 5);
  const exhausts = new Exhausts();
  const particles = new ParticleField();
  let time = 0;
  const run = (seconds: number, lit: (r: Racer) => boolean, throttle = 1): void => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      for (const r of world.field) r.firing = lit(r);
      exhausts.update(DT, (time += DT), world, bikes, camera, throttle, particles);
    }
  };
  return { world, bikes, camera, exhausts, run };
}

/** What would be handed to the graphics card, one mesh to a draw. */
function meshes(exhausts: Exhausts): (THREE.Mesh & { count?: number })[] {
  const found: THREE.Mesh[] = [];
  const { fire } = exhausts as unknown as { fire: THREE.Scene };
  for (const root of [exhausts.group, fire]) {
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh) found.push(o as THREE.Mesh); });
  }
  return found;
}
const shining = (): THREE.Vector4[] => SHINE.flame.filter((f) => f.w > 0);

afterEach(() => { for (const f of SHINE.flame) f.w = 0; });

describe('a whole field with it lit', () => {
  it('is three draws and no lights, however many bikes there are', () => {
    const { world, exhausts, run } = field();
    expect(world.field).toHaveLength(10);
    run(0.5, () => true);
    const drawn = meshes(exhausts);
    expect(drawn).toHaveLength(3);
    expect(Math.max(...drawn.map((m) => m.count ?? 0))).toBe(20);
    let lights = 0;
    exhausts.group.traverse((o) => { if ((o as THREE.Light).isLight) lights++; });
    expect(lights).toBe(0);
  });

  it('never makes anything new, nor swaps one buffer for a bigger one', () => {
    const { exhausts, run } = field();
    const parts = (): unknown[] => meshes(exhausts).flatMap((m) => [
      m, m.geometry, m.material, ...Object.values(m.geometry.attributes), (m as THREE.InstancedMesh).instanceMatrix,
    ]);
    const before = parts();
    // Everybody on and off it together, which is more bangs than there is room for.
    for (let i = 0; i < 12; i++) run(0.2, () => i % 2 === 0, i % 2);
    const after = parts();
    expect(after).toHaveLength(before.length);
    after.forEach((part, i) => expect(part).toBe(before[i]));
  });

  it('lights the road from the nearest few, yours first', () => {
    const { bikes, world, exhausts, run } = field();
    run(0.5, () => true);
    expect(shining()).toHaveLength(FLAMES);
    const mine = bikes.get(world.localRacer.id)!.root.position;
    expect(Math.abs(SHINE.flame[0]!.z - mine.z)).toBeLessThan(2.5);
    for (let i = 2; i < FLAMES; i++) expect(SHINE.flame[i]!.z).toBeLessThan(SHINE.flame[i - 1]!.z);
    expect(exhausts.heat.count).toBeLessThanOrEqual(HOT_SPOTS);
  });

  it('goes dark once it is let go and has finished spitting', () => {
    const { exhausts, run } = field();
    run(1, () => true);
    run(12, () => false);
    expect(shining()).toHaveLength(0);
    expect(meshes(exhausts).map((m) => m.count ?? (m.geometry as THREE.InstancedBufferGeometry).instanceCount))
      // The metal is held at one until something has been drawn; see `draw`.
      .toEqual([1, 0, 0]);
  });
});

describe('what is heard', () => {
  it('is told once, with how far off it was', () => {
    const { world, exhausts, run } = field();
    run(DT, () => true);
    const heard: Bang[] = [];
    exhausts.hear((bang) => heard.push({ ...bang }));
    expect(heard).toHaveLength(world.field.length);
    expect(heard[0]!.distance).toBe(0);
    expect(heard.at(-1)!.distance).toBeGreaterThan(20);
    exhausts.hear(() => { throw new Error('heard twice'); });
  });

  it('is forgotten with the race it was in', () => {
    const { exhausts, run } = field();
    run(0.3, () => true);
    exhausts.reset();
    exhausts.hear(() => { throw new Error('from the last race'); });
    expect(shining()).toHaveLength(0);
  });
});
