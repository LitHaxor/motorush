// Painting on a model rather than on its unwrapped picture.
//
// A texture knows nothing of the body it is wrapped round, so wear that belongs
// to a place - scuffs on a knee, heat in a pipe - has to be told where each pixel
// ends up. survey() works that out once, and everything here is written in terms
// of places on the finished thing, in metres.

/** For each pixel of a picture: the point on the model, and which way it faces. */
export function survey(mesh, width, height = width) {
  const n = width * height;
  const at = new Float32Array(n * 3);
  const facing = new Float32Array(n * 3);
  /** Metres to a pixel here, for turning a height into a slope. */
  const span = new Float32Array(n);
  /** 0 nothing here, 1 just outside a triangle, 2 inside one. */
  const set = new Uint8Array(n);
  const vertex = new Uint32Array(n);
  const { pos, nor, uv, idx } = mesh;
  for (let t = 0; t < idx.length; t += 3) {
    const tri = [idx[t], idx[t + 1], idx[t + 2]];
    const p = tri.map((i) => [uv[i * 2] * width, uv[i * 2 + 1] * height]);
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
    if (Math.abs(area) < 1e-9) continue;
    const e = [1, 2].map((k) => [0, 1, 2].map((a) => pos[tri[k] * 3 + a] - pos[tri[0] * 3 + a]));
    const real = Math.hypot(
      e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0],
    );
    const scale = Math.sqrt(real / Math.abs(area));
    // Islands are drawn a little too big, so a blurred copy stays inside them.
    const reach = 3;
    const range = (k, end) => [
      Math.max(0, Math.floor(Math.min(p[0][k], p[1][k], p[2][k])) - reach),
      Math.min(end - 1, Math.ceil(Math.max(p[0][k], p[1][k], p[2][k])) + reach),
    ];
    const [x0, x1] = range(0, width);
    const [y0, y1] = range(1, height);
    const edge = reach / Math.sqrt(Math.abs(area));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const b = ((px - p[0][0]) * (p[2][1] - p[0][1]) - (py - p[0][1]) * (p[2][0] - p[0][0])) / area;
        const c = ((p[1][0] - p[0][0]) * (py - p[0][1]) - (p[1][1] - p[0][1]) * (px - p[0][0])) / area;
        const a = 1 - b - c;
        const low = Math.min(a, b, c);
        const d = y * width + x;
        if (low < 0 && (set[d] || low < -edge)) continue;
        set[d] = low < 0 ? 1 : 2;
        for (let k = 0; k < 3; k++) {
          at[d * 3 + k] = a * pos[tri[0] * 3 + k] + b * pos[tri[1] * 3 + k] + c * pos[tri[2] * 3 + k];
          facing[d * 3 + k] = a * nor[tri[0] * 3 + k] + b * nor[tri[1] * 3 + k] + c * nor[tri[2] * 3 + k];
        }
        span[d] = scale;
        vertex[d] = tri[0];
      }
    }
  }
  return { at, facing, span, set, vertex };
}

const hash = (x, y, z) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const ease = (t) => t * t * (3 - 2 * t);

/** Smooth noise through space, 0 to 1. */
export function noise(x, y, z) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [ease(x - i), ease(y - j), ease(z - k)];
  const row = (b, c) => hash(i, j + b, k + c) * (1 - u) + hash(i + 1, j + b, k + c) * u;
  return (row(0, 0) * (1 - v) + row(1, 0) * v) * (1 - w) + (row(0, 1) * (1 - v) + row(1, 1) * v) * w;
}

/** The same at several sizes at once: clouds, stains, dust. */
export const cloudy = (x, y, z) =>
  noise(x, y, z) * 0.5 + noise(x * 2.1 + 7, y * 2.1, z * 2.1) * 0.28 + noise(x * 4.3, y * 4.3 + 3, z * 4.3) * 0.15 + noise(x * 9, y * 9, z * 9 + 5) * 0.07;

/** Thin lines where noise crosses its middle: creases, cracks. 0 to 1. */
export const lines = (x, y, z, thin = 6) => (1 - Math.abs(noise(x, y, z) * 2 - 1)) ** thin;

export const ramp = (x, a, b) => ease(Math.min(1, Math.max(0, (x - a) / (b - a))));
export const bump = (x, at, width) => Math.exp(-(((x - at) / width) ** 2));

/**
 * Cut a height map, in metres, into a normal picture. Green points up the
 * picture, which is how glTF has it.
 */
export function engrave(normal, heights, { span, set }, width, height = width, strength = 1) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = y * width + x;
      if (!set[d]) continue;
      const h = (dx, dy) => {
        const q = Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx));
        return set[q] ? heights[q] : heights[d];
      };
      const step = 2 * Math.max(span[d], 1e-5) / strength;
      let nx = normal[d * 3] / 127.5 - 1 - (h(1, 0) - h(-1, 0)) / step;
      let ny = normal[d * 3 + 1] / 127.5 - 1 + (h(0, 1) - h(0, -1)) / step;
      const steep = Math.hypot(nx, ny);
      if (steep > 1.2) { nx *= 1.2 / steep; ny *= 1.2 / steep; }
      const nz = Math.max(0.2, normal[d * 3 + 2] / 127.5 - 1);
      const k = 127.5 / Math.hypot(nx, ny, nz);
      normal[d * 3] = Math.round(nx * k + 127.5);
      normal[d * 3 + 1] = Math.round(ny * k + 127.5);
      normal[d * 3 + 2] = Math.round(nz * k + 127.5);
    }
  }
}
