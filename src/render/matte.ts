// Light for things with no shine to them.
//
// Three lights every standard material as though it might be polished: how each
// lamp glances off it, and what of the sky it mirrors. On grass and leaves none of
// that can be seen, and there are a million triangles of them, most smaller than a
// dot of the picture, so it was the dearest thing on the road.
//
// What is left is all there is to see: the sun and its shadows, the light of the
// sky, and every lamp.

import * as THREE from 'three';

const MATTE = /* glsl */ `
#ifdef MATTE
void RE_Direct_Matte( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	reflectedLight.directDiffuse += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * BRDF_Lambert( material.diffuseColor );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Matte
#undef RE_IndirectDiffuse
#define RE_IndirectDiffuse( irr, at, facing, toEye, coat, look, lit ) lit.indirectDiffuse += ( irr + iblIrradiance ) * BRDF_Lambert( look.diffuseColor )
#undef RE_IndirectSpecular
#endif
`;

/** Three's physical lighting with a plain sort in it for whoever asks. */
export const withMatte = (chunk: string): string => (chunk.includes('RE_Direct_Matte') ? chunk : chunk + MATTE);

/** Has to happen before the first material is compiled. */
export function installMatte(): void {
  THREE.ShaderChunk.lights_physical_pars_fragment = withMatte(THREE.ShaderChunk.lights_physical_pars_fragment);
}

/** Light this without any shine. */
export function matte<T extends THREE.MeshStandardMaterial>(material: T): T {
  material.defines = { ...material.defines, MATTE: '' };
  return material;
}
