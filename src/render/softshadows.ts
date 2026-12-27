// Shadows that are sharp where a thing touches the ground and soft where it is
// far above it, which is how anything lit by a sun with some width to it looks.
//
// Three's own soft filter blurs every shadow by the same two texels, so a tyre
// and a treetop ten metres up have the same hard edge. This reads the map the
// same number of times and spends the first few finding out how far away the
// thing casting the shadow is.

import * as THREE from 'three';

export const SHADOW = {
  /** Reads spent looking for what is in the way... */
  search: 5,
  /** ...and then on the blur. Three's own filter takes sixteen in all. */
  taps: 11,
  /** Metres of blur per metre of distance. The real sun's is about 0.01. */
  spread: 0.055,
  /** Half the width of the ground covered, in metres. */
  reach: 62,
  near: 1,
  far: 240,
  size: 2048,
};

/** Turns depth in the shadow map into width on it. Goes in `shadow.radius`. */
export const penumbraScale = (camera: THREE.OrthographicCamera): number =>
  ((camera.far - camera.near) * SHADOW.spread) / (camera.right - camera.left);

/** So many points spread evenly over a disc, as a constant for the shader. */
const spiral = (name: string, count: number): string => {
  const points = Array.from({ length: count }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / count);
    const a = i * 2.3999632;
    return `vec2( ${(Math.cos(a) * r).toFixed(6)}, ${(Math.sin(a) * r).toFixed(6)} )`;
  });
  return `const vec2 ${name}[ ${count} ] = vec2[]( ${points.join(', ')} );\n`;
};

/** Nobody can tell whether the shadow across a leaf is grainy: it gets a third. */
const COARSER = `
#ifdef MATTE
	#define SHADOW_STEP 3
#else
	#define SHADOW_STEP 1
#endif
`;

const SPIRALS = spiral('SEARCH_SPIRAL', SHADOW.search) + spiral('BLUR_SPIRAL', SHADOW.taps);

const FILTER = `
			// A different turn of the same spiral at every pixel, so what would be
			// rings round the edge is a fine grain instead.
			float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			mat2 turned = mat2( cos( turn ), sin( turn ), - sin( turn ), cos( turn ) );
			float widest = 14.0 / shadowMapSize.x;
			float blockerDepth = 0.0;
			float blockers = 0.0;
			for ( int i = 0; i < ${SHADOW.search}; i += SHADOW_STEP ) {
				float depth = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + turned * SEARCH_SPIRAL[ i ] * widest ) );
				float hit = step( depth, shadowCoord.z );
				blockerDepth += depth * hit;
				blockers += hit;
			}
			if ( blockers > 0.0 ) {
				float gap = max( 0.0, shadowCoord.z - blockerDepth / blockers );
				float blur = clamp( gap * shadowRadius, 0.9 / shadowMapSize.x, widest );
				float lit = 0.0;
				for ( int i = 0; i < ${SHADOW.taps}; i += SHADOW_STEP ) {
					lit += texture2DCompare( shadowMap, shadowCoord.xy + turned * BLUR_SPIRAL[ i ] * blur, shadowCoord.z );
				}
				shadow = lit / ceil( ${SHADOW.taps}.0 / float( SHADOW_STEP ) );
			}
			// Fades out at the limit of the map, rather than a tree's shadow
			// switching on as you ride up to it.
			vec2 inset = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
			shadow = mix( 1.0, shadow, smoothstep( 0.0, 0.12, min( inset.x, inset.y ) ) );

		`;

/** Three's shadow code with its soft filter swapped for ours. */
export function softened(chunk: string): string {
  if (chunk.includes('blockerDepth')) return chunk;
  const from = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )';
  const to = '#elif defined( SHADOWMAP_TYPE_VSM )';
  const start = chunk.indexOf(from);
  const end = chunk.indexOf(to, start);
  if (start < 0 || end < 0) return chunk;
  return COARSER + SPIRALS + chunk.slice(0, start + from.length) + FILTER + chunk.slice(end);
}

/**
 * Three looks up the sun's shadow everywhere, and then multiplies it by how much
 * the surface faces the sun. Where that is not at all, it need not have looked:
 * half of what is in sight, with the sun low.
 */
export function facing(chunk: string): string {
  const asked = '( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';
  return chunk.replace(asked, asked.replace('receiveShadow )', 'receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 )'));
}

/** Has to happen before the first material is compiled. */
export function installSoftShadows(): void {
  THREE.ShaderChunk.shadowmap_pars_fragment = softened(THREE.ShaderChunk.shadowmap_pars_fragment);
  THREE.ShaderChunk.lights_fragment_begin = facing(THREE.ShaderChunk.lights_fragment_begin);
}

const across = new THREE.Vector3();
const upward = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Move a point to the nearest whole texel of the shadow map, as the sun sees it.
 *
 * The map rides along with the player. Moved by fractions of a texel, the same
 * tree is drawn into it slightly differently every frame and its edge crawls.
 */
export function snapToTexels(
  at: THREE.Vector3, toSun: THREE.Vector3, texel: number, out = new THREE.Vector3(),
): THREE.Vector3 {
  across.crossVectors(UP, toSun).normalize();
  upward.crossVectors(toSun, across);
  const x = at.dot(across);
  const y = at.dot(upward);
  return out.copy(at)
    .addScaledVector(across, Math.round(x / texel) * texel - x)
    .addScaledVector(upward, Math.round(y / texel) * texel - y);
}
