// The rider's leathers: black hide with panels let into it, worn where a rider
// wears them out. Everything is placed by where it is on the body - standing,
// facing -Z, in metres - and only then by where that comes out on the picture.
import sharp from 'sharp';
import { toSrgb } from './lib/atlas.mjs';
import { bump, cloudy, engrave, lines, noise, ramp, survey } from './lib/survey.mjs';

const SIZE = 2048;
/** Drawn at twice that and shrunk, so a seam has a clean edge. */
const DRAWN = SIZE * 2;

const HIDE = 0;
const PANEL = 1;
const TRIM = 2;
const RIBBED = 3;
const PAD = 4;
const BOOT = 5;
const SHELL = 6;
const STRIPE = 7;
const VISOR = 8;
const RUBBER = 9;

/** How bright each stuff is, of the light that falls on it, and how rough. */
const STUFF = {
  [HIDE]: [0.034, 0.8], [PANEL]: [0.78, 0.8], [TRIM]: [0.46, 0.82], [RIBBED]: [0.024, 0.88],
  [PAD]: [0.05, 0.62], [BOOT]: [0.026, 0.74], [SHELL]: [0.8, 0.42], [STRIPE]: [0.6, 0.42],
  [VISOR]: [0.006, 0.05], [RUBBER]: [0.02, 0.9],
};
const DUST = [0.2, 0.168, 0.13];

