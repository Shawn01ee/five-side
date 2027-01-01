import { Color } from 'three';
import { describe, expect, it } from 'vitest';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { SKIN_TONES } from '../src/rendering/views/PlayerLooks';
import { tonesOf } from '../src/rendering/views/ToneMaterial';

const bright = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const hue = (c: Color): number => c.getHSL({ h: 0, s: 0, l: 0 }).h * 360;
const apart = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('The tones a player is painted in', () => {
  it('go from a deep shade to a light one, and one of them is the colour itself', () => {
    for (const hex of [0xd23b33, 0x2a5bd7, 0xf4f3ec, 0x1c1d22]) {
      const tones = tonesOf(hex);
      for (let i = 1; i < tones.length; i++) expect(bright(tones[i]!), `${hex.toString(16)} ${i}`).toBeGreaterThanOrEqual(bright(tones[i - 1]!));
      expect(tones.some((t) => t.getHex() === hex)).toBe(true);
    }
  });

  it('keep the hue: a red shirt in the shade is a darker red, not brown, and skin is not grey', () => {
    const colours = [...TeamCatalogue.flatMap((t) => [t.kit.primary, t.kit.secondary]), ...SKIN_TONES];
    for (const hex of colours) {
      const own = new Color(hex);
      const { r, g, b } = own;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 0.15) continue; // white, grey and black have none to keep
      for (const tone of tonesOf(hex)) expect(apart(hue(tone), hue(own)), hex.toString(16)).toBeLessThan(20);
    }
  });
});
