import { Color, MeshLambertMaterial, type WebGLProgramParametersWithUniforms } from 'three';

/**
 * The tones a colour is painted in, from the deepest shade to the light: how light each is (× the colour's
 * own lightness), and how much light has to fall on a surface (1 = as bright as its own colour) to show it.
 */
const TONES = [
  { lightness: 0.66, from: 0 },
  { lightness: 0.78, from: 0.4 },
  { lightness: 0.89, from: 0.62 },
  { lightness: 1, from: 0.84 },
  { lightness: 1.08, from: 1.08 },
] as const;

/** Written to alpha: this pixel belongs to a player (see `PixelShader`). Flat: no line is drawn through it. */
const MARK = { body: '0.5', flat: '0.7' } as const;

const toLab = (c: Color): [number, number, number] => {
  const l = Math.cbrt(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b);
  const m = Math.cbrt(0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b);
  const s = Math.cbrt(0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
};
const fromLab = ([L, a, b]: readonly [number, number, number]): Color => {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const c = (v: number): number => Math.min(1, Math.max(0, v));
  return new Color(c(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), c(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), c(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s));
};

/** A colour in its five tones, deepest first. They keep its hue; only white and grey turn a little blue in the shade. */
export const tonesOf = (hex: number): readonly Color[] => {
  const [L, a, b] = toLab(new Color(hex));
  const grey = Math.max(0, 1 - Math.hypot(a, b) / 0.06);
  return TONES.map(({ lightness: k }) => {
    if (k === 1) return new Color(hex);
    const deep = Math.max(0, 1 - k) / 0.24;
    return fromLab([Math.min(1, L * k + 0.01), a, b - 0.014 * grey * deep + (k > 1 ? 0.004 : 0)]);
  });
};

/** Every surface shows one of its five tones and nothing in between. `paint` (GLSL) may choose other tones for a pixel. */
export const paintInTones = (s: WebGLProgramParametersWithUniforms, paint = ''): void => {
  const pick = TONES.slice(1).map(({ from }, i) => `if (amount > ${from.toFixed(2)}) tone = ${i + 1};`).join(' ');
  s.fragmentShader = s.fragmentShader
    .replace('void main() {', `uniform vec3 uTones[${TONES.length}];\nvoid main() {`)
    .replace('#include <opaque_fragment>', `
        const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
        float amount = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, LUMA) / max(dot(diffuseColor.rgb, LUMA), 1e-4);
        int tone = 0;
        ${pick}
        gl_FragColor = vec4(uTones[tone], ${MARK.body});${paint}`);
};

export const toneMaterial = (hex: number): MeshLambertMaterial => {
  const m = new MeshLambertMaterial({ color: hex });
  const tones = { value: tonesOf(hex) };
  m.onBeforeCompile = (s) => {
    s.uniforms.uTones = tones;
    paintInTones(s);
  };
  m.customProgramCacheKey = () => 'tones';
  return m;
};

/** Paints the pixel, as flat, in the tones between two colours (uniform arrays), by `amount`. */
export const tonesFromTo = (from: string, to: string, share: string): string => `gl_FragColor = vec4(mix(${from}[tone], ${to}[tone], ${share}), ${MARK.flat});`;
export const TONE_COUNT = TONES.length;
