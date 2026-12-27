// Headlights that land on things.
//
// A real spot light for each would cost every pixel in view whether or not it is
// lit, and adding one recompiles every material. This is one short list, read by the lighting code
// all standard materials share, holding the few near enough to matter: a pair of
// dipped beams in front of each vehicle, a red glow behind, and the street lamps.
//
// The beam has the shape of the real thing, because that shape is how you know it
// for one: a flat top just below level, so nobody coming is dazzled, that climbs
// on the side away from them to pick out the verge.

import * as THREE from 'three';

/** Vehicles whose lights reach the ground at once. */
export const LAMPS = 8;
/** Of those, how many can be seen glancing off things as well as lighting them. */
const GLARE = 4;
/** Street lamps lit at once. */
export const POSTS = 5;
/** Metres from the eye at which a vehicle's light is no longer worth one. */
export const LAMPS_REACH = 150;
/** Metres of road a dipped beam covers. */
const THROW = 75;

/** Metres in front of a vehicle that its lights are brightest. */
const POOL = 14;

/** Exhaust flames that light what is round them at once, nearest first. */
export const FLAMES = 4;

const HEAD_POWER = 40;
const TAIL_POWER = 1.8;

const blank = (length = LAMPS): THREE.Vector4[] => Array.from({ length }, () => new THREE.Vector4(0, 0, 0, 0));

/**
 * `at` and `tail` hold a place and a strength, `toward` a direction and half the
 * gap between a pair. `block` is where the thing in the way stands and how tall it
 * is, 0 for nothing; `size` is which way that points, half its width and half its
 * length. `flame` is a place and a strength, and exhaust.ts fills it in: fire is
 * worth its light at noon as well.
 */
export const SHINE = {
  at: blank(), toward: blank(), tail: blank(), block: blank(), size: blank(), posts: blank(POSTS),
  flame: blank(FLAMES),
};

/** The rows of the picture, in the order the shader looks for them. */
const ROWS = [SHINE.at, SHINE.toward, SHINE.tail, SHINE.block, SHINE.size, SHINE.posts, SHINE.flame];
const numbers = new Float32Array(LAMPS * ROWS.length * 4);
const picture = new THREE.DataTexture(numbers, LAMPS, ROWS.length, THREE.RGBAFormat, THREE.FloatType);

/**
 * Send the list to the graphics card, once a frame, before anything is drawn.
 *
 * It travels as a picture because of what three does with plain numbers: they go
 * again with every material of every draw. In a city that was several hundred
 * times a frame, and took longer than drawing the city did.
 */
export function sendShine(): void {
  ROWS.forEach((row, y) => row.forEach((v, x) => v.toArray(numbers, (y * LAMPS + x) * 4)));
  picture.needsUpdate = true;
}

const DECLARE = /* glsl */ `
uniform sampler2D lampList[ 1 ];
#define lampAt( i ) texelFetch( lampList[ 0 ], ivec2( i, 0 ), 0 )
#define lampToward( i ) texelFetch( lampList[ 0 ], ivec2( i, 1 ), 0 )
#define lampTail( i ) texelFetch( lampList[ 0 ], ivec2( i, 2 ), 0 )
#define lampBlock( i ) texelFetch( lampList[ 0 ], ivec2( i, 3 ), 0 )
#define lampSize( i ) texelFetch( lampList[ 0 ], ivec2( i, 4 ), 0 )
// Street lamps: where, and how bright. They all point straight down.
#define lampPost( i ) texelFetch( lampList[ 0 ], ivec2( i, 5 ), 0 )
#define flameAt( i ) texelFetch( lampList[ 0 ], ivec2( i, 6 ), 0 )
/** How much of a dipped beam goes this way. v is from the lamp, in the world. */
float dipped( const in vec3 v, const in vec3 ahead, const in vec3 side ) {
	float x = dot( v, ahead );
	if ( x < 0.25 ) return 0.0;
	float y = dot( v, side ) / x;
	float z = dot( v, cross( side, ahead ) ) / x;
	float top = - 0.012 + clamp( y - 0.01, 0.0, 0.3 ) * 0.27;
	float under = 1.0 - smoothstep( top - 0.012, top + 0.010, z );
	float flood = exp( - y * y * 3.2 ) * smoothstep( - 1.1, - 0.12, z );
	float spot = exp( - ( y - 0.03 ) * ( y - 0.03 ) * 34.0 - ( z + 0.03 ) * ( z + 0.03 ) * 420.0 );
	return under * ( flood * 0.42 + spot ) + 0.012 * exp( - y * y * 3.0 - z * z * 6.0 );
}
/** What is left of light from a to b with a box standing in the way. */
float past( const in vec3 a, const in vec3 b, const in vec4 block, const in vec4 size ) {
	if ( block.w <= 0.0 ) return 1.0;
	mat2 turn = mat2( - size.y, size.x, size.x, size.y );
	vec2 from = ( a.xz - block.xz ) * turn;
	vec2 to = ( b.xz - block.xz ) * turn - from;
	to += vec2( lessThan( abs( to ), vec2( 0.0001 ) ) ) * 0.0002;
	vec2 one = ( - size.zw - from ) / to, two = ( size.zw - from ) / to;
	vec2 near = min( one, two ), far = max( one, two );
	float len = length( b - a );
	float enter = max( max( near.x, near.y ), 0.0 );
	// Stops short of b, or whatever is in the way would be in its own shadow.
	float leave = min( min( far.x, far.y ), 1.0 - 0.45 / len );
	if ( leave <= enter ) return 1.0;
	// Clipping a corner stops less than going through the middle, for a soft edge,
	// and light can go over the top.
	float through = smoothstep( 0.0, 0.55, ( leave - enter ) * len );
	float high = mix( a.y, b.y, enter ) - block.y;
	return 1.0 - through * ( 1.0 - smoothstep( block.w - 0.25, block.w + 0.1, high ) );
}
`;

