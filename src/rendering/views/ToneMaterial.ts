import { Color, MeshLambertMaterial } from 'three';

/** Light (1 = as bright as its own colour) below which a surface shows its shade, and above which its light tone. */
const SHADE_BELOW = '0.5';
const LIGHT_ABOVE = '1.02';

/** Written to alpha: this pixel belongs to a player (see `PixelShader`). */
const MARK = '0.5';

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

/** The three tones a colour is painted in: itself, a deeper one of the same hue leaning to blue, and a lighter one. */
export const tonesOf = (hex: number): { readonly shade: Color; readonly light: Color } => {
  const [L, a, b] = toLab(new Color(hex));
  const grey = Math.max(0, 1 - Math.hypot(a, b) / 0.06);
  return {
    shade: fromLab([L * (L > 0.9 ? 0.8 : 0.76) + 0.01, a * 1.02, b * 1.02 - 0.012 - 0.012 * grey]),
    light: fromLab([Math.min(1, L * 1.07 + 0.02), a * 0.96, b * 0.96 + 0.004]),
  };
};

/** Flat pixel-art shading: every surface is one of three tones, never anything in between. */
export const toneMaterial = (hex: number): MeshLambertMaterial => {
  const m = new MeshLambertMaterial({ color: hex });
  const { shade, light } = tonesOf(hex);
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uShade: { value: shade }, uLight: { value: light } });
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', 'uniform vec3 uShade;\nuniform vec3 uLight;\nvoid main() {')
      .replace('#include <opaque_fragment>', `
        const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
        float amount = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, LUMA) / max(dot(diffuseColor.rgb, LUMA), 1e-4);
        vec3 flatTone = amount > ${LIGHT_ABOVE} ? uLight : amount > ${SHADE_BELOW} ? diffuseColor.rgb : uShade;
        gl_FragColor = vec4(flatTone, ${MARK});`);
  };
  m.customProgramCacheKey = () => 'tone';
  return m;
};
