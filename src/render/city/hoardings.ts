// What is on the billboards, the banners and the street signs. Drawn here, in deep
// colours, for companies and streets there are none of. signs.ts says where on
// the sheet each of them goes.

export type Face = 'serif' | 'sans' | 'round' | 'heavy' | 'script' | 'thin' | 'type';

/** What there is to draw with. */
export interface Brush {
  ctx: CanvasRenderingContext2D;
  font(face: Face, size: number): void;
  /** Letters as big as they can be and still fit. */
  fitted(text: string, face: Face, size: number, wide: number): void;
  chance(): number;
}

type Picture = (b: Brush, w: number, h: number) => void;

const TURN = Math.PI * 2;

function sweep({ ctx }: Brush, w: number, h: number, stops: readonly string[], across = 0.25): void {
  const g = ctx.createLinearGradient(0, 0, w * across, h);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

function disc({ ctx }: Brush, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TURN);
  ctx.fill();
}

function shape({ ctx }: Brush, fill: string, points: readonly (readonly [number, number])[]): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

/** A line of hills, or of rooftops, from one side to the other. */
function ridge(b: Brush, w: number, h: number, y: number, rise: number, fill: string, phase: number): void {
  const line: [number, number][] = [[0, h]];
  for (let x = 0; x <= w; x += 16) line.push([x, y - rise * (0.5 + 0.32 * Math.sin(x / 97 + phase) + 0.18 * Math.sin(x / 41 + phase * 2.7))]);
  line.push([w, h]);
  shape(b, fill, line);
}

/** A headline and what it has to say for itself, from the left. */
function words(b: Brush, head: string, face: Face, size: number, line: string, at: { x: number; y: number; wide: number; ink: string; under?: string }): void {
  const { ctx } = b;
  ctx.textAlign = 'left';
  ctx.fillStyle = at.ink;
  b.fitted(head, face, size, at.wide);
  ctx.fillText(head, at.x, at.y);
  ctx.fillStyle = at.under ?? at.ink;
  b.fitted(line, 'sans', 40, at.wide);
  ctx.fillText(line, at.x + 4, at.y + size * 0.72);
  ctx.textAlign = 'center';
}

