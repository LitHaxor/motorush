// What is printed on the road signs.
//
// Drawn once each and shared by every copy along the road. Shapes and colours
// are the ones used the world over; the places they point to are not anywhere.

import * as THREE from 'three';

const YELLOW = '#f2b705';
const BLACK = '#14161a';
const WHITE = '#f1f1ec';
const RED = '#c4161c';
const BLUE = '#10498f';
const GREEN = '#0c5c3a';

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** Draw a face, then give it the weather every sign on a pole has had. */
function face(w: number, h: number, draw: Draw): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  draw(ctx, w, h);
  ctx.globalCompositeOperation = 'source-atop';
  const rain = ctx.createLinearGradient(0, 0, 0, h);
  rain.addColorStop(0, 'rgba(40,34,26,0.16)');
  rain.addColorStop(0.18, 'rgba(40,34,26,0.02)');
  rain.addColorStop(1, 'rgba(40,34,26,0.14)');
  ctx.fillStyle = rain;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = `rgba(50,42,34,${0.02 + (i % 7) * 0.008})`;
    ctx.fillRect(((i * 97) % 101) / 101 * w, 0, 1 + (i % 4), h * (0.2 + ((i * 53) % 67) / 90));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** A field with a border just inside its edge, as a sheet of metal has. */
function plate(ctx: CanvasRenderingContext2D, w: number, h: number, field: string, line: string, r = 0.07): void {
  const m = Math.min(w, h);
  ctx.fillStyle = field;
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, m * r);
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = m * 0.028;
  ctx.beginPath();
  ctx.roundRect(m * 0.045, m * 0.045, w - m * 0.09, h - m * 0.09, m * r * 0.75);
  ctx.stroke();
}

/** One chevron of a sharp bend. Drawn pointing right. */
export const chevronFace = (toLeft: boolean): THREE.CanvasTexture => face(256, 320, (ctx, w, h) => {
  plate(ctx, w, h, YELLOW, BLACK);
  if (toLeft) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }
  ctx.fillStyle = BLACK;
  ctx.beginPath();
  ctx.moveTo(w * 0.17, h * 0.13);
  ctx.lineTo(w * 0.47, h * 0.13);
  ctx.lineTo(w * 0.84, h * 0.5);
  ctx.lineTo(w * 0.47, h * 0.87);
  ctx.lineTo(w * 0.17, h * 0.87);
  ctx.lineTo(w * 0.54, h * 0.5);
  ctx.fill();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
});

function arrowHead(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, turn: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.35, -size * 0.85);
  ctx.lineTo(-size * 0.35, size * 0.85);
  ctx.fill();
  ctx.restore();
}

export type Warning = 'left' | 'right' | 'round' | 'cross' | 'from-left' | 'from-right' | 'signals';

/** A yellow diamond with what is coming on it. */
export const warningFace = (what: Warning): THREE.CanvasTexture => face(384, 384, (ctx, w, h) => {
  const mid = w / 2;
  ctx.translate(mid, mid);
  ctx.rotate(Math.PI / 4);
  const side = w * 0.69;
  ctx.translate(-side / 2, -side / 2);
  plate(ctx, side, side, YELLOW, BLACK, 0.1);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = BLACK;
  ctx.fillStyle = BLACK;
  ctx.lineWidth = w * 0.085;
  ctx.lineJoin = 'miter';
  if (what === 'round') {
    // Three arrows chasing each other to the left.
    const r = w * 0.145;
    ctx.lineWidth = w * 0.055;
    for (let k = 0; k < 3; k++) {
      const from = (k * Math.PI * 2) / 3;
      ctx.beginPath();
      ctx.arc(mid, h / 2, r, from, from - Math.PI * 0.42, true);
      ctx.stroke();
      const tip = from - Math.PI * 0.5;
      arrowHead(ctx, mid + Math.cos(tip) * r, h / 2 + Math.sin(tip) * r, w * 0.07, tip - Math.PI / 2);
    }
    return;
  }
  if (what === 'signals') {
    ctx.beginPath();
    ctx.roundRect(mid - w * 0.09, h * 0.27, w * 0.18, h * 0.46, w * 0.03);
    ctx.fill();
    [RED, YELLOW, '#12a150'].forEach((colour, i) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(mid, h * (0.35 + i * 0.15), w * 0.052, 0, Math.PI * 2);
      ctx.fill();
    });
    return;
  }
  if (what !== 'left' && what !== 'right') {
    // A plan of it: ours the thick one, going straight on.
    const bar = (x0: number, y0: number, x1: number, y1: number): void => {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    };
    ctx.lineWidth = w * 0.1;
    bar(mid, h * 0.76, mid, h * 0.24);
    ctx.lineWidth = w * 0.065;
    bar(what === 'from-right' ? mid : w * 0.27, h * 0.5, what === 'from-left' ? mid : w * 0.73, h * 0.5);
    return;
  }
  const way = what === 'left' ? -1 : 1;
  ctx.beginPath();
  ctx.moveTo(mid - way * w * 0.12, h * 0.75);
  ctx.lineTo(mid - way * w * 0.12, h * 0.42);
  ctx.lineTo(mid + way * w * 0.1, h * 0.42);
  ctx.stroke();
  arrowHead(ctx, mid + way * w * 0.13, h * 0.42, w * 0.13, way > 0 ? 0 : Math.PI);
});

