// Real trees, photographed from all round.
//
// Each is a scan of an actual tree, a few hundred thousand to four million
// triangles of it, photographed from twelve sides by tools/bake. What is drawn
// is one flat card that turns to face you and shows the side you would be
// looking at. The photographs say which way every leaf faces as well as what
// colour it is, so the game's own sun lights them. A whole wood is two triangles
// a tree.

import * as THREE from 'three';
import { makeNoise } from '../sim/noise';
import type { Rng } from '../sim/types';
import type { TreeSpecies } from './foliage';
import { matte } from './matte';
import { HASTY } from './download';
import { loadParts, loadPicture } from './packing';
import sizes from './plants.json';

/** How much of the height of its frame each plant fills. */
export const PLANTS: Record<string, number> = sizes;

interface Variant {
  plant: string;
  /** Multiplies the photograph, for the same tree in another season. */
  tint: [number, number, number];
  /** Height against the tree the simulation planted: bushes are not trees. */
  tall: number;
}

const leaf = (plant: string, tint: [number, number, number] = [1, 1, 1], tall = 1): Variant => ({ plant, tint, tall });
const AUTUMN: [number, number, number] = [2.3, 1.05, 0.5];
const GOLD: [number, number, number] = [1.95, 1.35, 0.55];

export const SPECIES: Record<TreeSpecies, Variant[]> = {
  conifer: [leaf('fir_a', [0.72, 0.92, 0.78]), leaf('fir_b', [0.75, 0.95, 0.8]), leaf('fir_c', [0.72, 0.92, 0.75]), leaf('fir_a', [0.62, 0.85, 0.85])],
  broadleaf: [leaf('jacaranda', [0.68, 0.94, 0.7], 0.95), leaf('small_tree', [0.72, 0.95, 0.65], 0.85)],
  oak: [leaf('island_a', [0.68, 0.92, 0.66], 0.85), leaf('jacaranda', [0.78, 0.98, 0.66])],
  maple: [leaf('island_a', AUTUMN, 0.85), leaf('jacaranda', GOLD, 0.9), leaf('island_b', AUTUMN, 0.6)],
  jungle: [leaf('jacaranda', [0.6, 0.98, 0.68], 1.1), leaf('small_tree', [0.6, 1, 0.66]), leaf('island_b', [0.6, 0.98, 0.7], 0.75)],
  bush: [leaf('bush_a', [1.05, 1.55, 0.95], 0.24), leaf('bush_b', [1.05, 1.55, 0.95], 0.2), leaf('bush_c', [0.55, 0.8, 0.55], 0.22)],
};

export interface PlantPictures {
  /** Colour, with the shade inside the crown already in it. */
  colour: THREE.Texture;
  /** Red and green, which way it faces. */
  facing: THREE.Texture;
  /**
   * Whether it is there. The blue of `facing`, unless that has been packed: it is
   * too particular to share a block with the other two, and comes back as the red
   * of a picture of its own.
   */
  outline: THREE.Texture;
}

export type PlantLibrary = Map<string, PlantPictures>;

/** What a species can be, out of the plants there are pictures of. */
export const variantsIn = (library: ReadonlyMap<string, unknown>, species: TreeSpecies): Variant[] =>
  SPECIES[species].filter((v) => library.has(v.plant));

/**
 * Every plant that arrives. One that does not is left out, and others of its
 * species stand where it would have; if that leaves a species with nothing, null,
 * and the woods are drawn ones instead.
 */
