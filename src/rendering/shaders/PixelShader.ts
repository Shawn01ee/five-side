import { PALETTE_SIZE } from './Palette';

/**
 * Pass 1 of the pixel pipeline, run at the low internal resolution:
 *   whole-pixel texelFetch → depth outline → linear→OKLab → nearest palette colour
 *   (lightness-weighted) → optional 4×4 Bayer dither → sRGB output.
 *
 * Working at the art-pixel resolution means each palette search runs once per art
 * pixel, not once per screen pixel.
 */
export const PixelQuantizeShader = {
  vertexShader: /* glsl */ `
    void main() {
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    precision highp int;

    uniform sampler2D tColor;
    uniform sampler2D tDepth;
    uniform vec3 uPaletteLab[${PALETTE_SIZE}];
    uniform vec3 uPaletteRgb[${PALETTE_SIZE}];
    uniform int uPaletteCount;
    uniform float uPaletteStrength;
    uniform float uOutlineStrength;
    uniform float uLines;
    uniform float uLightnessWeight;
    uniform float uDither;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uOrtho;
    uniform float uNight;
    uniform float uTime;
    uniform vec3 uSkyTop;
    uniform vec3 uSkyBottom;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    float linearDepth(ivec2 p) {
      float d = texelFetch(tDepth, p, 0).r;
      if (uOrtho > 0.5) return uCameraNear + d * (uCameraFar - uCameraNear);
      float z = d * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
    }

    vec3 linearToOklab(vec3 c) {
      float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
      float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
      float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
      l = pow(max(l, 0.0), 1.0 / 3.0);
      m = pow(max(m, 0.0), 1.0 / 3.0);
      s = pow(max(s, 0.0), 1.0 / 3.0);
      return vec3(
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
      );
    }

    vec3 linearToSrgb(vec3 c) {
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }

    const ivec2 NEXT[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
    bool isMan(ivec2 p) {
      float a = texelFetch(tColor, p, 0).a;
      return a > 0.25 && a < 0.75 && texelFetch(tDepth, p, 0).r < 0.99999;
    }

    float bayer4(ivec2 p) {
      int x = p.x & 3;
      int y = p.y & 3;
      int i = x + y * 4;
      // 4x4 Bayer matrix, normalised to [0, 1).
      const float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
      return m[i] / 16.0;
    }

    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      ivec2 size = textureSize(tColor, 0);
      vec4 drawn = texelFetch(tColor, p, 0);
      vec3 color = drawn.rgb;
      float depth0 = linearDepth(p);
      // A player's own pixel keeps the tones he was painted with; one beside him, further away, becomes his outline.
      bool man = isMan(p);
      if (uLines > 0.0) {
        vec3 rim = vec3(0.0);
        float nearest = depth0 - 0.25;
        bool line = false;
        for (int i = 0; i < 4; i++) {
          ivec2 n = clamp(p + NEXT[i], ivec2(0), size - 1);
          if (!isMan(n)) continue;
          float dn = linearDepth(n);
          if (dn < nearest) { nearest = dn; rim = texelFetch(tColor, n, 0).rgb; line = true; }
        }
        if (line) {
          gl_FragColor = vec4(linearToSrgb(mix(vec3(0.004, 0.005, 0.008), rim * 0.16, 0.55)), 1.0);
          return;
        }
      }
      if (man) {
        // One limb in front of another: its own colour, a step darker.
        float dl = linearDepth(clamp(p - ivec2(1, 0), ivec2(0), size - 1));
        float dr = linearDepth(clamp(p + ivec2(1, 0), ivec2(0), size - 1));
        float lap = max(dl, dr) - depth0;
        if (drawn.a < 0.6 && lap > 0.09 && dl + dr - 2.0 * depth0 > 0.09 && lap < 3.0) color *= 0.5;
        gl_FragColor = vec4(linearToSrgb(color), 1.0);
        return;
      }

      // Sky (wherever nothing was drawn): a gradient; at night, stars and a crescent moon.
      if (texelFetch(tDepth, p, 0).r >= 0.99999) {
        float y = float(p.y) / float(size.y);
        color = mix(uSkyBottom, uSkyTop, smoothstep(0.0, 1.0, y));
        if (uNight > 0.5) {
          vec2 cell = vec2(p);
          float star = hash(cell);
          float twinkle = hash(cell * 0.7 + floor(uTime * 1.3));
          if (y > 0.18 && star > 0.9965 - 0.0015 * twinkle) color = mix(color, vec3(0.85, 0.9, 1.0), 0.9);
          vec2 moon = vec2(0.82, 0.8) * vec2(size);
          float r = float(size.y) * 0.045;
          vec2 q = vec2(p) - moon;
          if (length(q) < r && length(q - vec2(r * 0.42, r * 0.2)) > r * 0.86) color = vec3(0.93, 0.9, 0.74);
        }
      }

      // Depth outline: darken pixels on the near side of a large depth discontinuity.
      if (uOutlineStrength > 0.0) {
        float d = linearDepth(p);
        float far = 0.0;
        far = max(far, linearDepth(clamp(p + ivec2(1, 0), ivec2(0), size - 1)) - d);
        far = max(far, linearDepth(clamp(p - ivec2(1, 0), ivec2(0), size - 1)) - d);
        far = max(far, linearDepth(clamp(p + ivec2(0, 1), ivec2(0), size - 1)) - d);
        far = max(far, linearDepth(clamp(p - ivec2(0, 1), ivec2(0), size - 1)) - d);
        float edge = smoothstep(0.35 + d * 0.035, 0.7 + d * 0.06, far);
        // Inner edges: one limb in front of another (a near leg over the far one) is only a
        // few tens of centimetres of depth, far below the silhouette threshold. The depth's
        // second difference picks it out while flat ground, however steep in screen space,
        // stays near zero. Only close to the camera, where players are.
        float dl = linearDepth(clamp(p - ivec2(1, 0), ivec2(0), size - 1));
        float dr = linearDepth(clamp(p + ivec2(1, 0), ivec2(0), size - 1));
        float lap = max(0.0, max(dl, dr) - d) * step(0.0, (dl + dr) - 2.0 * d);
        float inner = smoothstep(0.1, 0.2, min(lap, (dl + dr) - 2.0 * d)) * (1.0 - smoothstep(30.0, 45.0, d));
        color *= 1.0 - max(edge, inner * 0.75) * uOutlineStrength * 0.6;
      }

      vec3 srgb = linearToSrgb(color);
      if (uPaletteStrength > 0.0) {
        vec3 lab = linearToOklab(max(color, vec3(0.0)));
        if (uDither > 0.0) lab.x += (bayer4(p) - 0.5) * 0.045 * uDither;
        float best = 1e9;
        vec3 chosen = srgb;
        for (int i = 0; i < ${PALETTE_SIZE}; i++) {
          if (i >= uPaletteCount) break;
          vec3 q = uPaletteLab[i];
          vec3 diff = lab - q;
          diff.x *= uLightnessWeight;
          float dist = dot(diff, diff);
          if (dist < best) {
            best = dist;
            chosen = uPaletteRgb[i];
          }
        }
        srgb = mix(srgb, chosen, uPaletteStrength);
      }
      gl_FragColor = vec4(srgb, 1.0);
    }
  `,
};

/** Pass 2: nearest-neighbour upscale of the quantized image to the screen. */
export const PixelUpscaleShader = {
  vertexShader: /* glsl */ `
    void main() {
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    precision highp int;
    uniform sampler2D tPixels;
    uniform float uScale;
    void main() {
      ivec2 size = textureSize(tPixels, 0);
      ivec2 p = clamp(ivec2(floor(gl_FragCoord.xy / uScale)), ivec2(0), size - 1);
      gl_FragColor = vec4(texelFetch(tPixels, p, 0).rgb, 1.0);
    }
  `,
};