const APPLY = /* glsl */ `
#if defined( RE_Direct ) && defined( STANDARD )
	{
		vec3 lampHere = cameraPosition + inverseTransformDirection( geometryPosition, viewMatrix ) * length( geometryPosition );
		IncidentLight lampLight;
		lampLight.visible = true;
		// The beam meets the road almost edge on and a wall square, a difference of
		// twenty times. An eye used to the dark makes most of that up; this does too.
		float level = dot( geometryNormal, normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ) );
		float ground = mix( 0.13, 1.0, smoothstep( 0.25, 0.85, level ) );
		for ( int i = 0; i < ${POSTS}; i ++ ) {
			vec4 post = lampPost( i );
			if ( post.w <= 0.0 ) continue;
			vec3 v = lampHere - post.xyz;
			float d2 = dot( v, v );
			// Three's own lights are worked out in full for every pixel, near or
			// far, lit or not. Most of the picture is not under a street lamp.
			if ( d2 > ${(34 * 34).toFixed(1)} || v.y >= 0.0 ) continue;
			float d = sqrt( d2 );
			float cone = smoothstep( ${Math.cos(1.12).toFixed(5)}, ${Math.cos(1.12 * 0.15).toFixed(5)}, - v.y / d );
			if ( cone <= 0.0 ) continue;
			float edge = clamp( 1.0 - d2 * d2 / ${(34 ** 4).toFixed(1)}, 0.0, 1.0 );
			lampLight.direction = ( viewMatrix * vec4( - v / d, 0.0 ) ).xyz;
			lampLight.color = vec3( 1.0, 0.5776, 0.2542 ) * post.w * cone * edge * edge / pow( d, 1.6 );
			RE_Direct( lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
		// What the glancing light off a surface looks like is worked out for the few
		// lamps nearest the eye. The rest, and the red ones, only light it up.
		vec3 lampGlow = vec3( 0.0 );
		float lampFar = length( geometryPosition );
		for ( int i = 0; i < ${LAMPS}; i ++ ) {
			if ( lampFar > ${(150 + 75).toFixed(1)} ) break;
			// Nearest first, so the first empty one is the end of them.
			vec4 front = lampAt( i ), rear = lampTail( i );
			if ( front.w + rear.w <= 0.0 ) break;
			vec3 v = lampHere - front.xyz;
			float d2 = dot( v, v );
			vec4 toward = lampToward( i );
			vec3 ahead = toward.xyz;
			if ( d2 < ${(THROW * THROW).toFixed(1)} && dot( v, ahead ) > 0.0 ) {
				vec3 side = normalize( cross( ahead, vec3( 0.0, 1.0, 0.0 ) ) );
				float apart = toward.w;
				float d = sqrt( d2 );
				float beam;
				if ( d > 22.0 || apart == 0.0 ) {
					// From this far off a pair is one lamp of twice the strength.
					beam = 2.0 * dipped( v, ahead, side );
					if ( beam > 0.002 ) beam *= past( front.xyz, lampHere, lampBlock( i ), lampSize( i ) );
				} else {
					float right = dipped( v - side * apart, ahead, side );
					float left = dipped( v + side * apart, ahead, side );
					vec4 block = lampBlock( i ), size = lampSize( i );
					if ( right > 0.002 ) right *= past( front.xyz + side * apart, lampHere, block, size );
					if ( left > 0.002 ) left *= past( front.xyz - side * apart, lampHere, block, size );
					beam = right + left;
				}
				beam *= ground * front.w * smoothstep( ${THROW.toFixed(1)}, ${(THROW * 0.4).toFixed(1)}, d ) / ( 3.0 + d * 0.55 + d2 * 0.012 );
				if ( beam > 0.0005 ) {
					lampLight.direction = normalize( ( viewMatrix * vec4( normalize( - v ) + vec3( 0.0, 0.42 * ground, 0.0 ), 0.0 ) ).xyz );
					lampLight.color = vec3( 1.0, 0.93, 0.80 ) * beam;
					if ( i < ${GLARE} ) RE_Direct( lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
					else lampGlow += lampLight.color * saturate( dot( geometryNormal, lampLight.direction ) );
				}
			}
			v = lampHere - rear.xyz;
			d2 = dot( v, v );
			float behind = - dot( v, ahead );
			if ( d2 < 100.0 && behind > 0.0 ) {
				vec3 toRear = normalize( ( viewMatrix * vec4( normalize( - v ) + vec3( 0.0, 0.2, 0.0 ), 0.0 ) ).xyz );
				lampGlow += vec3( 1.0, 0.07, 0.03 ) * rear.w * smoothstep( 0.0, 0.5, behind )
					* smoothstep( 100.0, 9.0, d2 ) / ( 0.5 + d2 * 0.35 ) * saturate( dot( geometryNormal, toRear ) );
			}
		}
		reflectedLight.directDiffuse += lampGlow * BRDF_Lambert( material.diffuseColor );
		#ifdef THROWS_BACK
		{
			// The first lamp in the list is the one the eye is behind.
			vec4 mine = lampAt( 0 );
			vec3 v = lampHere - mine.xyz;
			float d = length( v );
			float straight = dot( v / max( d, 0.01 ), lampToward( 0 ).xyz );
			float behindIt = smoothstep( 16.0, 7.0, distance( cameraPosition, mine.xyz ) );
			reflectedLight.directDiffuse += material.diffuseColor * mine.w * behindIt * THROWS_BACK
				* smoothstep( 0.45, 0.9, straight ) * smoothstep( 4.0, 50.0, d ) / ( 40.0 + d );
		}
		#endif
		for ( int i = 0; i < ${FLAMES}; i ++ ) {
			vec4 flame = flameAt( i );
			if ( flame.w <= 0.0 ) break;
			vec3 v = flame.xyz - lampHere;
			float d2 = dot( v, v );
			if ( d2 > 64.0 ) continue;
			lampLight.direction = normalize( ( viewMatrix * vec4( v, 0.0 ) ).xyz );
			lampLight.color = vec3( 1.0, 0.45, 0.19 ) * flame.w * smoothstep( 64.0, 4.0, d2 ) / ( 0.3 + d2 );
			RE_Direct( lampLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
#endif
`;

