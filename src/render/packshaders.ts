// The shaders that pack a picture. See packing.ts.
//
// Graphics cards can draw straight from pictures held at a quarter of the size, in
// blocks of four pixels by four. Each block is two colours and, for every pixel,
// how far it is from one to the other. These find the two colours.
//
// Nothing here is indexed by anything a compiler cannot work out beforehand, and
// the bits are laid down by hand: Windows takes its time over anything cleverer.

export const EVERYWHERE = /* glsl */ `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;

const READ = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
#ifdef COMPARING
  // Scattered over a few sizes of it, and every layer.
  uniform int levels;
  uniform int layers;
  int level;
  int layer;
#else
  uniform int level;
  uniform int layer;
#endif
#ifdef STACKED
  uniform sampler2DArray picture;
  #define SIZE(from) textureSize(from, level).xy
  #define TEXEL(from, at) texelFetch(from, ivec3(at, layer), level)
#else
  uniform sampler2D picture;
  #define SIZE(from) textureSize(from, level)
  #define TEXEL(from, at) texelFetch(from, at, level)
#endif

// A picture that is looked at is stored so that equal steps look equal, and is
// turned into light as it is read. Packing wants it back the way it was stored.
vec4 stored(vec4 c) {
#ifdef LOOKED_AT
  c.rgb = mix(c.rgb * 12.92, 1.055 * pow(max(c.rgb, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c.rgb));
#endif
  return c;
}
`;

