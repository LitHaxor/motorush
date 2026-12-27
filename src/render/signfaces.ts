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

export type Warning = 'left' | 'right';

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

export const SIGN_INKS = { YELLOW, BLACK, WHITE, RED, BLUE, GREEN };