/** The speed to take it at, on the plate under the diamond. */
export const speedPlate = (kmh: number): THREE.CanvasTexture => face(256, 256, (ctx, w, h) => {
  plate(ctx, w, h, YELLOW, BLACK, 0.08);
  ctx.fillStyle = BLACK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${h * 0.5}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText(String(kmh), w / 2, h * 0.43);
  ctx.font = `700 ${h * 0.17}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('km/h', w / 2, h * 0.79);
});

/** White on blue: pass this side. */
export const keepRightFace = (): THREE.CanvasTexture => face(256, 256, (ctx, w, h) => {
  ctx.fillStyle = WHITE;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.49, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = BLUE;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.455, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = WHITE;
  ctx.fillStyle = WHITE;
  ctx.lineWidth = w * 0.13;
  ctx.beginPath();
  ctx.moveTo(w * 0.28, h * 0.28);
  ctx.lineTo(w * 0.62, h * 0.62);
  ctx.stroke();
  arrowHead(ctx, w * 0.6, h * 0.6, w * 0.2, Math.PI / 4);
});

/** The triangle standing on its point. */
export const giveWayFace = (): THREE.CanvasTexture => face(288, 256, (ctx, w, h) => {
  const triangle = (inset: number, colour: string): void => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(w * inset * 1.7, h * inset);
    ctx.lineTo(w * (1 - inset * 1.7), h * inset);
    ctx.lineTo(w / 2, h * (1 - inset * 2));
    ctx.fill();
  };
  triangle(0.004, RED);
  triangle(0.13, WHITE);
});

export const stopFace = (): THREE.CanvasTexture => face(256, 256, (ctx, w, h) => {
  const eight = (r: number, colour: string): void => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = ((k + 0.5) * Math.PI) / 4;
      ctx.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
    }
    ctx.fill();
  };
  eight(w * 0.53, WHITE);
  eight(w * 0.495, RED);
  ctx.fillStyle = WHITE;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${h * 0.34}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('STOP', w / 2, h * 0.52, w * 0.8);
});

/** Places that are not anywhere, for boards to point at. */
const PLACES = [
  'RUSTWATER', 'CINDER BAY', 'THORNE', 'HOLLOW PASS', 'NORTH MOLE', 'GRIT HARBOUR', 'SALLOW FIELDS', 'ASHLINE',
  'IRON FERRY', 'DUSTON', 'BRACKEN', 'LOW TOWER',
];

/** The big board before a roundabout: a plan of it, with where each arm goes. */
export const roundaboutBoard = (arms: readonly number[], way: number, pick: number): THREE.CanvasTexture =>
  face(1024, 640, (ctx, w, h) => {
    plate(ctx, w, h, GREEN, WHITE, 0.05);
    const x = w * 0.5;
    const y = h * 0.56;
    const r = h * 0.15;
    ctx.strokeStyle = WHITE;
    ctx.fillStyle = WHITE;
    ctx.lineCap = 'butt';
    ctx.lineWidth = h * 0.062;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    // Arms count round to the left from the one you are on: down, right, up, left.
    const out = [[0, 1], [1, 0], [0, -1], [-1, 0]] as const;
    ctx.textBaseline = 'middle';
    for (const k of arms) {
      const [dx, dy] = out[k]!;
      const far = k === 0 ? h * 0.38 : dx ? w * 0.2 : h * 0.29;
      ctx.lineWidth = h * (k === 0 || k === way ? 0.075 : 0.045);
      ctx.beginPath();
      ctx.moveTo(x + dx * r, y + dy * r);
      ctx.lineTo(x + dx * far, y + dy * far);
      ctx.stroke();
      if (k === 0) continue;
      arrowHead(ctx, x + dx * far, y + dy * far, h * 0.06, Math.atan2(dy, dx));
      ctx.font = `700 ${h * 0.082}px "Arial Narrow", Arial, sans-serif`;
      ctx.textAlign = 'center';
      const name = PLACES[(pick * 5 + k * 3) % PLACES.length]!;
      if (dx) ctx.fillText(name, x + dx * w * 0.325, y - h * 0.13, w * 0.29);
      else ctx.fillText(name, x, h * 0.12);
    }
  });

/** Over an expressway: where the lanes go, and how far it is. */
export const gantryBoard = (pick: number): THREE.CanvasTexture => face(1024, 404, (ctx, w, h) => {
  plate(ctx, w, h, GREEN, WHITE, 0.06);
  ctx.fillStyle = WHITE;
  ctx.strokeStyle = WHITE;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `700 ${h * 0.235}px "Arial Narrow", Arial, sans-serif`;
  const near = PLACES[(pick * 2 + 1) % PLACES.length]!;
  const far = PLACES[(pick * 2 + 6) % PLACES.length]!;
  ctx.fillText(near, w * 0.05, h * 0.24, w * 0.62);
  ctx.fillText(far, w * 0.05, h * 0.52, w * 0.62);
  ctx.textAlign = 'right';
  ctx.fillText(String(4 + pick * 3), w * 0.95, h * 0.24);
  ctx.fillText(String(19 + pick * 7), w * 0.95, h * 0.52);
  ctx.lineWidth = h * 0.055;
  for (const x of [0.2, 0.5, 0.8]) {
    ctx.beginPath();
    ctx.moveTo(w * x, h * 0.7);
    ctx.lineTo(w * x, h * 0.84);
    ctx.stroke();
    arrowHead(ctx, w * x, h * 0.86, h * 0.085, Math.PI / 2);
  }
});

/** A lit limit over each lane. Nobody here has ever looked at one. */
export const laneSignal = (): THREE.CanvasTexture => face(192, 192, (ctx, w, h) => {
  ctx.fillStyle = '#0c0d10';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#ff3a24';
  ctx.lineWidth = w * 0.075;
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w * 0.4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fff3d6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${h * 0.36}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('120', w / 2, h * 0.52, w * 0.62);
});

/** Two carriageways under a bridge, in white on blue; struck through where it ends. */
export const roadBegins = (begins: boolean): THREE.CanvasTexture => face(320, 320, (ctx, w, h) => {
  plate(ctx, w, h, BLUE, WHITE, 0.08);
  ctx.fillStyle = WHITE;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.04), h * 0.22);
    ctx.lineTo(w * (0.5 + side * 0.11), h * 0.22);
    ctx.lineTo(w * (0.5 + side * 0.3), h * 0.84);
    ctx.lineTo(w * (0.5 + side * 0.06), h * 0.84);
    ctx.fill();
  }
  ctx.fillRect(w * 0.14, h * 0.36, w * 0.72, h * 0.07);
  if (begins) return;
  ctx.strokeStyle = RED;
  ctx.lineWidth = w * 0.075;
  ctx.beginPath();
  ctx.moveTo(w * 0.12, h * 0.88);
  ctx.lineTo(w * 0.88, h * 0.12);
  ctx.stroke();
});

/** The name of a bridge, on a small plate at the end of it. */
export const bridgeName = (pick: number): THREE.CanvasTexture => face(512, 188, (ctx, w, h) => {
  plate(ctx, w, h, '#5a3a22', WHITE, 0.08);
  ctx.fillStyle = WHITE;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${h * 0.34}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText(PLACES[pick % PLACES.length]!, w / 2, h * 0.34, w * 0.86);
  ctx.font = `600 ${h * 0.26}px "Arial Narrow", Arial, sans-serif`;
  ctx.fillText('BRIDGE', w / 2, h * 0.7);
});
