// Walls with windows in them.
//
// A wall is one flat sheet. Everything set into it - the depth of each opening,
// the frame, the glass, the room behind it with somebody's sofa in - is worked
// out where it is looked at, by following the line of sight in. A window cut
// into the geometry would be fifty triangles, a street of them half a million,
// and at two hundred metres they would sparkle. Followed this way they cost the
// same however many there are, they have true depth from every side, and they
// fade into the wall's average when they get too small to see.
//
// What stands out from the wall instead of into it - sills, cornices, balconies -
// changes its outline, so that is real, and comes from the builders.

import * as THREE from 'three';
import { GLOW_GLSL } from './glow';
import { SKIN, SKIN_MEANS, SKIN_TILES, type Rgb, type SkinName } from './skins';
import type { TownUniforms } from './solid';

/** What sort of openings a wall has. The numbers are the shader's. */
export const WINDOWS = {
  none: 0,
  /** A sash or casement in its own hole. */
  sash: 1,
  /** Many small panes in iron, under a shallow arch. */
  works: 2,
  /** Glass from edge to edge, with panels hiding the floors. */
  curtain: 3,
  /** A long strip of it. */
  ribbon: 4,
  /** A shop: one great pane, a door, something in the window. */
  shop: 5,
  /** A tall pair of doors onto a balcony. */
  french: 6,
  /** A paper screen in a wooden grid. */
  lattice: 7,
} as const;
export type WindowKind = keyof typeof WINDOWS;

export interface WallStyle {
  skin: SkinName;
  tint: Rgb;
  windows: WindowKind;
  /** Metres from one window to the next, and from one floor to the next. */
  bay: number;
  floor: number;
  /** The opening within its bay and floor, as fractions: left, right, bottom, top. */
  hole: readonly [number, number, number, number];
  /** How deep the glass is set, in metres. */
  recess: number;
  frame: Rgb;
  /** 0 plain, up to 1 for the mirrored sort office blocks are made of. */
  mirror: number;
  /** Its colour, for the coated sort. */
  glass: Rgb;
  /** How many of the rooms have a light on, once it is dark. */
  lit: number;
  /** Shutters folded back on the wall beside the window. */
  shutters?: Rgb;
}

/** Collects walls into one mesh. */
export class Walls {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly wall: number[] = [];
  private readonly grid: number[] = [];
  private readonly hole: number[] = [];
  private readonly look: number[] = [];
  private readonly tint: number[] = [];
  private readonly frame: number[] = [];
  private readonly glass: number[] = [];
  private readonly index: number[] = [];
  count = 0;

