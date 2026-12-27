// Every sign in every town, on one sheet: shop names, blade signs, neon,
// billboards and traffic signs. Drawn once, when the game loads.
//
// All of the names are made up.

import * as THREE from 'three';
import { GLOW_GLSL } from './glow';
import type { TownUniforms } from './solid';

const W = 2048;
const H = 4096;

type Face = 'serif' | 'sans' | 'round' | 'heavy' | 'script' | 'thin' | 'type';
const FACES: Record<Face, string> = {
  serif: '600 SIZEpx Georgia, "Times New Roman", serif',
  sans: '600 SIZEpx "Helvetica Neue", Helvetica, Arial, sans-serif',
  round: '700 SIZEpx "Avenir Next", "Trebuchet MS", Verdana, sans-serif',
  heavy: '900 SIZEpx Impact, "Arial Black", sans-serif',
  script: 'italic 600 SIZEpx "Snell Roundhand", "Brush Script MT", "Segoe Script", cursive',
  thin: '300 SIZEpx "Avenir Next", "Helvetica Neue", Helvetica, sans-serif',
  type: '700 SIZEpx "American Typewriter", "Courier New", monospace',
};

/** Name, letters, board, face, and a second line if there is one. */
type Fascia = [string, string, string, Face, string?];

/** Painted boards and backlit letters. */
const PAINTED: Fascia[] = [
  ['Café Lumen', '#f4e8cf', '#20342d', 'serif', 'coffee · bread · quiet'],
  ['OSTERIA VOLPE', '#f3d9a4', '#5b1f1c', 'serif'],
  ['Brook & Thorn', '#23211d', '#d9cfb9', 'serif', 'booksellers'],
  ['MERIDIAN', '#ffffff', '#17212e', 'thin'],
  ['Nonna Pia', '#fff3dc', '#23613c', 'script'],
  ['HALCYON', '#1c1c1c', '#e9e4da', 'thin', 'eyewear'],
  ['Pâtisserie Odile', '#6d3b4e', '#f3d7dc', 'script'],
  ['DELL’ARCO', '#f7f0e2', '#8a2f22', 'serif', 'ristorante'],
  ['Kettle & Crumb', '#ffe9b8', '#29506d', 'round'],
  ['FERN STREET MARKET', '#f6f2e6', '#2e5a34', 'round'],
  ['Marlow Pharmacy', '#ffffff', '#127a52', 'sans'],
  ['ATLAS HARDWARE', '#ffdf5c', '#1b1d21', 'heavy'],
  ['Lin’s Laundry', '#1f4b78', '#e8eef2', 'round'],
  ['THE COPPER HARE', '#e8b770', '#1f1a17', 'serif', 'public house'],
  ['Bakkerij Zon', '#51331d', '#f0c572', 'round'],
  ['NORTHLIGHT', '#f1f1ee', '#3b4148', 'sans', 'studio'],
  ['Tabac du Pont', '#fff', '#a4201f', 'sans'],
  ['Orchard Row', '#2d3b24', '#dfe3cc', 'serif', 'fruit & veg'],
  ['CORNER 24H', '#ffffff', '#c22a2a', 'heavy'],
  ['Maison Verel', '#e9d9b0', '#141414', 'thin'],
  ['PELLEGRINO & FIGLI', '#e8e1cf', '#3a4a3b', 'serif', 'barbers since 1962'],
  ['Tide & Anchor', '#dfeaf0', '#1c3a52', 'serif', 'fish · chips'],
  ['VELO VELO', '#101010', '#f2c230', 'heavy'],
  ['Little Saigon Kitchen', '#fff0cf', '#a3331e', 'round'],
  ['GRANGE BANK', '#f5f5f5', '#24324a', 'serif'],
  ['Papelería Sol', '#3c2a12', '#efb63f', 'round'],
  ['OAKES TAILORS', '#c9b98d', '#22262b', 'serif'],
  ['Mr Pickle', '#fdf6d8', '#4c7a34', 'round', 'deli'],
  ['STANDARD FREIGHT', '#e9e4d6', '#35506b', 'heavy'],
  ['HARBOUR COLD STORE', '#ffffff', '#4d5a61', 'heavy'],
  ['DOCKSIDE SUPPLY CO.', '#f0c94f', '#2a2a28', 'heavy'],
  ['KESTREL WORKS', '#2b2b2b', '#c9c2b3', 'type'],
  ['The Ash Tree', '#f0e2bd', '#2f4531', 'serif', 'inn & dining'],
  ['Village Stores', '#fff8e6', '#75372a', 'serif', 'post office'],
  ['Hofladen', '#fff', '#4c6b2e', 'round', 'milch · eier · käse'],
  ['Taverna Kyma', '#ffffff', '#2467a4', 'round'],
];

