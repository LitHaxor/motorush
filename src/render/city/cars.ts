// The cars nobody is racing: parked at the kerb, queueing in a side street,
// crossing at the far end of one. The same models as the traffic, but drawn all
// of a kind at once, with a rougher cut for further off.
//
// `loadCars` is the only place that knows where they come from. It wants, for
// each kind, a shape or two with one material each, and the front at -z.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ModelLibrary } from '../models';
import { coarser, copies, ShadowCount, SHADOWS_WITHIN, simplifierReady } from './coarse';
import type { GlowField } from './glow';
import { GLOW_GLSL } from './glow';

export type CarName = 'sedan' | 'suv' | 'hatch' | 'hatch_small' | 'pickup' | 'van' | 'truck' | 'bus' | 'police';

export interface CarKind {
  parts: CarPart[];
}

interface CarPart {
  geometry: THREE.BufferGeometry;
  /** A rougher cut, for further up the street. */
  coarse: THREE.BufferGeometry | null;
  material: THREE.MeshStandardMaterial;
  paints: boolean;
}

export interface CarKit {
  kinds: Map<CarName, CarKind>;
  dispose(): void;
}

/**
 * The race's own traffic, parked. Whatever did not load is not parked: an empty
 * bay is a better street than a box in it.
 */
export async function loadCars(models: Promise<ModelLibrary>): Promise<CarKit> {
  const kinds = new Map<CarName, CarKind>();
  const [library] = await Promise.all([models, simplifierReady()]);
  const ours: THREE.BufferGeometry[] = [];
  const own = <T extends THREE.BufferGeometry | null>(geometry: T): T => {
    if (geometry) ours.push(geometry);
    return geometry;
  };
  for (const [name, { model: { meshes } }] of library.cars) {
    const parts: CarPart[] = [];
    // Traffic draws its paint apart from the rest of the body, to put a lacquer on
    // it. Nobody is close enough to a parked car, for long enough, to be worth a
    // second draw of each.
    const body = ['near', 'paint', 'rest'].flatMap((part) => meshes.get(part) ?? []);
    if (body[0]) {
      const geometry = body.length > 1 ? own(mergeGeometries(body.map((m) => m.geometry))) : body[0].geometry;
      const material = body[0].material as THREE.MeshStandardMaterial;
      if (geometry) parts.push({ geometry, coarse: meshes.get('far')?.geometry ?? own(coarser(geometry, 1500, 0.05)), material, paints: true });
    }
    const glass = meshes.get('glass');
    if (glass) {
      parts.push({
        geometry: glass.geometry, coarse: own(coarser(glass.geometry, 60, 0.05)),
        material: glass.material as THREE.MeshStandardMaterial, paints: false,
      });
    }
    if (parts.length) kinds.set(name as CarName, { parts });
  }
  return {
    kinds,
    dispose() {
      // Everything else in there is the traffic's.
      for (const geometry of ours) geometry.dispose();
    },
  };
}

/** What its lights are doing. */
export const LAMPS = { off: 0, parked: 1, hazards: 2, driving: 3, braking: 4 } as const;

export interface TownCar {
  name: CarName;
  x: number;
  y: number;
  z: number;
  /** The way it points: 0 is along -z, as the road's heading is. */
  yaw: number;
  colour: readonly [number, number, number];
  lamps: number;
  /** How far it has rolled, in metres. */
  rolled: number;
}

function dress(source: THREE.MeshStandardMaterial, paints: boolean, glow: GlowField, clock: { value: number }, night: { value: number }): THREE.MeshStandardMaterial {
  const material = source.clone();
  if (!paints) return material;
  const lamped = { value: 1 };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow.uniforms, { clock, nightLevel: night, lamped });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float _lamp;