export async function loadPlants(renderer: THREE.WebGLRenderer): Promise<PlantLibrary | null> {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const names = new Set(Object.values(SPECIES).flat().map((v) => v.plant));
  const library: PlantLibrary = new Map();
  await Promise.all([...names].map(async (name) => {
    const [colour, parts] = await Promise.allSettled([
      loadPicture(`/plants/${name}_c.webp`, 'colour', { anisotropy }, HASTY),
      loadParts(`/plants/${name}_n.webp`, ['pair', 'cutout'], { anisotropy }, HASTY),
    ]);
    if (colour.status === 'fulfilled' && parts.status === 'fulfilled') {
      const [facing, outline] = parts.value;
      library.set(name, { colour: colour.value, facing: facing!, outline: outline! });
      return;
    }
    console.warn(`[motorush] no ${name} in the woods today`, colour, parts);
    if (colour.status === 'fulfilled') colour.value.dispose();
    if (parts.status === 'fulfilled') for (const t of parts.value) t.dispose();
  }));
  const bare = (Object.keys(SPECIES) as TreeSpecies[]).filter((s) => !variantsIn(library, s).length);
  if (!bare.length) return library;
  console.warn(`[motorush] no photographs of any ${bare.join(' or ')}, so the trees are drawn ones`);
  for (const pictures of library.values()) for (const t of Object.values(pictures) as THREE.Texture[]) t.dispose();
  return null;
}

/** Has to match tools/bake/bake.html. */
const VIEWS = 12;
const COLS = 4;
const ROWS = 3;

/** One metre square, standing on its root. */
export const cardGeometry = (): THREE.BufferGeometry => {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.translate(0, 0.5, 0);
  return geo;
};

/** Metres across a spray of leaves, the most of a tree that ever changes at once. */
const CLUMP = 0.45;

const DECLARE = `
varying vec2 vNear;
varying vec2 vNext;
varying float vBetween;
varying vec3 vRight;
varying vec3 vToEye;
varying float vRise;
varying vec2 vClump;
`;

// Turned about its own root to face whoever is looking - which, while shadows
// are being drawn, is the sun.
const PLACE = `
vec4 rootAt = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
vec2 stretch = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
vec3 toEye = cameraPosition - rootAt.xyz;
toEye.y = 0.0;
toEye = normalize(toEye);
vec3 right = vec3(toEye.z, 0.0, -toEye.x);
vec3 transformed = rootAt.xyz + right * position.x * stretch.x + vec3(0.0, position.y * stretch.y, 0.0);
vec3 own = instanceMatrix[2].xyz;
float turned = (atan(toEye.x, toEye.z) - atan(own.x, own.z)) / 6.2831853 * ${VIEWS}.0;
turned = mod(turned, ${VIEWS}.0);
float side = floor(turned);
vBetween = turned - side;
vec2 inFrame = vec2(position.x + 0.5, position.y);
#define FRAME(n) ((vec2(mod(n, ${COLS}.0), ${ROWS - 1}.0 - floor(n / ${COLS}.0)) + inFrame) / vec2(${COLS}.0, ${ROWS}.0))
vNear = FRAME(side);
vNext = FRAME(mod(side + 1.0, ${VIEWS}.0));
vRight = right;
vToEye = toEye;
vRise = position.y;
vClump = position.xy * stretch / ${CLUMP.toFixed(2)};
`;

// The world position is worked out above, so three must not apply the instance
// matrix a second time.
const PROJECT = `
vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
gl_Position = projectionMatrix * mvPosition;
`;

// Between two photographs, some of the tree is one and some the other. Fading
// between them shows two trees at once, and choosing pixel by pixel draws the
// nearest ones through a printer's screen. So it goes over a spray of leaves at a
// time, each in its own moment and in its own place on the tree.
const CUT_OUT = `
vec2 cardUv = vNear;
if (vBetween > 0.62) cardUv = vNext;
else if (vBetween > 0.38) {
  vec2 cell = floor(vClump), within = vClump - cell;
  within *= within * (3.0 - 2.0 * within);
  vec4 dice = fract(sin(vec4(0.0, 127.1, 311.7, 438.8) + dot(cell, vec2(127.1, 311.7))) * 43758.5453);
  float spray = mix(mix(dice.x, dice.y, within.x), mix(dice.z, dice.w, within.x), within.y);
  // A trunk is somewhere else in the next one, so it goes in one piece.
  spray = mix(0.5, spray, smoothstep(0.25, 0.5, vRise));
  if (spray < (vBetween - 0.38) / 0.24) cardUv = vNext;
}
vec2 across = dFdx(vNear) * vec2(textureSize(outlineMap, 0));
vec2 downward = dFdy(vNear) * vec2(textureSize(outlineMap, 0));
float shrunk = max(0.0, 0.5 * log2(max(dot(across, across), dot(downward, downward))));
// The picture above this one on the sheet has its trunk along the shared edge,
// and in a shrunken copy that leaks over.
if (vRise > 1.0 - 0.0035 * exp2(shrunk)) discard;
float there = textureGrad(outlineMap, cardUv, dFdx(vNear), dFdy(vNear)).OUTLINE;
// Shrunken copies fade at the edges; thicken them so far-off trees keep leaves.
// A trace is not a leaf, though: thickened, it is a speck in the sky.
if (there < 0.17 || there * (1.0 + shrunk * 0.22) < 0.42) discard;
`;

