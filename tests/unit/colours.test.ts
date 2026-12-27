// The simulation deals out colours that are easy to tell apart, and a road full of
// cars in all of them looks like a sweet shop.

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { carColour } from '../../src/render/carmodel';
import { CAR_COLORS } from '../../src/sim/traffic';

const hsl = (c: THREE.Color) => c.getHSL({ h: 0, s: 0, l: 0 });

describe('traffic', () => {
  const road = CAR_COLORS.flatMap((dealt) => Array.from({ length: 12 }, (_, id) => carColour(id, dealt)));

  it('is mostly the colours people buy', () => {
    const bright = road.filter((c) => hsl(new THREE.Color(c).convertLinearToSRGB()).s > 0.55).length;
    expect(bright / road.length).toBeLessThan(0.2);
    expect(bright).toBeGreaterThan(0);
  });

  it('is not all the same car', () => {
    expect(new Set(road).size).toBeGreaterThan(10);
    // Twelve on the road at once ought to look like twelve.
    for (const dealt of CAR_COLORS) {
      expect(new Set(Array.from({ length: 12 }, (_, id) => carColour(id, dealt))).size).toBeGreaterThan(8);
    }
  });

  it('does not change its mind', () => {
    expect(carColour(5, CAR_COLORS[2])).toBe(carColour(5, CAR_COLORS[2]));
  });
});