attribute vec2 _axle;
attribute vec2 running;
flat varying float vState;
flat varying float vLampKind;
varying float vSide;
varying vec3 vAt;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
float wheelTurn = _axle.x > 0.0 ? running.y / _axle.x : 0.0;
mat2 wheelSpin = mat2(cos(wheelTurn), -sin(wheelTurn), sin(wheelTurn), cos(wheelTurn));
objectNormal.yz = wheelSpin * objectNormal.yz;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed.yz = wheelSpin * (transformed.yz - _axle) + _axle;
vState = running.x;
vLampKind = _lamp;
vSide = position.x;
vAt = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    // The red of the roughness picture is how much of a point is paint.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float clock;
uniform float nightLevel;
flat varying float vState;
flat varying float vLampKind;
varying float vSide;
varying vec3 vAt;
${GLOW_GLSL}`)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
#ifdef USE_COLOR
  diffuseColor.rgb *= mix(vec3(1.0), vColor, texelRoughness.r);
#endif`)
      .replace('#include <emissivemap_fragment>', `
int lampKind = int(vLampKind + 0.5);
int state = int(vState + 0.5);
totalEmissiveRadiance = vec3(0.0);
if (state > 0 && lampKind > 0) {
  float flash = step(0.5, fract(clock * 1.4 + vAt.x * 0.013));
  float dusk = 0.15 + 0.85 * nightLevel;
  if (lampKind == 1) {
    totalEmissiveRadiance = vec3(1.0, 0.92, 0.78) * (0.2 + diffuseColor.rgb) * (state >= 3 ? 7.0 : 0.9) * dusk;
    if (state == 2) totalEmissiveRadiance = vec3(1.0, 0.42, 0.04) * 5.0 * flash * step(0.42, abs(vSide));
  } else if (lampKind == 2) {
    totalEmissiveRadiance = vec3(1.0, 0.05, 0.02) * (0.2 + diffuseColor.r) * (state == 4 ? 5.0 : state == 3 ? 1.8 : 0.7) * dusk;
    if (state == 2) totalEmissiveRadiance = vec3(1.0, 0.36, 0.03) * 5.0 * flash;
  }
}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, inverseTransformDirection(normal, viewMatrix));`);
  };
  material.customProgramCacheKey = () => 'town-car';
  return material;
}

const REACH = 330;
/** Whole up to here, rough from here on. */
const ROUGH_FROM = 36;
const COPIES = 48;

interface Row {
  meshes: THREE.InstancedMesh[];
  paints: boolean[];
  shadows: ShadowCount[];
  running: THREE.InstancedBufferAttribute;
  count: number;
  /** How many of them are near enough for their shadow to matter. */
  near: number;
  made: THREE.BufferGeometry[];
}

/** Draws whichever cars are near, a kind at a time. */
export class CarPark {
  readonly group = new THREE.Group();
  readonly parked: TownCar[] = [];
  private readonly rows = new Map<CarName, [Row, Row]>();
  private readonly dressed = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private readonly matrix = new THREE.Matrix4();
  /** Every car near enough to draw, and how far off: nearest first. */
  private readonly seen: TownCar[] = [];
  private readonly gaps = new Map<TownCar, number>();
  private readonly nearest = (a: TownCar, b: TownCar): number => this.gaps.get(a)! - this.gaps.get(b)!;

  constructor(private readonly kit: CarKit, private readonly glow: GlowField, private readonly clock: { value: number }, private readonly night: { value: number }) {
    this.group.name = 'town-cars';
  }

  /** Make ready for these, before there is a race on. */
  finish(moving: Iterable<TownCar>): void {
    for (const car of this.parked) this.rowsOf(car.name);
    for (const car of moving) this.rowsOf(car.name);
  }

