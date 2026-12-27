// One small picture, repeated over everything, for what is too fine to be in any
// model's own: the grain of leather and moulded plastic in red and green, as a
// slope, and in blue the clouds that dust and road dirt lie in.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const SIZE = 512;
const CELLS = 46;

const roll = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Smooth noise that meets itself at the edges. */
function tiling(period, seed) {
  const random = roll(seed);
  const grid = Float32Array.from({ length: period * period }, random);
  const at = (x, y) => grid[((y % period + period) % period) * period + (x % period + period) % period];
  return (u, v) => {
    const [x, y] = [u * period, v * period];
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [a, b] = [x - i, y - j].map((t) => t * t * (3 - 2 * t));
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
}

export async function build(_from, to) {
  // Leather is pebbles: a scatter of points, high in the middle of each one's own
  // patch and falling into a crease where two patches meet.
  const random = roll(11);
  const points = Array.from({ length: CELLS * CELLS }, (_, i) => [
    (i % CELLS + 0.1 + random() * 0.8) / CELLS, (Math.floor(i / CELLS) + 0.1 + random() * 0.8) / CELLS, 0.6 + random() * 0.8,
  ]);
  const wobble = tiling(24, 5);
  const height = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [u, v] = [(x + 0.5) / SIZE + (wobble(x / SIZE, y / SIZE) - 0.5) * 0.012, (y + 0.5) / SIZE + (wobble(y / SIZE, x / SIZE) - 0.5) * 0.012];
      const [ci, cj] = [Math.floor(u * CELLS), Math.floor(v * CELLS)];
      let [first, second, size] = [9, 9, 1];
      for (let j = -2; j <= 2; j++) {
        for (let i = -2; i <= 2; i++) {
          const p = points[((cj + j + CELLS) % CELLS) * CELLS + (ci + i + CELLS) % CELLS];
          const wrap = (d) => d - Math.round(d);
          const d = Math.hypot(wrap(u - p[0]), wrap(v - p[1])) * CELLS;
          if (d < first) { second = first; first = d; size = p[2]; } else if (d < second) second = d;
        }
      }
      height[y * SIZE + x] = Math.min(1, (second - first) * 1.7) ** 0.6 * size;
    }
  }
  const clouds = [[4, 0.42], [9, 0.26], [19, 0.17], [41, 0.1], [97, 0.05]].map(([p, w], i) => [tiling(p, 40 + i), w]);
  const out = Buffer.alloc(SIZE * SIZE * 3);
  const h = (x, y) => height[((y + SIZE) % SIZE) * SIZE + (x + SIZE) % SIZE];
  let [low, high] = [1, 0];
  const cloud = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < cloud.length; i++) {
    cloud[i] = clouds.reduce((s, [f, w]) => s + f((i % SIZE) / SIZE, Math.floor(i / SIZE) / SIZE) * w, 0);
    low = Math.min(low, cloud[i]);
    high = Math.max(high, cloud[i]);
  }
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const [nx, ny] = [(h(x - 1, y) - h(x + 1, y)) * 0.8, (h(x, y + 1) - h(x, y - 1)) * 0.8];
      const k = 1 / Math.hypot(nx, ny, 1);
      out[i * 3] = Math.round((nx * k * 0.5 + 0.5) * 255);
      out[i * 3 + 1] = Math.round((ny * k * 0.5 + 0.5) * 255);
      out[i * 3 + 2] = Math.round((cloud[i] - low) / (high - low) * 255);
    }
  }
  mkdirSync(to, { recursive: true });
  const { size } = await sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } }).png({ compressionLevel: 9 }).toFile(`${to}/detail.png`);
  console.log(`  ${(size / 1024).toFixed(0)} KB`);
}