  /**
   * One flat wall, any outline. Corners go anticlockwise seen from the street,
   * each as [across, up] in metres in the wall's own plane; `place` puts them in
   * the world. Floors are counted from `from` up to `to`; outside that there are
   * no windows.
   */
  add(
    corners: readonly (readonly [number, number])[],
    place: { x: number; y: number; z: number; yaw: number },
    style: WallStyle,
    { from = 0, to = Infinity, start = 0, seed = 0 }: { from?: number; to?: number; start?: number; seed?: number } = {},
  ): void {
    const { x, y, z, yaw } = place;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const first = this.count;
    const q = (v: number): number => Math.round(Math.sqrt(Math.min(1, Math.max(0, v))) * 255);
    const f = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255);
    const top = Math.min(to, 900);
    for (const [u, v] of corners) {
      this.position.push(x + u * cos, y + v, z - u * sin);
      this.normal.push(sin * 127, 0, cos * 127, 0);
      this.wall.push(u - start, v);
      this.grid.push(style.bay, style.floor, from, top);
      this.hole.push(f(style.hole[0]), f(style.hole[1]), f(style.hole[2]), f(style.hole[3]));
      this.look.push(SKIN[style.skin], WINDOWS[style.windows], Math.round(style.recess * 200), Math.floor(seed * 255) & 255);
      this.tint.push(q(style.tint[0]), q(style.tint[1]), q(style.tint[2]), f(style.lit));
      this.frame.push(q(style.frame[0]), q(style.frame[1]), q(style.frame[2]), style.shutters ? 255 : 0);
      this.glass.push(q(style.shutters ? style.shutters[0] : style.glass[0]), q(style.shutters ? style.shutters[1] : style.glass[1]),
        q(style.shutters ? style.shutters[2] : style.glass[2]), f(style.mirror));
      this.count++;
    }
    for (let i = 2; i < corners.length; i++) this.index.push(first, first + i - 1, first + i);
  }

  geometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    const set = (name: string, array: ArrayLike<number>, size: number, kind: 'f' | 'i8' | 'u8' | 'u8n'): void => {
      const data = kind === 'f' ? Float32Array.from(array) : kind === 'i8' ? Int8Array.from(array) : Uint8Array.from(array);
      geo.setAttribute(name, new THREE.BufferAttribute(data, size, kind === 'i8' || kind === 'u8n'));
    };
    set('position', this.position, 3, 'f');
    set('normal', this.normal, 4, 'i8');
    set('wall', this.wall, 2, 'f');
    set('grid', this.grid, 4, 'f');
    set('hole', this.hole, 4, 'u8n');
    set('look', this.look, 4, 'u8');
    set('tint', this.tint, 4, 'u8n');
    set('frame', this.frame, 4, 'u8n');
    set('glass', this.glass, 4, 'u8n');
    geo.setIndex(this.index);
    geo.computeBoundingSphere();
    return geo;
  }
}

const VERTEX = /* glsl */ `
attribute vec2 wall;
attribute vec4 grid;
attribute vec4 hole;
attribute vec4 look;
attribute vec4 tint;
attribute vec4 frame;
attribute vec4 glass;
varying vec2 vWall;
varying vec3 vAt;
flat varying vec4 vGrid;
flat varying vec4 vHole;
flat varying vec4 vLook;
flat varying vec4 vTint;
flat varying vec4 vFrame;
flat varying vec4 vGlass;
flat varying vec3 vOut;
`;

const FRAGMENT = /* glsl */ `
uniform sampler2DArray skinColour;
uniform sampler2DArray skinBumps;
uniform sampler2DArray skinRough;
uniform sampler2DArray rooms;
uniform vec3 skinMean[${SKIN_MEANS.length}];
uniform float skinTile[${SKIN_TILES.length}];
uniform float nightLevel;
uniform vec3 streetLight;
uniform float clock;
varying vec2 vWall;
varying vec3 vAt;
flat varying vec4 vGrid;
flat varying vec4 vHole;
flat varying vec4 vLook;
flat varying vec4 vTint;
flat varying vec4 vFrame;
flat varying vec4 vGlass;
flat varying vec3 vOut;
${GLOW_GLSL}

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
/** How much of a pixel this wide lies past an edge this far away. */
float past(float d, float wide) { return clamp(d / wide + 0.5, 0.0, 1.0); }

struct Pane { vec3 colour; float rough; vec3 facing; float sun; float open; vec3 shine; float mirror; vec3 f0; };
`;

/**
 * `p` is metres along and up the wall; `ray` is the line of sight in the wall's
 * own directions, with z going in.
 */