/** Lettering for the back, as a mask read by position. */
async function lettering(text, width, height) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#000"/>
    <text x="50%" y="${height * 0.8}" font-family="Helvetica,Arial" font-weight="900" font-style="italic" font-size="${height}" text-anchor="middle" fill="#fff" textLength="${width * 0.94}" lengthAdjust="spacingAndGlyphs">${text}</text></svg>`;
  return sharp(Buffer.from(svg)).greyscale().raw().toBuffer();
}

/** What the suit is made of at a place on it. */
function cut(x, y, z, nx, nz, word) {
  const ax = Math.abs(x);
  const out = nx * Math.sign(x);
  const arm = ax > 0.215 + Math.max(0, y - 1.3) * 0.2;
  if (y < 0.34) {
    if (y < 0.035) return RUBBER;
    return y > 0.325 ? TRIM : BOOT;
  }
  if (arm) {
    if (y < 1.12) return y < 0.985 && y > 0.97 ? TRIM : HIDE;
    // Elbow: ribbed so that it bends, with the guard on the outside of it.
    if (y < 1.2) return out > 0.15 && nz > -0.4 ? PAD : RIBBED;
    if (y < 1.212 || (y > 1.34 && y < 1.348)) return TRIM;
    return y > 1.348 ? HIDE : PANEL;
  }
  if (y < 0.93) {
    const round = Math.abs(Math.atan2(z - 0.01, ax - 0.115));
    if (Math.hypot(ax - 0.165, y - 0.5, z + 0.03) < 0.062) return PAD;
    if (y > 0.42 && y < 0.58 && nz < -0.3) return PAD;
    if (y > 0.58 && y < 0.67 && nz < 0.1) return RIBBED;
    // A long panel down the outside of the thigh, between two lines.
    if (ax > 0.13 && y > 0.52 + (z + 0.05) * 0.5 && y < 0.88) {
      if (round < 0.72) return PANEL;
      if (round < 0.8) return TRIM;
    }
    return HIDE;
  }
  if (nz > 0.05) {
    // The back. The name goes on a black yoke; under it a broad chevron of
    // colour, and then the ribs that let a rider sit folded up.
    if (word) return TRIM;
    const point = 1.222 - ax * 0.32;
    if (y > point) return HIDE;
    if (y > point - 0.012) return TRIM;
    if (y > point - 0.1) return PANEL;
    if (y > point - 0.108) return TRIM;
    return y > 0.965 && y < 1.075 && ax < 0.14 ? RIBBED : HIDE;
  }
  if (ax < 0.006 && nz < -0.2) return RUBBER;
  const chest = 1.215 + ax * 0.25;
  if (y > chest + 0.1 && y < 1.37) return ax > 0.03 ? PANEL : HIDE;
  if (y > chest + 0.088 && y <= chest + 0.1) return TRIM;
  return HIDE;
}

/** Paint the suit. Answers with the same three pictures as everything else. */
export async function dress(material, mesh, name) {
  const size = DRAWN;
  const raw = (t) => sharp(t.getImage()).removeAlpha().resize(size, size).raw().toBuffer();
  const src = await raw(material.getBaseColorTexture());
  // Which cloth is which, read off a blurred copy: the original is speckled.
  const cloth = await sharp(material.getBaseColorTexture().getImage()).removeAlpha().resize(size, size).blur(10).raw().toBuffer();
  const occ = await raw(material.getOcclusionTexture());
  const normal = await raw(material.getNormalTexture());
  const place = survey(mesh, size);
  const { at, facing, set, vertex } = place;
  const helmet = mesh.extra._HELMET.array;
  const [TW, TH] = [1024, 144];
  const words = await lettering(name, TW, TH);

  const stuff = new Uint8Array(size * size).fill(HIDE);
  for (let i = 0; i < stuff.length; i++) {
    if (!set[i]) continue;
    const [x, y, z] = at.subarray(i * 3, i * 3 + 3);
    const [nx, , nz] = facing.subarray(i * 3, i * 3 + 3);
    const red = cloth[i * 3] > 100 && cloth[i * 3 + 1] < cloth[i * 3] * 0.42;
    if (helmet[vertex[i]]) {
      const ax = Math.abs(x);
      if (!red) stuff[i] = z < 0 && y > 1.58 ? VISOR : RUBBER;
      else if (ax > 0.018 && ax < 0.034 && y > 1.7) stuff[i] = STRIPE;
      // Black below a line that rises to the back, like most of them are.
      else stuff[i] = y < 1.6 + z * 0.45 ? HIDE : SHELL;
      continue;
    }
    const u = (x + 0.14) / 0.28;
    const w = (1.318 - y) / 0.052;
    const word = u > 0 && u < 1 && w > 0 && w < 1 && nz > 0.3 && words[Math.floor(w * TH) * TW + Math.floor(u * TW)] > 110;
    stuff[i] = cut(x, y, z, nx, nz, word);
  }

  const heights = new Float32Array(size * size);
  const base = Buffer.alloc(size * size * 3);
  const orm = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    if (!set[i]) { orm[i * 3 + 1] = 200; continue; }
    const [x, y, z] = at.subarray(i * 3, i * 3 + 3);
    const [nx, ny, nz] = facing.subarray(i * 3, i * 3 + 3);
    const ax = Math.abs(x);
    const what = stuff[i];
    const hard = what === VISOR || what === SHELL || what === STRIPE || helmet[vertex[i]];
    const folds = src[i * 3] / 255;
    const occlusion = 0.4 + 0.6 * occ[i * 3] / 255;

    // Wherever two pieces meet there is a seam: a groove, and dirt in it.
    let seam = 0;
    if (!hard) {
      for (const [dx, dy, near] of [[3, 0, 1], [-3, 0, 1], [0, 3, 1], [0, -3, 1], [7, 0, 0.35], [-7, 0, 0.35], [0, 7, 0.35], [0, -7, 0.35]]) {
        const q = i + dy * size + dx;
        if (q >= 0 && q < stuff.length && set[q] && stuff[q] !== what) seam = Math.max(seam, near);
      }
    }
    // Lettering is printed on, not sewn in.
    if (nz > 0.3 && y > 1.262 && y < 1.322 && ax < 0.142) seam = 0;

    // Hide creases where it bends: at the elbow and the knee, the hip and the waist.
    const arm = ax > 0.215;
    const bends = Math.min(1, 0.22 + (arm ? bump(y, 1.17, 0.07) + 0.5 * bump(y, 1.36, 0.05)
      : bump(y, 0.52, 0.09) + bump(y, 0.93, 0.07) + 0.8 * bump(y, 1.08, 0.08) + 0.7 * bump(y, 0.3, 0.08)));
    const crease = hard ? 0 : bends * Math.max(lines(x * 9, y * 95, z * 9, 8), 0.6 * lines(x * 20 + 9, y * 140, z * 20, 9)) * ramp(noise(x * 24, y * 34, z * 24), 0.25, 0.7);
    const rib = what === RIBBED ? Math.abs(Math.sin(y * Math.PI / 0.0095)) : 0;
    heights[i] = hard ? 0 : rib * 0.0011 - seam * 0.0007 - crease * 0.0011 + (cloudy(x * 26, y * 26, z * 26) - 0.5) * 0.0012;

    // Scuffs: knees, elbows, the points of the shoulder and the hip, toes.
    const streak = lines(x * 60, y * 210 + z * 120, z * 60, 5) * ramp(cloudy(x * 14, y * 14, z * 14), 0.4, 0.62);
    const rubbed = hard ? 0 : Math.min(1, (arm
      ? bump(y, 1.16, 0.05) * ramp(nx * Math.sign(x), 0, 0.6) + 0.7 * bump(y, 1.4, 0.04)
      : bump(y, 0.5, 0.075) * ramp(-nz, 0.1, 0.7) + 0.8 * bump(y, 0.92, 0.06) * ramp(nx * Math.sign(x), 0.6, 0.95)
        + bump(y, 0.05, 0.05) * ramp(-z, 0.02, 0.12)) + (what === PAD ? 0.35 : 0));
    const scuff = rubbed * streak;

    // Dust is thrown up from the road, so there is most on the boots; the rest
    // settles on whatever faces up, and rain washes it into the creases.
    const cloud = cloudy(x * 9 + 31, y * 9, z * 9);
    const dust = hard ? 0.04 + 0.08 * ramp(ny, 0.3, 1) * cloud : Math.min(0.75, ramp(y, 0.55, 0.0) * (0.1 + 0.6 * ramp(cloud, 0.38, 0.7))
      + 0.12 * ramp(cloud, 0.45, 0.75) + 0.12 * seam + 0.1 * ramp(ny, 0.4, 1));

    const [tone, matt] = STUFF[what];
    const faded = 0.8 + 0.4 * cloudy(x * 5, y * 5 + 40, z * 5);
    const wear = 0.45 * crease * bends;
    let bright = tone * faded * (hard ? 1 : (0.55 + 0.6 * folds)) * occlusion;
    // Black goes grey where it is worn, and colour goes dark.
    const old = what === PANEL || what === TRIM ? tone * 0.45 : 0.1;
    bright += (old - bright) * Math.min(0.75, wear * 0.55 + scuff * 0.8);
    bright *= 1 - 0.55 * seam;
    // Only the paint is tinted, so what lies on top of it is what is not paint.
    const painted = what === PANEL || what === SHELL ? 1 : 0;
    const over = Math.min(1, dust + scuff * 0.55 + wear * 0.12);
    for (let k = 0; k < 3; k++) base[i * 3 + k] = toSrgb(bright * (1 - dust) + DUST[k] * dust * occlusion);
    orm[i * 3] = Math.round(255 * painted * (1 - over));
    orm[i * 3 + 1] = Math.round(255 * Math.min(0.97, Math.max(0.05, matt
      + (hard ? 0 : 0.1 * scuff - 0.16 * wear + 0.07 * (cloud - 0.5)) + dust * 0.2)));
  }
  engrave(normal, heights, place, size, size, 0.9);

  const shrink = (data, options) => sharp(data, { raw: { width: size, height: size, channels: 3 } })
    .resize(SIZE, SIZE).webp({ quality: 86, smartSubsample: true, effort: 6, ...options }).toBuffer();
  return { base: await shrink(base), orm: await shrink(orm), normal: await shrink(normal, { quality: 84 }) };
}