/** Tubes on a dark board. The third entry is the second colour. */
const NEON: Fascia[] = [
  ['PARADISO', '#ff3d7f', '#38e1ff', 'heavy'],
  ['Blue Orchid', '#4ac8ff', '#ff5fc4', 'script'],
  ['OPEN LATE', '#ff4a2e', '#ffe04a', 'round'],
  ['LUCKY 88', '#ffcf3d', '#ff3b3b', 'heavy'],
  ['Moonlight Lounge', '#c98bff', '#58f0d0', 'script'],
  ['RAMEN', '#ff5a36', '#ffffff', 'heavy'],
  ['ARCADIA', '#40ffb3', '#ff4fd0', 'round'],
  ['Club Vertigo', '#ff44c0', '#6a7bff', 'script'],
  ['NOODLE BAR', '#ff9a3c', '#51e8ff', 'round'],
  ['THE STARDUST', '#ffe27a', '#ff4d6d', 'heavy'],
  ['Karaoke Box', '#7cf6ff', '#ff66a8', 'round'],
  ['HOTEL ROYALE', '#ff3131', '#ffd36b', 'heavy'],
  ['TATTOO', '#ff3fa0', '#52ffa8', 'heavy'],
  ['Billiards', '#6dff8c', '#ffe25e', 'script'],
  ['COCKTAILS', '#ff70d2', '#66d9ff', 'round'],
  ['JAZZ CELLAR', '#8fa3ff', '#ffb14a', 'round'],
  ['PIZZA', '#ff4d2a', '#7dff9a', 'heavy'],
  ['CINEMA LUX', '#fff0b8', '#ff3a5e', 'heavy'],
  ['Dragon Palace', '#ff5533', '#ffd24a', 'script'],
  ['GRAND CASINO', '#ffd84a', '#ff3f6c', 'heavy'],
];

/** Blade signs, read down. */
const BLADES: [string, string, string, boolean][] = [
  ['HOTEL', '#ff3b3b', '#160b0e', true], ['BAR', '#46d9ff', '#0a1016', true], ['CASINO', '#ffd23f', '#1a0d08', true],
  ['カラオケ', '#ff5fd0', '#120a16', true], ['CLUB', '#b478ff', '#0d0a18', true], ['拉麺', '#ff6a3a', '#170b08', true],
  ['DINER', '#5cffb0', '#08140f', true], ['LIVE', '#ff4584', '#170a10', true], ['OPEN', '#66f0ff', '#081216', true],
  ['SPA', '#ff9ad8', '#160b13', true], ['MOTEL', '#ffb13d', '#160e06', true], ['BINGO', '#7dff6a', '#0a1408', true],
  ['酒場', '#ff4a3a', '#160909', true], ['SHOW', '#ffe45c', '#15120a', true], ['CAFÉ', '#ff8f5a', '#160d09', true], ['24H', '#66ff9e', '#08140d', true],
  ['HOTEL', '#f6efe0', '#29364a', false], ['CAFÉ', '#3a2a1c', '#e8d6b4', false], ['BAR', '#f1d9a6', '#401c1a', false],
  ['LIBRI', '#ffffff', '#2b4a5e', false], ['PARK', '#ffffff', '#1c5fb0', false], ['GYM', '#111111', '#f1c531', false],
  ['BIKES', '#ffffff', '#c13b2a', false], ['MARKET', '#fdf3d8', '#2f5b36', false], ['PUB', '#e9c583', '#1d2a22', false],
  ['ROOMS', '#2b2b2b', '#dcd2bd', false], ['TAXI', '#141414', '#f2c21f', false], ['DENTAL', '#1d6f8c', '#eef3f4', false],
  ['STUDIO', '#f4f4f4', '#3c3c42', false], ['BANK', '#f1e7cc', '#273247', false], ['TOOLS', '#ffd84a', '#232323', false], ['VINO', '#f2e3e6', '#5a1f33', false],
];