  private rowsOf(name: CarName): [Row, Row] | null {
    const found = this.rows.get(name);
    if (found) return found;
    const kind = this.kit.kinds.get(name);
    if (!kind) return null;
    const row = (rough: boolean): Row => {
      const running = new THREE.InstancedBufferAttribute(new Float32Array(COPIES * 2), 2);
      running.setUsage(THREE.DynamicDrawUsage);
      const made: THREE.BufferGeometry[] = [];
      const meshes = kind.parts.map(({ geometry, coarse, material, paints }) => {
        const from = (rough && coarse) || geometry;
        const own = new THREE.BufferGeometry();
        for (const [key, a] of Object.entries(from.attributes)) own.setAttribute(key, a);
        own.setIndex(from.index);
        own.setAttribute('running', running);
        made.push(own);
        let wearing = this.dressed.get(material);
        if (!wearing) {
          wearing = dress(material, paints, this.glow, this.clock, this.night);
          this.dressed.set(material, wearing);
        }
        const mesh = copies(own, wearing, COPIES, true);
        mesh.castShadow = paints || kind.parts.length === 1;
        this.group.add(mesh);
        return mesh;
      });
      return { meshes, paints: kind.parts.map((p) => p.paints), shadows: meshes.map((m) => new ShadowCount(m)), running, count: 0, near: 0, made };
    };
    const both: [Row, Row] = [row(false), row(true)];
    this.rows.set(name, both);
    return both;
  }

  private look(car: TownCar, eye: THREE.Vector3, fx: number, fz: number): void {
    const dx = car.x - eye.x;
    const dz = car.z - eye.z;
    const gap = Math.sqrt(dx * dx + dz * dz);
    if (gap > REACH || dx * fx + dz * fz < -12) return;
    this.seen.push(car);
    this.gaps.set(car, gap);
  }

  update(camera: THREE.Camera, moving: readonly TownCar[]): void {
    for (const both of this.rows.values()) for (const row of both) row.count = row.near = 0;
    const eye = camera.position;
    const e = camera.matrixWorld.elements;
    const { seen } = this;
    seen.length = 0;
    for (const car of this.parked) this.look(car, eye, -e[8]!, -e[10]!);
    for (const car of moving) this.look(car, eye, -e[8]!, -e[10]!);
    // Nearest first: if there is not room for all of them it is the far ones
    // that go, and the shadows only want the front of the list.
    seen.sort(this.nearest);
    for (const car of seen) {
      const gap = this.gaps.get(car)!;
      const row = this.rows.get(car.name)?.[gap < ROUGH_FROM ? 0 : 1];
      if (!row || row.count >= COPIES) continue;
      const i = row.count++;
      if (gap < SHADOWS_WITHIN) row.near = row.count;
      const c = Math.cos(car.yaw);
      const s = Math.sin(car.yaw);
      this.matrix.set(c, 0, s, car.x, 0, 1, 0, car.y, -s, 0, c, car.z, 0, 0, 0, 1);
      for (let part = 0; part < row.meshes.length; part++) {
        const mesh = row.meshes[part]!;
        this.matrix.toArray(mesh.instanceMatrix.array, i * 16);
        if (row.paints[part]) mesh.instanceColor!.setXYZ(i, car.colour[0], car.colour[1], car.colour[2]);
      }
      row.running.setXY(i, car.lamps, car.rolled);
    }
    for (const both of this.rows.values()) {
      for (const { meshes, shadows, running, count, near } of both) {
        for (let i = 0; i < meshes.length; i++) {
          const mesh = meshes[i]!;
          mesh.count = count;
          mesh.visible = count > 0;
          shadows[i]!.near = near;
          if (!count) continue;
          mesh.instanceMatrix.needsUpdate = true;
          mesh.instanceColor!.needsUpdate = true;
        }
        if (count) running.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const both of this.rows.values()) {
      for (const { meshes, made } of both) {
        // The corners belong to the kit; only the list of copies is ours.
        for (const g of made) {
          for (const key of Object.keys(g.attributes)) if (key !== 'running') g.deleteAttribute(key);
          g.setIndex(null);
          g.dispose();
        }
        for (const m of meshes) m.dispose();
      }
    }
    for (const m of this.dressed.values()) m.dispose();
  }
}