const LOOK_IN = /* glsl */ `
int kind = int(vLook.y + 0.5);
int layer = int(vLook.x + 0.5);
float seed = vLook.w * 7.13;
vec3 alongWall = vec3(vOut.z, 0.0, -vOut.x);
vec3 sight = vAt - cameraPosition;
float gap = length(sight);
sight /= gap;
vec3 ray = vec3(dot(sight, alongWall), sight.y, max(0.03, -dot(sight, vOut)));
vec2 p = vWall;
vec2 fw = max(fwidth(p), vec2(0.0015));
vec3 base = vTint.rgb * vTint.rgb;
vec3 framed = vFrame.rgb * vFrame.rgb;
vec3 coated = vGlass.rgb * vGlass.rgb;
float mirrored = vGlass.a;
bool shuttered = vFrame.a > 0.5;

// The wall itself.
float tile = skinTile[layer];
vec2 skinUv = p / tile;
vec2 dux = dFdx(skinUv), duy = dFdy(skinUv);
vec3 wallColour = textureGrad(skinColour, vec3(skinUv, float(layer)), dux, duy).rgb / skinMean[layer] * base;
vec2 wallBump = textureGrad(skinBumps, vec3(skinUv, float(layer)), dux, duy).xy;
float lift = p.y;
// Rain runs down, and the street splashes up.
float weather = textureGrad(skinColour, vec3(p * vec2(0.031, 0.009) + seed * 0.13, ${SKIN.plaster.toFixed(1)}), dux * 0.06, duy * 0.02).r / skinMean[${SKIN.plaster}].r;
if (layer == ${SKIN.plaster}) wallColour = mix(base, wallColour, 0.45);
wallColour *= mix(1.0, clamp(weather, 0.6, 1.08), 0.26) * mix(0.76, 1.0, smoothstep(0.0, 1.6, lift));

Pane pane;
pane.colour = wallColour;
pane.rough = clamp(blueOf(textureGrad(skinRough, vec3(skinUv, float(layer)), dux, duy)), 0.2, 1.0);
pane.facing = normalize(vec3((wallBump * 2.0 - 1.0) * vec2(1.0, 1.0), 1.0));
pane.sun = 1.0;
pane.open = 1.0;
pane.shine = vec3(0.0);
pane.mirror = 0.0;
pane.f0 = vec3(0.04);

float up = p.y - vGrid.z;
if (kind > 0 && up > 0.0 && p.y < vGrid.w) {
  vec2 cellSize = vGrid.xy;
  vec2 cell = floor(vec2(p.x, up) / cellSize);
  vec2 q = vec2(p.x, up) - cell * cellSize;
  vec4 h = vec4(vHole.xy * cellSize.x, vHole.zw * cellSize.y);
  float deep = vLook.z / 200.0;
  float dice = hash(cell + seed);
  float dice2 = hash(cell.yx * 1.7 + seed + 3.1);
  float dice3 = hash(cell * 2.3 + seed + 9.7);

  float top = h.w;
  float middle = (h.x + h.y) * 0.5;
  float span = h.y - h.x;
  if (kind == 2) { float a = (q.x - middle) / span * 2.0; top -= a * a * min(0.32, span * 0.12); }
  if (kind == 5) {
    // A shop's doorway goes down to the ground; its window stands on a stall.
    float door = dice < 0.5 ? h.x + span * 0.16 : h.y - span * 0.16;
    if (abs(q.x - door) < min(0.62, span * 0.16)) h.z = 0.02;
  }

  // Too small to see any more: what a wall of windows comes out as altogether.
  float small = max(smoothstep(0.35, 0.9, fw.x / cellSize.x), smoothstep(0.35, 0.9, fw.y / cellSize.y));
  float sharp = past(min(q.x - h.x, h.y - q.x), fw.x) * past(min(q.y - h.z, top - q.y), fw.y);
  float share = span / cellSize.x * (h.w - h.z) / cellSize.y;
  float inside = mix(sharp, share, small);

  if (shuttered && kind != 5 && inside < 1.0) {
    // Folded back flat against the wall, either side.
    float leaf = span * 0.5;
    float beside = min(q.x - (h.x - leaf), h.x - 0.02 - q.x);
    beside = max(beside, min(h.y + leaf - q.x, q.x - h.y - 0.02));
    float on = past(beside, fw.x) * past(min(q.y - h.z + 0.02, h.w + 0.02 - q.y), fw.y) * (1.0 - small);
    float slats = 0.5 + 0.5 * sin(q.y * 78.0);
    slats = mix(slats, 0.5, clamp(fw.y * 26.0, 0.0, 1.0));
    float rim = 1.0 - past(min(beside, min(q.y - h.z, h.w - q.y)) - 0.05, fw.x);
    vec3 leafColour = coated * mix(0.62 + 0.55 * slats, 0.95, rim);
    pane.colour = mix(pane.colour, leafColour, on);
    pane.rough = mix(pane.rough, 0.55, on);
    pane.facing = normalize(mix(pane.facing, vec3(0.0, (slats - 0.5) * 0.7 * (1.0 - rim), 1.0), on));
  }

  // The stone round the opening, and the shadow of its sill.
  if (kind == 1 || kind == 6) {
    float round_ = 0.11;
    float ring = past(min(q.x - h.x + round_, h.y + round_ - q.x), fw.x) * past(min(q.y - h.z + 0.09, h.w + round_ * 1.6 - q.y), fw.y);
    ring *= (1.0 - small);
    vec3 stone = mix(framed, vec3(dot(base, vec3(0.33))) * 1.15 + base * 0.2, 0.5);
    pane.colour = mix(pane.colour, stone * clamp(weather, 0.7, 1.1), ring * 0.85);
    float drip = past(h.z - 0.09 - q.y, fw.y) * past(q.y - (h.z - 0.17), fw.y) * past(min(q.x - h.x + round_, h.y + round_ - q.x), fw.x) * (1.0 - small);
    pane.colour *= 1.0 - 0.55 * drip;
  }

  if (inside > 0.001) {
    vec3 toSun = vec3(dot(sunAlong, alongWall), sunAlong.y, dot(sunAlong, vOut));
    vec2 slant = ray.xy / ray.z;
    vec2 hit = q + slant * deep;
    float tx = slant.x > 0.0 ? (h.y - q.x) / slant.x : (h.x - q.x) / min(slant.x, -0.0001);
    float ty = slant.y > 0.0 ? (top - q.y) / slant.y : (h.z - q.y) / min(slant.y, -0.0001);
    float t = min(tx, ty);
    float seen = (1.0 - small);
    vec3 colour;
    float rough = 0.05;
    vec3 facing = vec3(0.0, 0.0, 1.0);
    float sun = 1.0;
    float open = 1.0;
    vec3 shine = vec3(0.0);
    float glassy = 0.0;

    if (t < deep && seen > 0.0) {
      // The side of the hole.
      colour = mix(wallColour, framed, kind == 1 || kind == 6 ? 0.45 : 0.15) * 0.92;
      facing = tx < ty ? vec3(-sign(slant.x), 0.0, 0.0) : vec3(0.0, -sign(slant.y), 0.0);
      rough = 0.8;
      open = mix(1.0, 0.45, t / deep);
      vec2 back = q + slant * t + (toSun.z > 0.02 ? toSun.xy / toSun.z : vec2(9.0)) * t;
      sun = step(h.x, back.x) * step(back.x, h.y) * step(h.z, back.y) * step(back.y, top);
      sun = tx < ty && toSun.x * -sign(slant.x) < 0.0 ? 0.0 : sun;
    } else {
      vec2 g = mix(hit, clamp(q, h.xz, vec2(h.y, top)), small);
      vec2 back = g + (toSun.z > 0.02 ? toSun.xy / toSun.z : vec2(9.0)) * deep;
      float soft = 0.03 + fw.x;
      sun = past(min(back.x - h.x, h.y - back.x), soft) * past(min(back.y - h.z, top - back.y), soft);
      float edge = min(min(g.x - h.x, h.y - g.x), min(g.y - h.z, top - g.y));
      open = mix(0.5, 1.0, smoothstep(0.0, 0.25 + deep, edge));

      // Bars. Each is as wide as it is or as a pixel is, whichever is more, and
      // thinned to match, so that they fade instead of breaking up.
      float bar = 0.0;
      float rim = kind == 3 || kind == 4 ? 0.035 : kind == 5 ? 0.07 : 0.065;
      bar = max(bar, 1.0 - past(edge - rim, fw.x + 0.001));
      vec2 panes = kind == 1 ? vec2(1.0, 2.0) : kind == 2 ? vec2(floor(span / 0.42), floor((h.w - h.z) / 0.5)) :
        kind == 5 ? vec2(floor(span / 2.1 + 0.5), 1.0) : kind == 6 ? vec2(2.0, 3.0) : kind == 7 ? vec2(floor(span / 0.3), 6.0) :
        kind == 4 ? vec2(floor(span / 1.5), 1.0) : vec2(floor(span / 1.5 + 0.5), 1.0);
      if (kind == 1 && dice2 > 0.45 && seed > 700.0) panes = vec2(2.0, 1.0);
      panes = max(panes, vec2(1.0));
      vec2 each = vec2(span, h.w - h.z) / panes;
      vec2 at = (g - h.xz) / each;
      vec2 near_ = abs(fract(at + 0.5) - 0.5) * each;
      float thick = kind == 2 || kind == 7 ? 0.016 : kind == 1 ? 0.028 : 0.032;
      if (panes.x > 1.0) bar = max(bar, past(thick - near_.x, fw.x) * min(1.0, thick * 2.0 / fw.x + 0.2));
      if (panes.y > 1.0) bar = max(bar, past(thick - near_.y, fw.y) * min(1.0, thick * 2.0 / fw.y + 0.2));
      if (kind == 5) {
        float transom = h.w - 0.62;
        bar = max(bar, past(0.035 - abs(g.y - transom), fw.y));
        float door = dice < 0.5 ? h.x + span * 0.16 : h.y - span * 0.16;
        float jamb = abs(abs(g.x - door) - min(0.62, span * 0.16));
        bar = max(bar, past(0.045 - jamb, fw.x) * step(g.y, transom));
      }
      bar *= seen;

      // Panels where the floors are, in a wall that is all glass.
      float panel = kind == 3 ? past(h.z + (h.w - h.z) * 0.24 - g.y, fw.y) : 0.0;
      panel = mix(panel, 0.24, small);

      // The room. Its walls are where the next window's room begins.
      vec3 homeSize = vec3(cellSize.x * (kind == 3 || kind == 4 ? 2.0 : 1.0), cellSize.y, kind == 5 ? 7.0 : 4.6);
      vec2 roomCell = kind == 3 || kind == 4 ? vec2(floor(cell.x * 0.5), cell.y) : cell;
      float room = hash(roomCell * 1.31 + seed);
      float room2 = hash(roomCell.yx * 2.77 + seed + 1.9);
      vec3 from = vec3(p.x + slant.x * deep - roomCell.x * homeSize.x, g.y, 0.0);
      vec3 go = vec3(ray.xy, ray.z);
      vec3 wallsAt = (step(0.0, go) * homeSize - from) / (abs(go) + 0.0001) * sign(go + vec3(0.00001));
      float reach = min(min(wallsAt.x, wallsAt.y), wallsAt.z);
      vec3 end = from + go * reach;
      vec3 look = (end - homeSize * vec3(0.5, 0.46, 0.5)) / homeSize * vec3(2.0, 1.7, 2.0);
      look = normalize(look);
      float turn = room2 * 6.2831853;
      vec2 panorama = vec2((atan(look.z, look.x) + turn) / 6.2831853, acos(clamp(look.y, -1.0, 1.0)) / 3.14159265);
      float which = kind == 5 ? 9.0 + floor(room * 7.0) : kind == 3 || kind == 4 ? 6.0 + floor(room * 3.0) : floor(room * 6.0);
      float blurred = log2(max(1.0, max(fw.x, fw.y) * 90.0));
      vec3 inRoom = textureLod(rooms, vec3(panorama, which), blurred).rgb;
      inRoom = mix(vec3(dot(inRoom, vec3(0.33))), inRoom, mix(0.45, 1.0, nightLevel));
      inRoom = mix(inRoom, vec3(0.13, 0.11, 0.09), clamp(small + smoothstep(120.0, 260.0, gap), 0.0, 1.0));

      // Who is in. A few change their minds while you watch.
      float habit = hash(roomCell * 3.1 + seed + 5.5);
      float chance = vTint.a;
      float shift = floor(clock * 0.06 + habit * 40.0);
      float home = step(habit < 0.12 ? hash(roomCell + shift) : room2, chance);
      home = mix(home, chance, small);
      if (kind == 5) home = step(0.12, room2);
      vec3 warm = mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.86, 0.66), dice3);
      if (kind == 3 || kind == 4) warm = mix(vec3(1.0, 0.9, 0.74), vec3(0.82, 0.93, 1.0), dice3 * 0.6);
      if (habit > 0.9 && kind != 5) warm = mix(vec3(0.35, 0.5, 1.0), vec3(0.6, 0.55, 0.9), 0.5 + 0.5 * sin(clock * 5.0 + habit * 90.0) * sin(clock * 2.3));
      float power = (kind == 5 ? 3.4 : 1.1 + 2.2 * dice2) * home * nightLevel;
      vec3 roomLight = warm * power + streetLight * 0.13;
      shine = inRoom * roomLight;

      // Blinds and curtains, just inside the glass.
      float cloth = 0.0;
      vec3 clothColour = mix(vec3(0.62, 0.58, 0.5), vec3(0.42, 0.36, 0.34), dice3);
      if (kind == 1 || kind == 6 || kind == 2) {
        if (dice < 0.42) {
          float drop = 0.15 + 0.85 * dice2 * dice2;
          cloth = past(g.y - mix(h.w, h.z, drop), fw.y);
        } else if (dice < 0.86) {
          float drawn = span * (0.12 + 0.36 * dice2 * dice2);
          cloth = max(past(h.x + drawn - g.x, fw.x), past(g.x - h.y + drawn, fw.x));
          clothColour *= 0.8 + 0.25 * sin(g.x * 47.0 + dice * 20.0) * clamp(1.0 - fw.x * 14.0, 0.0, 1.0);
        }
      } else if (kind == 3 || kind == 4) {
        float drop = room > 0.55 ? 0.12 + 0.7 * dice2 : 0.0;
        cloth = past(g.y - mix(h.w, h.z, drop), fw.y) * step(0.01, drop);
        clothColour = vec3(0.5, 0.5, 0.48) * (0.82 + 0.18 * mix(sin(g.y * 125.0), 0.0, clamp(fw.y * 40.0, 0.0, 1.0)));
      } else if (kind == 7) {
        cloth = 1.0;
        clothColour = vec3(0.74, 0.68, 0.55);
      }
      cloth = mix(cloth, 0.4, small);
      shine = mix(shine, clothColour * (warm * warm * power * 0.3), cloth);
      colour = clothColour * cloth * 0.55;

      // What the glass throws back. Overhead it is sky; lower down it is the
      // other side of the street.
      vec3 f0 = mix(vec3(0.075), coated, mirrored);
      glassy = 1.0;
      shine *= mix(1.0, 0.45, mirrored);
      colour *= mix(1.0, 0.4, mirrored);
      if (panel > 0.0) {
        shine *= 1.0 - panel;
        colour = mix(colour, coated * 0.12, panel);
      }
      if (bar > 0.0) {
        colour = mix(colour, framed, bar);
        shine *= 1.0 - bar;
        rough = mix(rough, 0.5, bar);
        glassy *= 1.0 - bar;
      }
      // No sheet of glass in an old wall is quite flat.
      float bow = (kind == 3 || kind == 4 ? 0.004 : 0.016) * seen;
      facing = normalize(vec3((dice2 - 0.5) * bow + sin(g.x * 3.1 + dice * 6.0) * bow * 0.3, (dice3 - 0.5) * bow + sin(g.y * 2.3 + dice2 * 6.0) * bow * 0.3, 1.0));
      pane.f0 = mix(vec3(0.04), f0, glassy);
      sun = mix(sun, 1.0, bar * 0.6);
    }
    pane.colour = mix(pane.colour, colour, inside);
    pane.rough = mix(pane.rough, rough, inside);
    pane.facing = normalize(mix(pane.facing, facing, inside));
    pane.sun = mix(pane.sun, sun, inside);
    pane.open = mix(pane.open, open, inside);
    pane.shine = shine * inside;
    pane.mirror = glassy * inside;
  }
}
`;

