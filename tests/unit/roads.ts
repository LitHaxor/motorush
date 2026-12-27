// Roads made to order, for tests that need to know exactly where the corner is.

import { arcLength } from '../../src/sim/centreline';
import type { RoadFeature } from '../../src/sim/features';
import { ringArcs, ringSwing } from '../../src/sim/roundabout';

/** A roundabout whose way in starts to bend at `enter`. */
export function roundabout(enter: number, radius: number, turn: 0 | 1): RoadFeature {
  const swing = ringSwing(radius);
  const arcs = ringArcs(enter, radius, swing, turn);
  return {
    kind: 'roundabout', from: enter - 120, to: arcs[2]!.to + 95, at: (arcs[1]!.from + arcs[1]!.to) / 2,
    turn, radius, biome: 'city', arcs, ring: { swing, way: turn, arms: [0, 1, 2, 3], centre: 0 },
  };
}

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
