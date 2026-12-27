import { describe, expect, it } from 'vitest';
import { hex, readableHex } from '../src/presentation/dom';

/** Contrast with the dark panel (#0e1b20), WCAG. */
const contrast = (css: string): number => {
  const n = parseInt(css.slice(1), 16);
  const lin = (v: number): number => ((v / 255) <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const l = (c: number): number => 0.2126 * lin((c >> 16) & 255) + 0.7152 * lin((c >> 8) & 255) + 0.0722 * lin(c & 255);
  return (l(n) + 0.05) / (l(0x0e1b20) + 0.05);
};

describe('Team colours as text', () => {
  it('lightens a dark kit colour until it has about 3:1 contrast with the dark panel', () => {
    for (const dark of [0x132257, 0x000000, 0x1a1a40, 0x2a0a0a]) {
      expect(contrast(readableHex(dark))).toBeGreaterThan(2.9);
    }
  });

  it('leaves a light colour exactly as it was, and keeps the hue of a lightened one', () => {
    expect(readableHex(0xc8102e)).toBe(hex(0xc8102e));
    expect(readableHex(0x6cabdd)).toBe(hex(0x6cabdd));
    const navy = readableHex(0x132257);
    expect(parseInt(navy.slice(5, 7), 16)).toBeGreaterThan(parseInt(navy.slice(1, 3), 16)); // still bluer than red
  });
});
