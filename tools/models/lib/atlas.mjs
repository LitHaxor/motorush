// Packs every material of a model into one set of pictures, so it draws in one go.
//
// Three pictures come out: colour, normal, and "orm" in glTF's own order with
// one change. The red channel, which glTF keeps for ambient occlusion, says how
// much of a point is paint - occlusion is baked into the colour instead, where
// it costs nothing. Paint is stored grey, and the game tints it.
import sharp from 'sharp';

const GUTTER = 4;
const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
export const toSrgb = (c) => {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, v)) * 255);
};

async function picture(texture, size, channels = 3) {
  if (!texture) return null;
  let image = sharp(texture.getImage()).resize(size, size, { kernel: 'lanczos3', fit: 'fill' });
  image = channels === 4 ? image.ensureAlpha() : image.removeAlpha();
  return image.toColourspace('srgb').raw().toBuffer();
}

/** Power-of-two squares, biggest first, laid along a Z curve, which packs them tight. */
export function place(sizes, width, height = width) {
  const unit = Math.min(...Object.values(sizes));
  const out = {};
  let at = 0;
  for (const [name, size] of Object.entries(sizes).sort((a, b) => b[1] - a[1])) {
    const cells = (size / unit) ** 2;
    // The curve wanders outside a sheet that is not square. Follow it back in.
    for (; ; at += cells) {
      let [x, y] = [0, 0];
      for (let b = 0; b < 16; b++) {
        x |= ((at >> (2 * b)) & 1) << b;
        y |= ((at >> (2 * b + 1)) & 1) << b;
      }
      if (Math.min(x, y) * unit > Math.max(width, height)) throw new Error(`atlas is full at ${name}`);
      if (x * unit + size > width || y * unit + size > height) continue;
      out[name] = { x: x * unit, y: y * unit, size };
      at += cells;
      break;
    }
  }
  return out;
}

/**
 * Bake a model's materials together and point every part's UVs at the result.
 *
 * `sizes` gives each material its tile, in pixels; anything without pictures of
 * its own gets a swatch. `paint(material, colour, rough, metal)` answers how
 * much of a pixel is paint, 0 to 1. `edit(material, tile)` can draw on a tile
 * before it goes in, and `wear(pictures)` on the whole sheet once every part knows
 * where on it to look. People have hair, which needs `alpha`, and no metal or paint,
 * so nothing to say in `orm`.
 */