export function cardMaterials({ colour, facing, outline }: PlantPictures): {
  surface: THREE.MeshStandardMaterial;
  shadow: THREE.MeshDepthMaterial;
} {
  // Which channel of its picture the outline is in: see PlantPictures.
  const defines = { OUTLINE: outline === facing ? 'b' : 'r' };
  const surface = matte(new THREE.MeshStandardMaterial({ map: colour, roughness: 0.9, metalness: 0 }));
  surface.defines = { ...surface.defines, ...defines };
  surface.onBeforeCompile = (shader) => {
    shader.uniforms.facingMap = { value: facing };
    shader.uniforms.outlineMap = { value: outline };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${DECLARE}`)
      .replace('#include <begin_vertex>', PLACE)
      .replace('#include <project_vertex>', PROJECT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${DECLARE}\nuniform sampler2D facingMap;\nuniform sampler2D outlineMap;`)
      .replace('#include <map_fragment>', `${CUT_OUT}
vec2 lean = textureGrad(facingMap, cardUv, dFdx(vNear), dFdy(vNear)).xy * 2.0 - 1.0;
diffuseColor.rgb *= textureGrad(map, cardUv, dFdx(vNear), dFdy(vNear)).rgb * 2.1;`)
      .replace('#include <normal_fragment_begin>', `
vec3 leafFacing = vRight * lean.x + vec3(0.0, lean.y, 0.0) + vToEye * sqrt(max(0.05, 1.0 - dot(lean, lean)));
vec3 normal = normalize((viewMatrix * vec4(leafFacing, 0.0)).xyz);
vec3 nonPerturbedNormal = normal;`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
  // The sun coming through: strongest looking toward it, and at the thin edges
  // of the crown, which the photograph shows as its brightest leaves.
  vec3 toSun = directionalLights[0].direction;
  float ahead = saturate(dot(geometryViewDir, -toSun));
  float thin = smoothstep(0.02, 0.16, dot(diffuseColor.rgb, vec3(0.33)));
  float leafGlow = (0.55 * saturate(0.45 - dot(normal, toSun)) + 1.3 * ahead * ahead * ahead) * thin;
  reflectedLight.directDiffuse += leafGlow * diffuseColor.rgb * vec3(1.35, 1.5, 0.5) * directionalLights[0].color * RECIPROCAL_PI;
#endif`);
  };

  const shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shadow.defines = defines;
  shadow.onBeforeCompile = (shader) => {
    shader.uniforms.outlineMap = { value: outline };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${DECLARE}`)
      .replace('#include <begin_vertex>', PLACE)
      .replace('#include <project_vertex>', PROJECT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${DECLARE}\nuniform sampler2D outlineMap;`)
      .replace('#include <map_fragment>', CUT_OUT);
  };
  return { surface, shadow };
}

// ------------------------------------------------------------------ forest

export interface ForestTree {
  s: number;
  lateral: number;
  height: number;
  rot: number;
  species: TreeSpecies;
  /** Which of the species' variants, 0..1. */
  pick: number;
  tint: number;
}