/**
 * Glass beads in road paint, the sheeting on a sign and the studs along a barrier send
 * light back the way it came, whichever way they face. So they are bright a long way
 * past where a headlight shows anything else, to whoever is behind that headlight and
 * nobody else. `share` is how much of it comes back.
 */
export function throwBack<T extends THREE.MeshStandardMaterial>(material: T, share: number): T {
  material.defines = { ...material.defines, THROWS_BACK: share.toFixed(2) };
  return material;
}

/** What road paint throws back. */
export const PAINT_BACK = 0.5;

interface Chunks { declare: string; apply: string }

/** Three's physical lighting with ours added to it. */
export function projected({ declare, apply }: Chunks): Chunks {
  if (declare.includes('lampList[ 1 ]')) return { declare, apply };
  // Ahead of the light off the sky, by when the material and which way is up are known.
  const sky = '#if defined( RE_IndirectDiffuse )';
  if (!apply.includes(sky)) return { declare, apply };
  return { declare: declare + DECLARE, apply: apply.replace(sky, `${APPLY}\n${sky}`) };
}

/** Has to happen before the first material is compiled. */
export function installHeadlamps(): void {
  const { declare, apply } = projected({
    declare: THREE.ShaderChunk.lights_physical_pars_fragment,
    apply: THREE.ShaderChunk.lights_fragment_begin,
  });
  THREE.ShaderChunk.lights_physical_pars_fragment = declare;
  THREE.ShaderChunk.lights_fragment_begin = apply;
  // A picture by itself would be copied for each material. Three only copies the
  // list it is in.
  for (const kind of ['standard', 'physical']) {
    Object.assign(THREE.ShaderLib[kind]!.uniforms, { lampList: { value: [picture] } });
  }
}

