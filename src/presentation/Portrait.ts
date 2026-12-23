import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { HAIR_COLORS, HAIR_STYLE_NAMES, SKIN_TONES } from '../rendering/views/PlayerLooks';

const W = 24;
const H = 27;
const cache = new Map<string, string>();

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
const shade = (c: number, f: number): string => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * f));
  const b = Math.min(255, Math.round((c & 255) * f));
  return `rgb(${r},${g},${b})`;
};

/**
 * A 24×27 pixel portrait drawn from the same look data as the 3D player (skin, hair,
 * kit), shown scaled up with crisp pixels in menus, the editor and the scoreboard.
 */
export const portrait = (team: TeamSetup, p: PlayerSetup): string => {
  const keeper = p.role === 'GK';
  const shirt = keeper ? team.kit.goalkeeperPrimary : team.kit.primary;
  const trim = keeper ? team.kit.goalkeeperSecondary : team.kit.secondary;
  const skin = SKIN_TONES[Math.abs(p.skinTone) % SKIN_TONES.length]!;
  const hair = HAIR_COLORS[Math.abs(p.hairColor) % HAIR_COLORS.length]!;
  const key = [shirt, trim, skin, hair, p.hairStyle].join(':');
  const hit = cache.get(key);
  if (hit) return hit;

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const px = (x: number, y: number, w: number, h: number, colour: string): void => {
    g.fillStyle = colour;
    g.fillRect(x, y, w, h);
  };
  const rgb = (col: number): [number, number, number] => [(col >> 16) & 255, (col >> 8) & 255, col & 255];
  const mix = (col: number, to: [number, number, number], t: number): string => {
    const [r, gg, b] = rgb(col);
    return `rgb(${Math.round(r + (to[0] - r) * t)},${Math.round(gg + (to[1] - gg) * t)},${Math.round(b + (to[2] - b) * t)})`;
  };
  const dot = (x: number, y: number, colour: string): void => px(x, y, 1, 1, colour);
  // Shoulders and shirt with a V collar.
  px(2, 21, 20, 6, hex(shirt));
  px(2, 21, 2, 6, shade(shirt, 0.78));
  px(20, 21, 2, 6, shade(shirt, 0.78));
  px(9, 21, 6, 1, hex(trim));
  // Neck with the shadow of the jaw across it.
  px(9, 18, 6, 3, shade(skin, 0.86));
  px(9, 18, 6, 1, shade(skin, 0.7));
  px(10, 21, 4, 1, shade(skin, 0.86));
  // Head: a long oval, cheekbones, a strong jaw narrowing to the chin; light from the left.
  px(8, 6, 8, 1, hex(skin));
  px(6, 7, 12, 8, hex(skin));
  px(7, 15, 10, 1, hex(skin));
  px(8, 16, 8, 1, hex(skin));
  px(9, 17, 6, 1, hex(skin));
  px(16, 7, 2, 9, shade(skin, 0.9));
  px(15, 15, 1, 2, shade(skin, 0.88));
  px(14, 17, 1, 1, shade(skin, 0.88));
  px(7, 10, 1, 3, shade(skin, 1.07));
  px(10, 7, 4, 1, shade(skin, 1.05));
  // Ears at eye height.
  px(5, 10, 1, 3, shade(skin, 0.94));
  px(18, 10, 1, 3, shade(skin, 0.8));
  // Eyes: white, a dark iris looking ahead, a lid line above and a brow over it.
  const lid = shade(skin, 0.62);
  const brow = mix(hair, [20, 14, 12], 0.45);
  px(8, 10, 2, 1, lid);
  px(14, 10, 2, 1, lid);
  dot(8, 11, '#e9e6e0');
  dot(9, 11, '#241a16');
  dot(14, 11, '#241a16');
  dot(15, 11, '#e9e6e0');
  px(7, 9, 4, 1, brow);
  px(13, 9, 4, 1, brow);
  dot(7, 8, brow);
  dot(16, 8, brow);
  px(8, 12, 2, 1, shade(skin, 0.9));
  px(14, 12, 2, 1, shade(skin, 0.86));
  // Nose: a shaded side and the nostrils.
  px(12, 11, 1, 3, shade(skin, 0.84));
  px(11, 14, 3, 1, shade(skin, 0.7));
  // Mouth: lips with a slight smile, and the chin under it.
  const lips = mix(skin, [150, 72, 68], 0.5);
  px(10, 16, 4, 1, lips);
  dot(9, 15, shade(skin, 0.86));
  dot(14, 15, shade(skin, 0.84));
  px(11, 17, 2, 1, shade(skin, 0.94));
  // Hair.
  const h = hex(hair);
  const hd = shade(hair, 0.68);
  const hl = shade(hair, 1.35);
  const cuts = HAIR_STYLE_NAMES.length;
  switch (((Math.trunc(p.hairStyle) % cuts) + cuts) % cuts) {
    case 0: // short crop with a sharp fringe
      px(7, 4, 10, 1, h);
      px(6, 5, 12, 2, h);
      px(6, 7, 1, 2, hd);
      px(17, 7, 1, 2, hd);
      px(7, 7, 4, 1, h);
      px(14, 7, 3, 1, hd);
      px(9, 5, 4, 1, hl);
      break;
    case 1: // buzz
      px(7, 5, 10, 1, hd);
      px(6, 6, 12, 1, hd);
      px(6, 7, 1, 2, hd);
      px(17, 7, 1, 2, hd);
      px(9, 5, 5, 1, h);
      break;
    case 2: // longer, over the ears, with a flop across the forehead
      px(6, 4, 12, 3, h);
      px(5, 5, 14, 2, h);
      px(5, 7, 2, 9, h);
      px(17, 7, 2, 9, hd);
      px(7, 7, 6, 1, h);
      px(7, 8, 3, 1, h);
      px(8, 4, 5, 1, hl);
      break;
    case 3: // tall curls
      px(8, 2, 8, 1, h);
      px(6, 3, 12, 1, h);
      px(5, 4, 14, 3, h);
      px(5, 7, 2, 3, hd);
      px(17, 7, 2, 3, hd);
      px(7, 3, 1, 1, hl);
      px(11, 2, 2, 1, hl);
      px(15, 4, 1, 1, hl);
      px(9, 5, 1, 1, hd);
      px(13, 6, 1, 1, hd);
      break;
    case 4: // swept-up quiff with a side part, faded sides
      px(9, 1, 8, 1, h);
      px(7, 2, 10, 1, h);
      px(6, 3, 12, 4, h);
      px(6, 3, 3, 1, hd);
      px(8, 2, 1, 3, hd);
      px(6, 7, 1, 3, hd);
      px(17, 7, 1, 3, hd);
      px(10, 1, 5, 1, hl);
      px(12, 3, 4, 1, hl);
      break;
    default: // dreadlocks to the shoulders
      px(7, 3, 10, 1, h);
      px(5, 4, 14, 3, h);
      px(5, 7, 1, 13, h);
      px(4, 7, 1, 11, hd);
      px(6, 7, 1, 9, hd);
      px(18, 7, 1, 13, hd);
      px(19, 7, 1, 11, h);
      px(17, 7, 1, 9, h);
      px(7, 7, 3, 1, h);
      px(8, 4, 1, 3, hd);
      px(12, 4, 1, 3, hd);
      px(15, 4, 1, 3, hd);
      px(9, 3, 4, 1, hl);
  }
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
};

export const portraitImg = (team: TeamSetup, p: PlayerSetup, className = 'face'): HTMLImageElement => {
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.width = 48;
  img.height = 54;
  img.src = portrait(team, p);
  return img;
};