export async function bake(doc, parts, { width, height = width, sizes, paint = () => 0, edit, ao = 0.85, alpha = false, orm: withOrm = true, normalScale = 1, wear }) {
  const depth = alpha ? 4 : 3;
  const used = new Set(parts.map((p) => p.mat));
  const mats = doc.getRoot().listMaterials().filter((m) => used.has(m.getName()));
  const want = Object.fromEntries(mats.map((m) => {
    const plain = !m.getBaseColorTexture() && !m.getMetallicRoughnessTexture();
    return [m.getName(), plain ? 32 : sizes[m.getName()] ?? 256];
  }));
  const slots = place(want, width, height);
  const base = Buffer.alloc(width * height * depth);
  const orm = Buffer.alloc(width * height * 3);
  const normal = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) { orm[i * 3 + 1] = 200; normal[i * 3] = 128; normal[i * 3 + 1] = 128; normal[i * 3 + 2] = 255; }

  for (const m of mats) {
    const name = m.getName();
    const { x: left, y: top, size } = slots[name];
    const inner = size - GUTTER * 2;
    const tile = {
      size: inner,
      base: await picture(m.getBaseColorTexture(), inner),
      alpha: alpha && m.getAlphaMode() !== 'OPAQUE' ? await picture(m.getBaseColorTexture(), inner, 4) : null,
      mr: await picture(m.getMetallicRoughnessTexture(), inner),
      occlusion: await picture(m.getOcclusionTexture(), inner),
      normal: await picture(m.getNormalTexture(), inner),
      factor: m.getBaseColorFactor(), rough: m.getRoughnessFactor(), metal: m.getMetallicFactor(),
    };
    await edit?.(name, tile);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // The gutter repeats the edge, so a blurred copy does not pick up the neighbours.
        const s = (Math.min(inner - 1, Math.max(0, y - GUTTER)) * inner + Math.min(inner - 1, Math.max(0, x - GUTTER))) * 3;
        const d = ((top + y) * width + left + x) * 3;
        const c = [0, 1, 2].map((k) => (tile.base ? toLinear[tile.base[s + k]] : 1) * tile.factor[k]);
        const rough = (tile.mr ? tile.mr[s + 1] / 255 : 1) * tile.rough;
        const metal = (tile.mr ? tile.mr[s + 2] / 255 : 1) * tile.metal;
        const shade = tile.occlusion ? 1 - ao + ao * tile.occlusion[s] / 255 : 1;
        const p = paint(name, c, rough, metal, (x - GUTTER) / inner, (y - GUTTER) / inner);
        const o = ((top + y) * width + left + x) * depth;
        for (let k = 0; k < 3; k++) base[o + k] = toSrgb((c[k] * (1 - p) + p) * shade);
        if (alpha) base[o + 3] = tile.alpha ? tile.alpha[s / 3 * 4 + 3] : 255;
        orm[d] = Math.round(p * 255);
        orm[d + 1] = Math.round(Math.min(1, rough) * 255);
        orm[d + 2] = Math.round(Math.min(1, metal) * 255);
        if (tile.normal) for (let k = 0; k < 3; k++) normal[d + k] = tile.normal[s + k];
      }
    }
  }

  let spilled = 0;
  for (const part of parts) {
    const { x, y, size } = slots[part.mat];
    const m = mats.find((q) => q.getName() === part.mat);
    const { mesh } = part;
    if (!m.getBaseColorTexture() && !m.getMetallicRoughnessTexture()) {
      for (let i = 0; i < mesh.uv.length; i += 2) {
        mesh.uv[i] = (x + size / 2) / width;
        mesh.uv[i + 1] = (y + size / 2) / height;
      }
      continue;
    }
    // Slide each triangle back onto the one tile it has; the originals repeat.
    const done = new Uint8Array(mesh.uv.length / 2);
    for (let t = 0; t < mesh.idx.length; t += 3) {
      const tri = [mesh.idx[t], mesh.idx[t + 1], mesh.idx[t + 2]];
      const shift = [0, 1].map((k) => {
        const lo = Math.min(...tri.map((i) => mesh.uv[i * 2 + k]));
        const hi = Math.max(...tri.map((i) => mesh.uv[i * 2 + k]));
        return Math.floor((lo + hi) / 2 - (hi > lo ? 1e-6 : 0));
      });
      for (const i of tri) {
        if (done[i]) continue;
        done[i] = 1;
        for (let k = 0; k < 2; k++) {
          let v = mesh.uv[i * 2 + k] - (shift[k] === 0 ? 0 : shift[k]);
          if (v < -0.01 || v > 1.01) spilled++;
          v = Math.min(1, Math.max(0, v));
          mesh.uv[i * 2 + k] = ((k ? y : x) + GUTTER + v * (size - GUTTER * 2)) / (k ? height : width);
        }
      }
    }
  }
  if (spilled) console.log(`  ${spilled} corners fell outside their picture`);

  await wear?.({ base, orm, normal, width, height, slots });

  const webp = (data, channels = 3) => sharp(data, { raw: { width, height, channels } });
  const how = { quality: 90, smartSubsample: true, effort: 6 };
  return {
    // Colour under see-through pixels is kept, or hair picks up a black outline.
    base: await webp(base, depth).webp({ ...how, exact: alpha }).toBuffer(),
    orm: withOrm ? await webp(orm).webp(how).toBuffer() : null,
    normal: await webp(normal).resize(Math.round(width * normalScale), Math.round(height * normalScale)).webp(how).toBuffer(),
    slots,
  };
}

/** A made-up registration plate, so no real place's or maker's is on show. */
export function plate(width, height, text = 'MR 2K6') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 200 100" preserveAspectRatio="none">
    <rect width="200" height="100" rx="8" fill="#e9e7dc"/><rect x="4" y="4" width="192" height="92" rx="6" fill="none" stroke="#23262c" stroke-width="3"/>
    <text x="100" y="66" font-family="Helvetica,Arial" font-weight="bold" font-size="46" text-anchor="middle" fill="#23262c" textLength="160" lengthAdjust="spacingAndGlyphs">${text}</text></svg>`;
  return sharp(Buffer.from(svg)).removeAlpha();
}
