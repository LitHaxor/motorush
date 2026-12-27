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

const FILTER = `
			// A different turn of the same spiral at every pixel, so what would be
			// rings round the edge is a fine grain instead.
			float turn = 6.2831853 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
			float widest = 14.0 / shadowMapSize.x;
			float blockerDepth = 0.0;
			float blockers = 0.0;
			for ( int i = 0; i < ${SHADOW.search}; i ++ ) {
				float r = sqrt( ( float( i ) + 0.5 ) / ${SHADOW.search}.0 ) * widest;
				float a = float( i ) * 2.3999632 + turn;
				float depth = unpackRGBAToDepth( texture2D( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r ) );
				float hit = step( depth, shadowCoord.z );
				blockerDepth += depth * hit;
				blockers += hit;
			}
			if ( blockers > 0.0 ) {
				float gap = max( 0.0, shadowCoord.z - blockerDepth / blockers );
				float blur = clamp( gap * shadowRadius, 0.9 / shadowMapSize.x, widest );
				float lit = 0.0;
				for ( int i = 0; i < ${SHADOW.taps}; i ++ ) {
					float r = sqrt( ( float( i ) + 0.5 ) / ${SHADOW.taps}.0 ) * blur;
					float a = float( i ) * 2.3999632 + turn;
					lit += texture2DCompare( shadowMap, shadowCoord.xy + vec2( cos( a ), sin( a ) ) * r, shadowCoord.z );
				}
				shadow = lit / ${SHADOW.taps}.0;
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
  return chunk.slice(0, start + from.length) + FILTER + chunk.slice(end);
}

/** Has to happen before the first material is compiled. */
export function installSoftShadows(): void {
  THREE.ShaderChunk.shadowmap_pars_fragment = softened(THREE.ShaderChunk.shadowmap_pars_fragment);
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