export interface Cell { u: number; v: number; w: number; h: number }

const cell = (x: number, y: number, w: number, h: number): Cell => ({
  u: (x + 2) / W, v: (y + 2) / H, w: (w - 4) / W, h: (h - 4) / H,
});
const fascia = (i: number): Cell => cell((i % 4) * 512, Math.floor(i / 4) * 128, 512, 128);

/** Where each kind of sign is on the sheet. */
export const SIGNS = {
  painted: PAINTED.map((_, i) => fascia(i)),
  neon: NEON.map((_, i) => fascia(PAINTED.length + i)),
  neonBlade: BLADES.slice(0, 16).map((_, i) => cell(i * 128, 2048, 128, 512)),
  blade: BLADES.slice(16).map((_, i) => cell(i * 128, 2560, 128, 512)),
  wide: [cell(0, 3072, 1024, 512), cell(1024, 3072, 1024, 512)],
  square: [0, 1, 2, 3].map((i) => cell(i * 512, 3584, 512, 512)),
  icon: Array.from({ length: 32 }, (_, i) => cell((i % 16) * 128, 1792 + Math.floor(i / 16) * 128, 128, 128)),
} as const;

/** The colours a neon sign throws on the street, for the lamps to borrow. */
export const NEON_LIGHT: readonly number[] = NEON.map(([, colour]) => parseInt(colour.slice(1), 16));
export const BLADE_LIGHT: readonly number[] = BLADES.slice(0, 16).map(([, colour]) => parseInt(colour.slice(1), 16));

/** Shops of a kind, as indices into `painted`. */
export const TRADES = {
  cafe: [0, 4, 6, 8, 14, 27, 32, 35],
  dinner: [1, 7, 13, 21, 23, 35],
  shop: [2, 3, 5, 9, 10, 11, 12, 15, 16, 17, 18, 19, 20, 22, 24, 25, 26],
  works: [28, 29, 30, 31, 11],
  village: [32, 33, 34, 35, 14, 21],
} as const;

export const ICON = { parking: 0, noEntry: 1, bus: 2, crossing: 3, fifty: 4, oneWay: 5, pharmacy: 6, cup: 7, plate: 8, stop: 16, giveWay: 17, keepRight: 18, metro: 19, taxi: 20, tram: 21, info: 22, charge: 23 } as const;

