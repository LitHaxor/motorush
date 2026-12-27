// Roads made to order, for tests that need to know exactly where the corner is.

import { arcLength } from '../../src/sim/centreline';
import type { RoadFeature } from '../../src/sim/features';

/** A quarter turn of a known radius with its middle at `at`. */
export function corner(at: number, radius: number, turn: 1 | -1): RoadFeature {
  const ease = Math.min(16, radius * 0.55);
  const length = arcLength(Math.PI / 2, radius, ease);
  const from = at - length / 2;
  return {
    kind: 'turn', from: from - 85, to: from + length + 45, at, turn, radius, biome: 'country',
    arcs: [{ from, to: from + length, curvature: turn / radius, ease }],
  };
}
