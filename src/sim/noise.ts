// Seeded gradient noise: smooth, non-repeating variation for the road, the
// land beside it, the ground colour and the camera.
//
// It lives in the simulation because the road is built from it, and in an
// online race every rider's browser builds that road for itself. So it is
// integer hashing and plain arithmetic only - no Math.sin, whose last digits
// are allowed to differ from one browser to the next.

const DIAG = Math.SQRT1_2;
/** Eight unit gradients. Literals, for the same reason there is no Math.cos. */
const GRAD_X = [1, DIAG, 0, -DIAG, -1, -DIAG, 0, DIAG];
const GRAD_Y = [0, DIAG, 1, DIAG, 0, -DIAG, -1, -DIAG];

/** Quintic ease: flat to the second derivative, so bends built on it are too. */
const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

export interface Noise {
  /** Smooth value in -1..1. Features are roughly one unit across. */
  at(x: number, y: number): number;
  /** The same field read along a line, for things that only vary one way. */
  along(x: number): number;
}

/** `period` makes the field tile every that-many units, for baking textures. */
export function makeNoise(seed: number, period = 0): Noise {
  const salt = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  const wrap = period > 0 ? (i: number) => ((i % period) + period) % period : (i: number) => i;

  /** Gradient at a lattice point, dotted with the offset from it. */
  const corner = (ix: number, iy: number, dx: number, dy: number): number => {
    let h = salt ^ Math.imul(wrap(ix), 0x27d4eb2d) ^ Math.imul(wrap(iy), 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    const g = (h ^ (h >>> 15)) & 7;
    return GRAD_X[g]! * dx + GRAD_Y[g]! * dy;
  };

  const at = (x: number, y: number): number => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const dx = x - ix;
    const dy = y - iy;
    const u = fade(dx);
    const v = fade(dy);
    const a = corner(ix, iy, dx, dy);
    const b = corner(ix + 1, iy, dx - 1, dy);
    const c = corner(ix, iy + 1, dx, dy - 1);
    const d = corner(ix + 1, iy + 1, dx - 1, dy - 1);
    const near = a + (b - a) * u;
    const far = c + (d - c) * u;
    // Unit gradients peak at 1/sqrt(2); scale that up to a full -1..1.
    return (near + (far - near) * v) * Math.SQRT2;
  };

  return {
    at,
    // Gradient noise is zero at every lattice point, so a line down one axis
    // would cross zero once a unit, for ever. Cutting across the lattice at the
    // golden slope never lines up with it.
    along: (x) => at(x * 0.8506508, x * 0.5257311 + 0.37),
  };
}