/** One pixel out for each block in, or for two of them where a block is eight bytes. */
export const PACK = `${READ}
/** Blocks in a row of what is being packed. */
uniform int across;
out highp uvec4 made;

ivec2 blockAt(int skip) {
  int n = (int(gl_FragCoord.y) * across + int(gl_FragCoord.x)) * BLOCKS_A_PIXEL + skip;
  return ivec2(n % across, n / across) * 4;
}

#ifdef COLOURS
/** How much a mistake in each channel matters. */
uniform vec4 weigh;
vec4 px[16];

float along(uint step16) { return floor(float(step16) * 64.0 / 15.0 + 0.5) / 64.0; }
uint chosen(uvec2 steps, int i) { return (i < 8 ? steps.x >> (4 * i) : steps.y >> (4 * (i - 8))) & 15u; }

/** Ends are kept to seven bits a channel, and share an eighth. */
vec4 end(vec4 c, out uint odd) {
  c = clamp(c, 0.0, 255.0);
  vec4 even = min(floor(c * 0.5 + 0.5), 127.0) * 2.0;
  vec4 odds = clamp(floor(c * 0.5), 0.0, 127.0) * 2.0 + 1.0;
  vec4 a = even - c;
  vec4 b = odds - c;
  odd = dot(a * a, weigh) <= dot(b * b, weigh) ? 0u : 1u;
  return odd == 0u ? even : odds;
}

/** Put every pixel on the nearest of sixteen steps from a to b. Returns how wrong that is. */
float lay(vec4 a, vec4 b, out uvec2 steps) {
  vec4 way = b - a;
  float scale = 15.0 / max(dot(way * way, weigh), 1e-4);
  float wrong = 0.0;
  steps = uvec2(0u);
  for (int i = 0; i < 16; i++) {
    uint s = uint(clamp(floor(dot((px[i] - a) * way, weigh) * scale + 0.5), 0.0, 15.0));
    vec4 off = floor(mix(a, b, along(s)) + 0.5) - px[i];
    wrong += dot(off * off, weigh);
    if (i < 8) steps.x |= s << (4 * i);
    else steps.y |= s << (4 * (i - 8));
  }
  return wrong;
}

void main() {
  ivec2 corner = blockAt(0);
  ivec2 size = SIZE(picture);
  vec4 middle = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    px[i] = floor(stored(TEXEL(picture, min(corner + ivec2(i & 3, i >> 2), size - 1))) * 255.0 + 0.5);
    middle += px[i] / 16.0;
  }
  // The line the colours lie nearest to: the direction they vary in most.
  vec4 root = sqrt(weigh);
  mat4 spread = mat4(0.0);
  for (int i = 0; i < 16; i++) {
    vec4 v = (px[i] - middle) * root;
    spread += outerProduct(v, v);
  }
  vec4 way = spread[0];
  if (spread[1][1] > max(way.x, 0.0)) way = spread[1];
  if (spread[2][2] > max(spread[0][0], spread[1][1])) way = spread[2];
  if (spread[3][3] > max(spread[0][0], max(spread[1][1], spread[2][2]))) way = spread[3];
  for (int i = 0; i < 6; i++) {
    way = spread * way;
    way /= max(max(abs(way.x), abs(way.y)), max(max(abs(way.z), abs(way.w)), 1e-6));
  }
  way /= max(length(way), 1e-6);
  float from = 0.0;
  float to = 0.0;
  for (int i = 0; i < 16; i++) {
    float t = dot((px[i] - middle) * root, way);
    from = min(from, t);
    to = max(to, t);
  }
  way /= max(root, vec4(1e-3));
  uint oddA, oddB;
  uvec2 steps;
  vec4 a = end(middle + way * from, oddA);
  vec4 b = end(middle + way * to, oddB);
  float wrong = lay(a, b, steps);
  // Now that everybody has chosen a step, where should the ends have been?
  for (int turn = 0; turn < 3; turn++) {
    float aa = 0.0, ab = 0.0, bb = 0.0;
    vec4 sa = vec4(0.0), sb = vec4(0.0);
    for (int i = 0; i < 16; i++) {
      float t = along(chosen(steps, i));
      float u = 1.0 - t;
      aa += u * u;
      ab += u * t;
      bb += t * t;
      sa += u * px[i];
      sb += t * px[i];
    }
    float whole = aa * bb - ab * ab;
    if (whole < 1e-3) break;
    uint tryOddA, tryOddB;
    uvec2 trySteps;
    vec4 tryA = end((sa * bb - sb * ab) / whole, tryOddA);
    vec4 tryB = end((sb * aa - sa * ab) / whole, tryOddB);
    float tryWrong = lay(tryA, tryB, trySteps);
    if (tryWrong >= wrong) break;
    wrong = tryWrong;
    a = tryA;
    b = tryB;
    oddA = tryOddA;
    oddB = tryOddB;
    steps = trySteps;
  }
  // The first pixel is one bit short, and has to be nearer the first end.
  if ((steps.x & 8u) != 0u) {
    vec4 c = a;
    a = b;
    b = c;
    uint odd = oddA;
    oddA = oddB;
    oddB = odd;
    steps = ~steps;
  }
  uvec4 p = uvec4(a) >> 1;
  uvec4 q = uvec4(b) >> 1;
  made = uvec4(
    64u | p.r << 7 | q.r << 14 | p.g << 21 | q.g << 28,
    q.g >> 4 | p.b << 3 | q.b << 10 | p.a << 17 | q.a << 24 | oddA << 31,
    oddB | (steps.x & 7u) << 1 | (steps.x & 0xfffffff0u),
    steps.y
  );
}
#else

float v[16];

/** The eight bytes of one channel: two ends and eight steps between them. */
uvec2 ramp() {
  float a = 0.0;
  float b = 255.0;
  for (int i = 0; i < 16; i++) {
    a = max(a, v[i]);
    b = min(b, v[i]);
  }
  float lo = b;
  float hi = a;
  uvec2 best = uvec2(0u);
  float wrong = 1e9;
  for (int turn = 0; turn < 3; turn++) {
    if (a <= b) break;
    uvec2 bits = uvec2(0u);
    float off = 0.0, aa = 0.0, ab = 0.0, bb = 0.0, sa = 0.0, sb = 0.0;
    for (int i = 0; i < 16; i++) {
      float s = clamp(floor((a - v[i]) / (a - b) * 7.0 + 0.5), 0.0, 7.0);
      float t = s / 7.0;
      float u = 1.0 - t;
      float d = a * u + b * t - v[i];
      off += d * d;
      aa += u * u;
      ab += u * t;
      bb += t * t;
      sa += u * v[i];
      sb += t * v[i];
      uint code = s < 0.5 ? 0u : s > 6.5 ? 1u : uint(s) + 1u;
      if (i < 8) bits.x |= code << (3 * i);
      else bits.y |= code << (3 * (i - 8));
    }
    if (off < wrong) {
      wrong = off;
      best = uvec2(uint(a) | uint(b) << 8 | bits.x << 16, bits.x >> 16 | bits.y << 8);
    }
    float whole = aa * bb - ab * ab;
    if (whole < 1e-3) break;
    a = clamp(floor((sa * bb - sb * ab) / whole + 0.5), 0.0, 255.0);
    b = clamp(floor((sb * aa - sa * ab) / whole + 0.5), 0.0, 255.0);
  }
  if (wrong > 1e8) return uvec2(uint(lo) | uint(lo) << 8, 0u);
#ifdef CUT_OUT
  // The other way to spend them: nothing, everything, and six steps between.
  a = 255.0;
  b = 0.0;
  for (int i = 0; i < 16; i++) {
    if (v[i] > 6.0) a = min(a, v[i]);
    if (v[i] < 249.0) b = max(b, v[i]);
  }
  if (a < b) {
    uvec2 bits = uvec2(0u);
    float off = 0.0;
    for (int i = 0; i < 16; i++) {
      float s = clamp(floor((v[i] - a) / (b - a) * 5.0 + 0.5), 0.0, 5.0);
      float d = abs(a + (b - a) * s / 5.0 - v[i]);
      uint code = s < 0.5 ? 0u : s > 4.5 ? 1u : uint(s) + 1u;
      if (v[i] < d) { code = 6u; d = v[i]; }
      if (255.0 - v[i] < d) { code = 7u; d = 255.0 - v[i]; }
      off += d * d;
      if (i < 8) bits.x |= code << (3 * i);
      else bits.y |= code << (3 * (i - 8));
    }
    if (off < wrong) best = uvec2(uint(a) | uint(b) << 8 | bits.x << 16, bits.x >> 16 | bits.y << 8);
  }
#endif
  return best;
}

/** What is kept of a pixel: two numbers at the most. */
vec2 kept(ivec2 at) {
  vec4 c = TEXEL(picture, at);
#if defined(CUT_OUT)
  return c.bb * 255.0;
#elif defined(DIRECTIONS)
  // Made whole first: the third number is worked out from these two, and a
  // shrunken copy of a rough surface has got shorter than it says.
  c.xyz = c.xyz * 2.0 - 1.0;
  c.xyz /= max(length(c.xyz), 1e-3);
  return (c.xy * 0.5 + 0.5) * 255.0;
#else
  return c.rg * 255.0;
#endif
}

uvec2 channel(ivec2 corner, int which) {
  ivec2 size = SIZE(picture);
  for (int i = 0; i < 16; i++) {
    v[i] = floor(kept(min(corner + ivec2(i & 3, i >> 2), size - 1))[which] + 0.5);
  }
  return ramp();
}

void main() {
#ifdef CUT_OUT
  made = uvec4(channel(blockAt(0), 0), channel(blockAt(1), 0));
#else
  ivec2 corner = blockAt(0);
  made = uvec4(channel(corner, 0), channel(corner, 1));
#endif
}
#endif
`;