/** Where a vehicle's lamps are on it. It faces along -z. */
export interface Spots {
  head: THREE.Vector3;
  half: number;
  tail: THREE.Vector3;
}

export function lampSpots(heads: readonly THREE.Vector3[], length: number): Spots {
  const head = new THREE.Vector3();
  for (const h of heads) head.addScaledVector(h, 1 / heads.length);
  if (!heads.length) head.set(0, 0.7, -length / 2);
  return {
    head,
    half: heads.length ? Math.max(...heads.map((h) => Math.abs(h.x - head.x))) : 0.6,
    tail: new THREE.Vector3(0, 0.8, length / 2),
  };
}

export interface Shining {
  frame: THREE.Matrix4;
  spots: Spots;
  /** Half its width, its height, half its length. */
  size: THREE.Vector3;
  /** Against a car's. */
  power: number;
  brake: number;
}

export class Headlamps {
  private readonly near: { who: Shining; gap: number }[] = [];

  /**
   * Whoever comes first in the list always has lights. `shown` is how strongly what is
   * in front of them shows, against the red behind.
   */
  update(vehicles: Iterable<Shining>, eye: THREE.Vector3, look: THREE.Vector3, night: number, shown = 1): void {
    const { near } = this;
    near.length = 0;
    if (night > 0) {
      for (const who of vehicles) {
        const e = who.frame.elements;
        // How far off its light is, not how far off it is: that lands in front of it.
        // What lands behind the eye counts as further than it is.
        const x = e[12]! - e[8]! * POOL - eye.x;
        const y = e[13]! - e[9]! * POOL - eye.y;
        const z = e[14]! - e[10]! * POOL - eye.z;
        const gap = Math.hypot(x, y, z);
        const behind = Math.max(0, -(x * look.x + y * look.y + z * look.z));
        near.push({ who, gap: near.length ? gap + behind * 2 : -1 });
      }
      near.sort((a, b) => a.gap - b.gap);
    }
    // The first one left out sets the distance by which the rest have faded.
    const limit = Math.min(LAMPS_REACH, near[LAMPS]?.gap ?? LAMPS_REACH);
    for (let i = 0; i < LAMPS; i++) {
      const at = SHINE.at[i]!;
      const toward = SHINE.toward[i]!;
      const tail = SHINE.tail[i]!;
      const one = near[i];
      const share = one ? Math.min(1, Math.max(0, (limit - one.gap) / (limit * 0.45))) * night : 0;
      if (!one || share <= 0) {
        at.w = 0;
        tail.w = 0;
        SHINE.block[i]!.w = 0;
        continue;
      }
      const { frame, spots, power, brake } = one.who;
      const e = frame.elements;
      const long = Math.hypot(e[8]!, e[9]!, e[10]!) || 1;
      at.set(spots.head.x, spots.head.y, spots.head.z, 1).applyMatrix4(frame);
      tail.set(spots.tail.x, spots.tail.y, spots.tail.z, 1).applyMatrix4(frame);
      toward.set(-e[8]! / long, -e[9]! / long, -e[10]! / long, spots.half);
      at.w = HEAD_POWER * power * share * shown;
      tail.w = TAIL_POWER * (1 + brake * 4) * share;
      this.block(one.who, at, toward, SHINE.block[i]!, SHINE.size[i]!);
    }
  }

  /** Find what this one's light meets first. One is enough: they queue. */
  private block(
    mine: Shining, at: THREE.Vector4, toward: THREE.Vector4, block: THREE.Vector4, size: THREE.Vector4,
  ): void {
    block.w = 0;
    let best = 45;
    for (const { who } of this.near) {
      if (who === mine) continue;
      const e = who.frame.elements;
      const x = e[12]! - at.x;
      const z = e[14]! - at.z;
      const along = x * toward.x + z * toward.z;
      const aside = Math.abs(x * toward.z - z * toward.x);
      if (along < 0.5 || aside > 2 + along * 0.35) continue;
      // Straight in front counts for more than nearly beside.
      const gap = along + aside * 2;
      if (gap >= best) continue;
      best = gap;
      const long = Math.hypot(e[8]!, e[10]!) || 1;
      block.set(e[12]!, e[13]!, e[14]!, who.size.y);
      size.set(-e[8]! / long, -e[10]! / long, who.size.x, who.size.z);
    }
  }
}