/** Two metres to one, for the sides of buildings and the tops of them. */
export const HOARDINGS: readonly Picture[] = [
  (b, w, h) => {
    sweep(b, w, h, ['#d2471b', '#8c1d3f', '#2a0d2c'], 0);
    disc(b, 790, 330, 150, '#ffb648');
    ridge(b, w, h, 470, 90, '#1b0820', 1);
    words(b, 'NO RULES', 'heavy', 128, 'MotoRush · seven kilometres, one winner', { x: 52, y: 128, wide: 560, ink: '#fff4e2' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#0f6a80', '#073b59', '#02131f'], 0);
    // Light coming down through it.
    ctx.globalAlpha = 0.09;
    for (let i = 0; i < 9; i++) shape(b, '#bff2ff', [[360 + i * 74, 0], [400 + i * 74, 0], [300 + i * 120, h], [180 + i * 120, h]]);
    ctx.globalAlpha = 1;
    words(b, 'AQUALIS', 'thin', 150, 'water, from a long way down', { x: 60, y: 250, wide: 720, ink: '#eefcff' });
  },
  (b, w, h) => {
    const { ctx } = b;
    ctx.fillStyle = '#0d0d0f';
    ctx.fillRect(0, 0, w, h);
    // A tread, filling the right of it.
    ctx.strokeStyle = '#26262b';
    ctx.lineWidth = 30;
    for (let i = -2; i < 9; i++) {
      ctx.beginPath();
      ctx.moveTo(660, i * 74);
      ctx.lineTo(790, i * 74 + 110);
      ctx.lineTo(920, i * 74);
      ctx.stroke();
    }
    ctx.fillStyle = '#ff5f0f';
    ctx.fillRect(980, 0, 44, h);
    words(b, 'TARNE', 'heavy', 190, 'tyres. grip is a decision.', { x: 52, y: 220, wide: 560, ink: '#ff5f0f', under: '#e9e4db' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#081330', '#1d2f63', '#a5442b', '#f0a13c'], 0);
    ridge(b, w, h, 500, 40, '#0a0f1d', 2);
    // Somebody on their way over it, with a trail behind.
    ctx.strokeStyle = 'rgba(255,214,160,.5)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(420, 400);
    ctx.quadraticCurveTo(680, 330, 846, 172);
    ctx.stroke();
    ctx.save();
    ctx.translate(858, 160);
    ctx.rotate(-0.78);
    shape(b, '#f6ede0', [[46, 0], [12, -7], [-6, -44], [-18, -44], [-8, -7], [-34, -5], [-42, -18], [-50, -18], [-46, 0], [-50, 18], [-42, 18], [-34, 5], [-8, 7], [-18, 44], [-6, 44], [12, 7]]);
    ctx.restore();
    words(b, 'LONGITUDE', 'thin', 118, 'fly the night line', { x: 56, y: 150, wide: 660, ink: '#fff6e8' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#4a130e', '#23090a']);
    // A cup, from above.
    disc(b, 770, 262, 210, '#e8dcc6');
    disc(b, 770, 262, 150, '#c9b899');
    disc(b, 770, 262, 136, '#2a1109');
    disc(b, 770, 262, 122, '#6b3416');
    ctx.strokeStyle = '#a9662c';
    ctx.lineWidth = 9;
    for (const r of [40, 66, 92]) {
      ctx.beginPath();
      ctx.arc(770, 262, r, 0.4 + r, 3.6 + r);
      ctx.stroke();
    }
    words(b, 'Casa Roja', 'serif', 122, 'roasted slowly, drunk quickly', { x: 52, y: 220, wide: 470, ink: '#f4dfb8' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#c07a26', '#7c3f16'], 0.6);
    disc(b, 870, 120, 60, '#f3c065');
    ctx.fillStyle = '#17120f';
    for (const x of [512, 770]) {
      ctx.beginPath();
      ctx.ellipse(x, 336, 112, 84, 0, 0, TURN);
      ctx.fill();
    }
    ctx.strokeStyle = '#17120f';
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.arc(641, 318, 36, Math.PI * 1.12, Math.PI * 1.88);
    ctx.moveTo(402, 312);
    ctx.lineTo(300, 270);
    ctx.moveTo(880, 312);
    ctx.lineTo(1010, 262);
    ctx.stroke();
    ctx.globalAlpha = 0.35;
    for (const x of [470, 728]) shape(b, '#e7a34a', [[x, 278], [x + 30, 272], [x - 8, 372], [x - 38, 366]]);
    ctx.globalAlpha = 1;
    words(b, 'HALCYON', 'thin', 112, 'look further', { x: 52, y: 110, wide: 560, ink: '#fff3da' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#15181d', '#060709']);
    ctx.save();
    ctx.translate(780, 256);
    ctx.strokeStyle = '#c99b45';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(0, 0, 196, 0, TURN);
    ctx.stroke();
    for (let i = 0; i < 60; i++) {
      ctx.save();
      ctx.rotate((i * TURN) / 60);
      ctx.fillStyle = '#e3bd6d';
      ctx.fillRect(i % 5 ? -1.5 : -4, -182, i % 5 ? 3 : 8, i % 5 ? 10 : 30);
      ctx.restore();
    }
    for (const [turn, long, wide] of [[-0.98, 104, 11], [0.72, 152, 8], [2.6, 168, 3]] as const) {
      ctx.save();
      ctx.rotate(turn);
      ctx.fillStyle = wide === 3 ? '#c8372c' : '#f1e3c4';
      ctx.fillRect(-wide / 2, -long, wide, long + 18);
      ctx.restore();
    }
    ctx.restore();
    disc(b, 780, 256, 11, '#c99b45');
    words(b, 'SOLVANE', 'thin', 118, 'time, kept', { x: 56, y: 236, wide: 470, ink: '#eed9a8' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#101638', '#060818']);
    for (let i = 0; i < 34; i++) {
      const tall = 40 + 210 * Math.abs(Math.sin(i * 0.62) * Math.cos(i * 0.23 + 0.7));
      for (let y = 0; y < tall; y += 16) {
        ctx.fillStyle = y > 170 ? '#e6322c' : y > 100 ? '#f0862a' : '#f2bb3a';
        ctx.fillRect(24 + i * 29, 488 - y, 21, 11);
      }
    }
    words(b, 'MERIDIAN 98.4', 'round', 108, 'all night, every night', { x: 52, y: 108, wide: 820, ink: '#fdf2d6' });
  },
  (b, w, h) => {
    const { ctx } = b;
    ctx.fillStyle = '#0c3539';
    ctx.fillRect(0, 0, w, h);
    // Half circles, for sails or for sunsets.
    const hues = ['#d8912c', '#b43e22', '#e9d8b0', '#155a5c'];
    for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) {
      ctx.fillStyle = hues[(i * 3 + k) % 4]!;
      ctx.beginPath();
      ctx.arc(576 + i * 128, 64 + k * 128, 62, (((i + k) % 2) * Math.PI) / 1, (((i + k) % 2) * Math.PI) / 1 + Math.PI);
      ctx.fill();
    }
    words(b, 'HARBOUR', 'heavy', 122, '', { x: 48, y: 130, wide: 440, ink: '#f3e4be' });
    words(b, 'NIGHTS', 'heavy', 122, 'music on the quay · 12–14 June', { x: 48, y: 258, wide: 440, ink: '#e79a2f', under: '#f3e4be' });
  },
  (b, w, h) => {
    sweep(b, w, h, ['#6f8794', '#a9b4b3', '#56707c'], 0);
    disc(b, 868, 132, 46, '#e9ece6');
    ridge(b, w, h, 330, 90, '#5b7581', 0.4);
    ridge(b, w, h, 390, 90, '#3d5662', 2.2);
    ridge(b, w, h, 450, 80, '#21363f', 4.1);
    ridge(b, w, h, 505, 60, '#0c171c', 5.6);
    words(b, 'SALTMARSH', 'serif', 112, 'the new album by The Long Haul', { x: 54, y: 118, wide: 600, ink: '#0f1c22' });
  },
  (b, w, h) => {
    const { ctx } = b;
    ctx.fillStyle = '#e0a011';
    ctx.fillRect(0, 0, w, h);
    for (let x = -40; x < w + 60; x += 92) {
      shape(b, '#161412', [[x, h], [x + 46, h], [x + 92, h - 74], [x + 46, h - 74]]);
      shape(b, '#161412', [[x, 46], [x + 46, 46], [x + 74, 0], [x + 28, 0]]);
    }
    words(b, 'OTTO’S GARAGE', 'heavy', 148, 'if it rolls, we fix it', { x: 56, y: 214, wide: 910, ink: '#161412' });
  },
  (b, w, h) => {
    const { ctx } = b;
    sweep(b, w, h, ['#7d1017', '#29070b', '#0b0506'], 0.8);
    // A bike, as few lines of it as will do.
    ctx.strokeStyle = '#f4e9dc';
    ctx.lineCap = 'round';
    ctx.lineWidth = 11;
    for (const x of [560, 856]) {
      ctx.beginPath();
      ctx.arc(x, 368, 76, 0, TURN);
      ctx.stroke();
    }
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(560, 368);
    ctx.lineTo(668, 330);
    ctx.lineTo(730, 366);
    ctx.lineTo(796, 246);
    ctx.moveTo(856, 368);
    ctx.lineTo(778, 214);
    ctx.lineTo(738, 206);
    ctx.stroke();
    ctx.fillStyle = '#e5262c';
    ctx.beginPath();
    ctx.moveTo(500, 262);
    ctx.quadraticCurveTo(620, 286, 668, 262);
    ctx.quadraticCurveTo(720, 196, 800, 232);
    ctx.quadraticCurveTo(786, 300, 690, 316);
    ctx.quadraticCurveTo(580, 316, 500, 262);
    ctx.fill();
    ctx.lineCap = 'butt';
    words(b, 'ORRIN 900', 'heavy', 124, 'built for the last bend', { x: 52, y: 112, wide: 640, ink: '#fff2e4' });
  },
];

// ----------------------------------------------------------------- banners

interface Pennant { name: string; cloth: string; band: string; ink: string; emblem: Picture }

const beads = (b: Brush, points: readonly (readonly [number, number, number])[], ink: string): void => {
  for (const [x, y, r] of points) disc(b, x, y, r, ink);
};

/** Down a lamp post, a third as wide as it is long. In the order of `PENNANT`. */
const PENNANTS: readonly Pennant[] = [
  {
    name: 'DOWNTOWN', cloth: '#13233f', band: '#c8912f', ink: '#f2e6cb',
    emblem: (b) => {
      const { ctx } = b;
      ctx.fillStyle = '#c8912f';
      for (const [x, w, h] of [[50, 32, 70], [88, 36, 122], [130, 28, 92], [164, 42, 54]] as const) ctx.fillRect(x, 170 - h, w, h);
    },
  },
  {
    name: 'THE FOUNDRY', cloth: '#6d2418', band: '#1c1614', ink: '#f0dcc0',
    emblem: (b) => {
      beads(b, Array.from({ length: 10 }, (_, i) => [128 + 50 * Math.cos((i * TURN) / 10), 110 + 50 * Math.sin((i * TURN) / 10), 14] as const), '#1c1614');
      disc(b, 128, 110, 50, '#1c1614');
      disc(b, 128, 110, 24, '#6d2418');
    },
  },
  {
    name: 'OLD QUARTER', cloth: '#1d4231', band: '#c9a14a', ink: '#f3e7c8',
    emblem: (b) => {
      const { ctx } = b;
      ctx.strokeStyle = '#c9a14a';
      ctx.lineWidth = 13;
      ctx.beginPath();
      ctx.moveTo(76, 172);
      ctx.lineTo(76, 100);
      ctx.arc(128, 100, 52, Math.PI, 0);
      ctx.lineTo(180, 172);
      ctx.stroke();
    },
  },
  {
    name: 'LANTERN ROW', cloth: '#130f14', band: '#c4201f', ink: '#ffcf6e',
    emblem: (b) => {
      const { ctx } = b;
      ctx.fillStyle = '#c4201f';
      ctx.beginPath();
      ctx.ellipse(128, 106, 58, 46, 0, 0, TURN);
      ctx.fill();
      ctx.fillStyle = '#ffcf6e';
      ctx.fillRect(100, 54, 56, 9);
      ctx.fillRect(100, 149, 56, 9);
      ctx.fillRect(125, 158, 6, 26);
    },
  },
  {
    name: 'THE DOCKS', cloth: '#1f3c50', band: '#d9641c', ink: '#efe9da',
    emblem: (b) => {
      const { ctx } = b;
      ctx.strokeStyle = '#d9641c';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(128, 62, 15, 0, TURN);
      ctx.moveTo(128, 78);
      ctx.lineTo(128, 174);
      ctx.moveTo(96, 100);
      ctx.lineTo(160, 100);
      ctx.moveTo(76, 126);
      ctx.quadraticCurveTo(84, 172, 128, 174);
      ctx.quadraticCurveTo(172, 172, 180, 126);
      ctx.stroke();
    },
  },
  {
    name: 'NEW TOWN', cloth: '#2c2f33', band: '#bf7a1f', ink: '#ece7dc',
    emblem: (b) => {
      const { ctx } = b;
      for (const [x, y, c] of [[72, 116, '#bf7a1f'], [132, 116, '#8e9a94'], [102, 56, '#ece7dc']] as const) {
        ctx.fillStyle = c;
        ctx.fillRect(x, y, 52, 52);
      }
    },
  },
  {
    name: 'HARBOUR NIGHTS', cloth: '#0c3b3f', band: '#d8912c', ink: '#f3e4be',
    emblem: (b) => {
      const { ctx } = b;
      for (const [y, c] of [[104, '#d8912c'], [146, '#b43e22'], [188, '#e9d8b0']] as const) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(128, y, 56, Math.PI, 0);
        ctx.fill();
      }
    },
  },
  {
    name: 'MOTORUSH', cloth: '#d2451a', band: '#16130f', ink: '#fff4e4',
    emblem: (b) => {
      const { ctx } = b;
      for (let i = 0; i < 6; i++) for (let k = 0; k < 4; k++) {
        ctx.fillStyle = (i + k) % 2 ? '#fff4e4' : '#16130f';
        ctx.fillRect(38 + i * 30, 56 + k * 30, 30, 30);
      }
    },
  },
];

export const PENNANT = { downtown: 0, brick: 1, terrace: 2, neon: 3, port: 4, modern: 5, festival: 6, race: 7 } as const;

export function pennant(b: Brush, i: number, w: number, h: number): void {
  const { name, cloth, band, ink, emblem } = PENNANTS[i]!;
  const { ctx } = b;
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, w, 26);
  ctx.fillRect(0, h - 58, w, 58);
  emblem(b, w, h);
  ctx.save();
  ctx.translate(w / 2 + 6, 456);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = ink;
  b.fitted(name, 'round', 118, 460);
  ctx.fillText(name, 0, 0);
  ctx.restore();
}
export const PENNANT_COUNT = PENNANTS.length;

/** Hung over the street, eight times as long as they are deep: what, on what, in what. */
export const STRUNG: readonly (readonly [string, string, string, Face])[] = [
  ['DOWNTOWN AFTER DARK', '#13233f', '#f0c25c', 'round'],
  ['FOUNDRY ARTS WEEK', '#6d2418', '#f0dcc0', 'heavy'],
  ['Old Quarter Street Fair', '#1d4231', '#f3e7c8', 'serif'],
  ['LANTERN ROW NIGHT MARKET', '#b01c1c', '#ffd98a', 'heavy'],
  ['SUNDAY MARKET ON THE QUAY', '#1f3c50', '#efe9da', 'round'],
  ['NEW TOWN SUMMER LIBRARY', '#2c2f33', '#e9a63c', 'round'],
  ['HARBOUR NIGHTS · 12–14 JUNE', '#0c3b3f', '#f3e4be', 'heavy'],
  ['ROAD CLOSED FOR THE RACE', '#d2451a', '#fff4e4', 'heavy'],
];

export function strung(b: Brush, i: number, w: number, h: number): void {
  const [text, cloth, ink, face] = STRUNG[i]!;
  const { ctx } = b;
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = ink;
  b.fitted(text, face, 78, w - 90);
  ctx.fillText(text, w / 2, h / 2 + 4);
}

// ------------------------------------------------------------ street names

export const STREETS = [
  'COPPER STREET', 'MILL ROAD', 'HARBOUR ROW', 'LANTERN LANE', 'FERN STREET', 'ORCHARD ROW', 'SALT WHARF', 'QUAY STREET',
  'FOUNDRY LANE', 'CHAPEL HILL', 'NORTH PARADE', 'TAILORS COURT', 'EAST FOURTH', 'ANCHOR YARD', 'VIADUCT ROAD', 'MARKET SQUARE',
] as const;

export function streetName(b: Brush, i: number, w: number, h: number): void {
  const { ctx } = b;
  ctx.fillStyle = i % 2 ? '#123f7a' : '#14523a';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#eef0ec';
  ctx.lineWidth = 3;
  ctx.strokeRect(6, 6, w - 12, h - 12);
  ctx.fillStyle = '#f4f5f1';
  b.fitted(STREETS[i]!, 'sans', 34, w - 34);
  ctx.fillText(STREETS[i]!, w / 2, h / 2 + 2);
}

/** The edge of an awning, and what they sell under it. */
export const VALANCES = [
  { cloth: 0x8e2f24, text: 'COFFEE · BREAD · CAKES' }, { cloth: 0x2c5b41, text: 'FRUIT & VEGETABLES' },
  { cloth: 0x24405f, text: 'BOOKS · PAPER · INK' }, { cloth: 0xa67a22, text: 'BAKED THIS MORNING' },
  { cloth: 0x5d2a42, text: 'BISTRO' }, { cloth: 0x37474b, text: 'TOOLS · KEYS · REPAIRS' },
  { cloth: 0xa04a24, text: 'FLOWERS DAILY' }, { cloth: 0x1f5a5f, text: 'BAR & GRILL' },
] as const;

export function valance(b: Brush, i: number, w: number, h: number): void {
  const { cloth, text } = VALANCES[i]!;
  const { ctx } = b;
  ctx.fillStyle = `#${cloth.toString(16).padStart(6, '0')}`;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f4ead2';
  b.fitted(text, 'serif', 42, w - 30);
  ctx.fillText(text, w / 2, h / 2 + 3);
}