/** Points looked at to see whether what was packed is the picture that went in. */
export const SPOTS = 64;
/** The sizes of the picture they are spread over. */
export const SPOT_LEVELS = 4;

/** How far off it is, at points scattered over the picture and its first few smaller copies. */
export const COMPARE = `${READ}
#ifdef STACKED
  uniform sampler2DArray copy;
#else
  uniform sampler2D copy;
#endif
out vec4 off;
void main() {
  int n = int(gl_FragCoord.y) * ${SPOTS} + int(gl_FragCoord.x);
  level = n % levels;
  layer = (n / levels) % layers;
  ivec2 at = ivec2(fract(vec2(float(n)) * vec2(0.7548776662, 0.5698402910)) * vec2(SIZE(picture)));
  vec4 was = TEXEL(picture, at);
  vec4 now = TEXEL(copy, at);
#if defined(COLOURS)
  off = abs(stored(was) - stored(now));
#elif defined(CUT_OUT)
  off = vec4(abs(was.b - now.r), 0.0, 0.0, 0.0);
#elif defined(DIRECTIONS)
  was.xyz = was.xyz * 2.0 - 1.0;
  was.xyz /= max(length(was.xyz), 1e-3);
  off = vec4(abs(was.xy * 0.5 + 0.5 - now.rg), 0.0, 0.0);
#else
  off = vec4(abs(was.rg - now.rg), 0.0, 0.0);
#endif
}`;