/** Trees per hundred metres of road, each side, where a wood is thickest. */
const WOODS: Record<string, { trees: number; species: TreeSpecies[]; height: [number, number] }> = {
  country: { trees: 52, species: ['conifer', 'broadleaf', 'oak', 'oak', 'maple', 'broadleaf'], height: [9, 19] },
  hills: { trees: 95, species: ['conifer', 'conifer', 'conifer', 'broadleaf'], height: [11, 24] },
  mountain: { trees: 85, species: ['conifer'], height: [9, 20] },
  jungle: { trees: 130, species: ['jungle'], height: [12, 26] },
  village: { trees: 26, species: ['oak', 'maple', 'broadleaf'], height: [8, 15] },
  coast: { trees: 24, species: ['broadleaf', 'oak'], height: [7, 14] },
  paddy: { trees: 3, species: ['broadleaf', 'bush'], height: [7, 13] },
};

/**
 * The woods on the land behind the roadside trees.
 *
 * The simulation plants what a rider can hit. This starts forty metres out,
 * where nobody can get to, so it is scenery and nothing has to agree on it.
 */
export function forest(
  rng: Rng,
  { from, to, kindAt, keep }: {
    from: number;
    to: number;
    kindAt(s: number): string;
    keep(s: number, lateral: number): boolean;
  },
): ForestTree[] {
  const woods = makeNoise(rng.int(0, 0x7fffffff));
  const out: ForestTree[] = [];
  for (let s = from; s < to; s += 10) {
    const kind = WOODS[kindAt(s)];
    if (!kind) continue;
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < kind.trees * 0.2; i++) {
        const at = s + rng() * 10;
        const lateral = side * rng.range(41, 235);
        const tree: ForestTree = {
          s: at, lateral,
          height: rng.range(kind.height[0], kind.height[1]),
          rot: rng() * Math.PI * 2,
          species: rng.pick(kind.species),
          pick: rng(),
          tint: rng.range(0.75, 1.15),
        };
        const thick = 0.5 + woods.at(at / 105, lateral / 120) * 1.5;
        if (rng() < thick && keep(at, lateral)) out.push(tree);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- planting

export interface PlantSpot {
  at: THREE.Vector3;
  height: number;
  rot: number;
  species: TreeSpecies;
  /** Which of the species' variants, 0..1. */
  pick: number;
  tint: number;
}

/** One mesh for each photographed plant, holding every copy of it. */
export function plantTrees(
  library: PlantLibrary, spots: readonly PlantSpot[],
): { meshes: THREE.InstancedMesh[]; dispose(): void } {
  const byPlant = new Map<string, { spot: PlantSpot; variant: Variant }[]>();
  const known = new Map((Object.keys(SPECIES) as TreeSpecies[]).map((s) => [s, variantsIn(library, s)]));
  for (const spot of spots) {
    const variants = known.get(spot.species)!;
    const variant = variants[Math.min(variants.length - 1, Math.floor(spot.pick * variants.length))]!;
    const list = byPlant.get(variant.plant) ?? [];
    list.push({ spot, variant });
    byPlant.set(variant.plant, list);
  }

  const card = cardGeometry();
  const disposables: { dispose(): void }[] = [card];
  const meshes: THREE.InstancedMesh[] = [];
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const size = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const colour = new THREE.Color();
  for (const [plant, list] of byPlant) {
    const { surface, shadow } = cardMaterials(library.get(plant)!);
    disposables.push(surface, shadow);
    const mesh = new THREE.InstancedMesh(card, surface, list.length);
    mesh.customDepthMaterial = shadow;
    mesh.castShadow = true;
    list.forEach(({ spot, variant }, i) => {
      // The frame is square and the plant does not fill it.
      const frame = (spot.height * variant.tall) / PLANTS[plant]!;
      size.set(frame, frame, 1);
      matrix.compose(spot.at, turn.setFromAxisAngle(up, spot.rot), size);
      mesh.setMatrixAt(i, matrix);
      const [r, g, b] = variant.tint;
      mesh.setColorAt(i, colour.setRGB(r * spot.tint, g * spot.tint, b * spot.tint));
    });
    meshes.push(mesh);
  }
  return {
    meshes,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
