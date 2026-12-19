/**
 * The FIVE SIDE colour palette (sRGB hex). The pixel pipeline snaps every pixel of the
 * 3D world to the nearest entry in OKLab space, which gives the whole stadium one
 * coherent handcrafted look. Grouped so it is easy to retune.
 */
export const PALETTE: readonly number[] = [
  // Turf greens (light to dark) and worn grass
  0x93d16f, 0x7cc35f, 0x63b552, 0x4ea245, 0x3f8f3a, 0x347d33, 0x2a6b2c, 0x24502a, 0x1f4d23, 0x163a1c, 0x8a9a4a, 0xa7ae5e,
  // Warm concrete greys and whites
  0x2b2a2c, 0x3d3b3c, 0x545150, 0x6b6763, 0x84807a, 0x9e9890, 0xb9b2a8, 0xd4cdc1, 0xf2efe6, 0xffffff,
  // Stadium seats and fixtures
  0xb8322f, 0x2f5fae, 0xe0b43a,
  // Team kits
  0xd23b33, 0x9e2524, 0xf06b4f, 0x2a5bd7, 0x1d3a8f, 0x5d8bf0, 0xe8c547, 0x3fbf7f,
  // Skin tones
  0xf1c7a5, 0xdba57f, 0xb97c58, 0x8d5a3b, 0x5e3a26,
  // Hair
  0x1b1514, 0x3b2618, 0x6b4423, 0xa8743a,
  // Wood
  0x6e4a2e, 0x8f6440, 0xb5844f,
  // Shadow blues
  0x1a2233, 0x26324a, 0x364766, 0x4a6185,
  // Sky
  0x8ec3e8, 0xbfe0f5, 0x5c95c9,
  // Sunset oranges and night violets
  0xe07b39, 0xf2a65a, 0xffd08a, 0x2a2140, 0x43306b,
  // Foliage and roofing
  0x5b7f2b, 0x2f5a2a, 0x7a8794, 0xa9b6c2, 0xc06a2b,
  // Ink
  0x0e0f12, 0x1c1d22,
];

export const PALETTE_SIZE = 64;

const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** Linear sRGB → OKLab (Björn Ottosson). */
export const linearToOklab = (r: number, g: number, b: number): [number, number, number] => {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

export interface PaletteData {
  /** sRGB components 0–1, padded to PALETTE_SIZE. */
  readonly srgb: Float32Array;
  /** OKLab components, padded to PALETTE_SIZE. */
  readonly lab: Float32Array;
  readonly count: number;
}

export const buildPaletteData = (colors: readonly number[] = PALETTE): PaletteData => {
  const count = Math.min(colors.length, PALETTE_SIZE);
  const srgb = new Float32Array(PALETTE_SIZE * 3);
  const lab = new Float32Array(PALETTE_SIZE * 3);
  for (let i = 0; i < count; i++) {
    const hex = colors[i]!;
    const r = ((hex >> 16) & 255) / 255;
    const g = ((hex >> 8) & 255) / 255;
    const b = (hex & 255) / 255;
    srgb.set([r, g, b], i * 3);
    lab.set(linearToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)), i * 3);
  }
  return { srgb, lab, count };
};