export function drawSigns(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const font = (face: Face, size: number): void => { ctx.font = FACES[face].replace('SIZE', String(size)); };
  /** As big as it can be and still fit. */
  const fitted = (text: string, face: Face, size: number, wide: number): void => {
    font(face, size);
    const w = ctx.measureText(text).width;
    if (w > wide) font(face, Math.floor((size * wide) / w));
  };
  // A stream of its own, so that the sheet is the same for everyone.
  let roll = 7;
  const chance = (): number => {
    roll = (roll * 16807) % 2147483647;
    return roll / 2147483647;
  };
  const worn = (x: number, y: number, w: number, h: number): void => {
    for (let i = 0; i < 26; i++) {
      ctx.globalAlpha = 0.03 + chance() * 0.07;
      ctx.fillStyle = chance() > 0.5 ? '#000' : '#fff';
      ctx.fillRect(x + chance() * w, y, 1 + chance() * 5, h);
    }
    ctx.globalAlpha = 1;
  };

  PAINTED.forEach(([name, ink, board, face, under], i) => {
    const x = (i % 4) * 512;
    const y = Math.floor(i / 4) * 128;
    ctx.fillStyle = board;
    ctx.fillRect(x, y, 512, 128);
    worn(x, y, 512, 128);
    ctx.fillStyle = ink;
    fitted(name, face, under ? 62 : 74, 440);
    ctx.fillText(name, x + 256, y + (under ? 50 : 66));
    if (under) {
      font(face === 'script' ? 'serif' : face, 24);
      ctx.fillText(under, x + 256, y + 100);
    }
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 3;
    if (i % 3 === 0) ctx.strokeRect(x + 10, y + 10, 492, 108);
    ctx.globalAlpha = 1;
  });

  const tubes = (text: string, x: number, y: number, colour: string, face: Face, size: number, wide: number): void => {
    fitted(text, face, size, wide);
    ctx.shadowColor = colour;
    ctx.strokeStyle = colour;
    ctx.lineJoin = 'round';
    for (const [blur, line, alpha] of [[26, 7, 0.55], [10, 6, 0.9]] as const) {
      ctx.shadowBlur = blur;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = line;
      ctx.strokeText(text, x, y);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.6;
    ctx.strokeText(text, x, y);
    ctx.globalAlpha = 1;
  };
  NEON.forEach(([name, one, two, face], n) => {
    const i = PAINTED.length + n;
    const x = (i % 4) * 512;
    const y = Math.floor(i / 4) * 128;
    ctx.fillStyle = '#0c0b10';
    ctx.fillRect(x, y, 512, 128);
    tubes(name, x + 256, y + 66, one, face, 78, 430);
    ctx.shadowColor = two;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = two;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(x + 14, y + 12, 484, 104, 22);
    ctx.stroke();
    ctx.shadowBlur = 0;
  });

  BLADES.forEach(([name, ink, board, neon], i) => {
    const x = (i % 16) * 128;
    const y = 2048 + Math.floor(i / 16) * 512;
    ctx.fillStyle = board;
    ctx.fillRect(x, y, 128, 512);
    if (!neon) worn(x, y, 128, 512);
    const letters = [...name];
    const step = Math.min(112, 460 / letters.length);
    letters.forEach((letter, k) => {
      const ly = y + 256 + (k - (letters.length - 1) / 2) * step;
      if (neon) tubes(letter, x + 64, ly, ink, 'heavy', Math.min(94, step), 96);
      else {
        ctx.fillStyle = ink;
        fitted(letter, 'heavy', Math.min(90, step), 96);
        ctx.fillText(letter, x + 64, ly);
      }
    });
    ctx.strokeStyle = ink;
    ctx.lineWidth = neon ? 5 : 3;
    ctx.shadowColor = ink;
    ctx.shadowBlur = neon ? 14 : 0;
    ctx.strokeRect(x + 9, y + 9, 110, 494);
    ctx.shadowBlur = 0;
  });

  // ------------------------------------------------------------- hoardings
  const sweep = (x: number, y: number, w: number, h: number, from: string, to: string, down = false): void => {
    const g = ctx.createLinearGradient(x, y, down ? x : x + w, y + h);
    g.addColorStop(0, from);
    g.addColorStop(1, to);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  };
  const clipped = (x: number, y: number, w: number, h: number, draw: () => void): void => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    draw();
    ctx.restore();
  };
  clipped(0, 3072, 1024, 512, () => {
    sweep(0, 3072, 1024, 512, '#ff7a3c', '#7b1f5c', true);
    ctx.fillStyle = '#ffd27a';
    ctx.beginPath();
    ctx.arc(720, 3400, 150, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a0f2e';
    ctx.beginPath();
    ctx.moveTo(0, 3500);
    for (let x = 0; x <= 1024; x += 32) ctx.lineTo(x, 3470 + Math.sin(x / 90) * 28 + Math.sin(x / 37) * 9);
    ctx.lineTo(1024, 3584);
    ctx.lineTo(0, 3584);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    font('heavy', 118);
    ctx.fillText('NO RULES', 50, 3190);
    font('sans', 40);
    ctx.fillText('MotoRush · seven kilometres, one winner', 54, 3286);
    ctx.textAlign = 'center';
  });
  clipped(1024, 3072, 1024, 512, () => {
    sweep(1024, 3072, 1024, 512, '#0d2d4f', '#1fa3a0');
    ctx.fillStyle = 'rgba(255,255,255,.16)';
    for (let i = 0; i < 24; i++) {
      ctx.beginPath();
      ctx.arc(1024 + chance() * 1024, 3072 + chance() * 512, 10 + chance() * 60, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#eafcff';
    font('thin', 130);
    ctx.fillText('AQUALIS', 1536, 3290);
    font('sans', 38);
    ctx.fillText('water, from a long way down', 1536, 3400);
  });
  const squares: [string, string, string, string, string, Face][] = [
    ['#f7c531', '#e2602c', '#241510', 'FRESH', 'every single morning', 'heavy'],
    ['#211a4a', '#b12d8d', '#ffe9ff', 'NOVA', 'the new sound of night', 'thin'],
    ['#e8e4da', '#c7bda8', '#26231f', 'Maison Verel', 'spring, and everything after', 'serif'],
    ['#083b2f', '#1a8a5a', '#eafff2', 'GO', 'electric, by the minute', 'heavy'],
  ];
  squares.forEach(([a, b, ink, head, line, face], i) => {
    clipped(i * 512, 3584, 512, 512, () => {
      sweep(i * 512, 3584, 512, 512, a, b, true);
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = ink;
      for (let k = 0; k < 7; k++) {
        ctx.beginPath();
        ctx.ellipse(i * 512 + 256, 4000, 60 + k * 44, 30 + k * 26, 0, 0, Math.PI * 2);
        if (k % 2) ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = ink;
      fitted(head, face, 170, 440);
      ctx.fillText(head, i * 512 + 256, 3740);
      font('sans', 32);
      ctx.fillText(line, i * 512 + 256, 3860);
    });
  });

  // ----------------------------------------------------------------- icons
  const icon = (i: number, draw: (x: number, y: number) => void): void => {
    const x = (i % 16) * 128;
    const y = 1792 + Math.floor(i / 16) * 128;
    ctx.fillStyle = '#9ea3a6';
    ctx.fillRect(x, y, 128, 128);
    clipped(x, y, 128, 128, () => draw(x + 64, y + 64));
  };
  const plate = (colour: string, text: string, ink = '#fff', size = 84) => (x: number, y: number): void => {
    ctx.fillStyle = colour;
    ctx.fillRect(x - 64, y - 64, 128, 128);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 5;
    ctx.strokeRect(x - 57, y - 57, 114, 114);
    ctx.fillStyle = ink;
    fitted(text, 'sans', size, 96);
    ctx.fillText(text, x, y + 5);
  };
  const ring = (text: string) => (x: number, y: number): void => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 64, y - 64, 128, 128);
    ctx.fillStyle = '#c1121f';
    ctx.beginPath();
    ctx.arc(x, y, 63, 0, 7);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x, y, 47, 0, 7);
    ctx.fill();
    ctx.fillStyle = '#111';
    font('sans', 58);
    ctx.fillText(text, x, y + 4);
  };
  icon(ICON.parking, plate('#1b5fb4', 'P'));
  icon(ICON.noEntry, (x, y) => {
    ctx.fillStyle = '#c1121f';
    ctx.fillRect(x - 64, y - 64, 128, 128);
    ctx.fillStyle = '#fff';
    ctx.fillRect(x - 46, y - 11, 92, 22);
  });
  icon(ICON.bus, plate('#1e6b3c', 'BUS', '#fff', 60));
  icon(ICON.crossing, (x, y) => {
    ctx.fillStyle = '#1b5fb4';
    ctx.fillRect(x - 64, y - 64, 128, 128);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(x, y - 54);
    ctx.lineTo(x + 54, y + 46);
    ctx.lineTo(x - 54, y + 46);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.fillRect(x - 6, y - 22, 12, 32);
    ctx.fillRect(x - 24, y + 30, 48, 6);
    ctx.beginPath();
    ctx.arc(x, y - 30, 8, 0, 7);
    ctx.fill();
  });
  icon(ICON.fifty, ring('50'));
  icon(ICON.oneWay, plate('#1b5fb4', '↑'));
  icon(ICON.pharmacy, plate('#0d8a4b', '✚'));
  icon(ICON.cup, plate('#4a2c1c', '☕', '#f4e2c4', 76));
  icon(ICON.stop, plate('#b3141c', 'STOP', '#fff', 46));
  icon(ICON.giveWay, plate('#f2f2f0', '▽', '#c1121f', 96));
  icon(ICON.keepRight, plate('#1b5fb4', '↘'));
  icon(ICON.metro, plate('#b3272d', 'M'));
  icon(ICON.taxi, plate('#f2c21f', 'TAXI', '#141414', 46));
  icon(ICON.tram, plate('#6b2a7a', 'T'));
  icon(ICON.info, plate('#1b5fb4', 'i'));
  icon(ICON.charge, plate('#2a9d6a', '⚡', '#fff', 76));

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.anisotropy = 8;
  return tex;
}

/** Collects signs into one mesh. */
export class Signs {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly glow: number[] = [];
  private readonly index: number[] = [];
  count = 0;

  /**
   * One flat sign, its middle at `x`, `y`, `z`. `glow` is how hard it burns at
   * night: 0 for paint, 1 for a lit box, 3 for neon.
   */
  add(c: Cell, x: number, y: number, z: number, w: number, h: number, yaw: number, glow: number, flip = false): void {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const first = this.count;
    for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) {
      this.position.push(x + a * w * cos, y + b * h, z - a * w * sin);
      this.normal.push(sin, 0, cos);
      this.uv.push(c.u + (flip ? 0.5 - a : a + 0.5) * c.w, c.v + (0.5 - b) * c.h);
      this.glow.push(glow);
      this.count++;
    }
    this.index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('burn', new THREE.Float32BufferAttribute(this.glow, 1));
    geo.setIndex(this.index);
    geo.computeBoundingSphere();
    return geo;
  }
}

export function signMaterial(sheet: THREE.Texture, { glow, night }: TownUniforms, clock: { value: number }): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: sheet, roughness: 0.55, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow.uniforms, { nightLevel: night, clock });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float burn;\nvarying float vBurn;\nvarying vec3 vAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvBurn = burn;\nvAt = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float nightLevel;
uniform float clock;
varying float vBurn;
varying vec3 vAt;
${GLOW_GLSL}`)
      .replace('#include <emissivemap_fragment>', `
// Neon is on all day, for what good it does. The odd tube is failing.
float faulty = step(0.94, fract(vAt.x * 0.37 + vAt.z * 0.21)) * step(2.0, vBurn);
float flicker = 1.0 - faulty * step(0.55, fract(sin(floor(clock * 14.0)) * 43.7));
totalEmissiveRadiance = diffuseColor.rgb * vBurn * mix(vBurn > 2.0 ? 0.5 : 0.0, 1.6, nightLevel) * flicker;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, inverseTransformDirection(normal, viewMatrix));`);
  };
  material.customProgramCacheKey = () => 'town-signs';
  return material;
}