export interface FacadeUniforms extends TownUniforms {
  rooms: THREE.Texture;
  /** Toward the sun, in the world. */
  sun: { value: THREE.Vector3 };
  clock: { value: number };
}

export function facadeMaterial({ skins, rooms, glow, night, street, sun, clock }: FacadeUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, glow.uniforms, {
      skinColour: { value: skins.colour },
      skinBumps: { value: skins.bumps },
      skinRough: { value: skins.rough },
      rooms: { value: rooms },
      skinMean: { value: SKIN_MEANS.map((m) => new THREE.Vector3(m[0], m[1], m[2])) },
      skinTile: { value: [...SKIN_TILES] },
      nightLevel: night,
      streetLight: street,
      sunAlong: sun,
      clock,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vWall = wall;
vGrid = grid;
vHole = hole;
vLook = look;
vTint = tint;
vFrame = frame;
vGlass = glass;
vOut = normal;
vAt = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${FRAGMENT}\nuniform vec3 sunAlong;`)
      .replace('#include <map_fragment>', `${LOOK_IN}\ndiffuseColor.rgb = min(pane.colour, vec3(0.92));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = pane.rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = 0.0;')
      .replace('#include <normal_fragment_maps>', `
vec3 worldFacing = normalize(alongWall * pane.facing.x + vec3(0.0, pane.facing.y, 0.0) + vOut * pane.facing.z);
normal = normalize((viewMatrix * vec4(worldFacing, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = pane.shine;')
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
material.specularColor = pane.f0;`)
      // A wall the sun only just misses still has bricks turned toward it, and they
      // would be lit through the wall's own shadow, in stripes.
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= pane.sun * smoothstep(0.0, 0.08, dot(vOut, inverseTransformDirection(directLight.direction, viewMatrix)));',
      ))
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
if (pane.mirror > 0.0) {
  // The houses opposite, cut out against the sky at whatever height they are.
  vec3 back = reflect(sight, worldFacing);
  float away = max(0.04, dot(back, vOut));
  vec2 meets = vec2(dot(back, alongWall), back.y) / away * 36.0 + vec2(p.x, lift);
  float block = floor(meets.x / 17.0);
  float tall = 9.0 + 17.0 * hash(vec2(block, seed));
  float wide = max(0.4, fwidth(meets.y));
  float built = past(tall - meets.y, wide);
  vec2 lamp = floor(meets / vec2(2.9, 3.3));
  float someone = step(0.72, hash(lamp + seed)) * step(0.3, fract(meets.x / 2.9)) * step(0.35, fract(meets.y / 3.3)) * step(1.0, lamp.y);
  someone *= 1.0 - smoothstep(0.5, 1.6, wide);
  vec3 wallOpposite = streetLight * (0.28 + 0.16 * hash(vec2(block, 4.0))) + vec3(1.0, 0.72, 0.42) * someone * nightLevel * 0.9;
  radiance = mix(radiance, wallOpposite, built * pane.mirror);
}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
if (glowCount > 0) reflectedLight.directDiffuse += BRDF_Lambert(material.diffuseColor) * lampGlow(vAt, worldFacing);
// The street gives back what falls on it: most to the lowest floors.
reflectedLight.indirectDiffuse += BRDF_Lambert(material.diffuseColor) * streetLight * mix(0.5, 1.0, exp(-max(0.0, lift) * 0.06)) * 0.36;
reflectedLight.indirectDiffuse *= pane.open;`);
  };
  material.customProgramCacheKey = () => 'town-facade';
  return material;
}
