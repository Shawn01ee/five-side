import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { HAIR_COLORS, HAIR_STYLE_NAMES, SKIN_TONES } from '../rendering/views/PlayerLooks';

const W = 16;
const H = 18;
const cache = new Map<string, string>();

const hex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
const shade = (c: number, f: number): string => {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * f));
  const b = Math.min(255, Math.round((c & 255) * f));
  return `rgb(${r},${g},${b})`;
};

/**
 * A 16×18 pixel portrait drawn from the same look data as the 3D player (skin, hair,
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
  // Shoulders and shirt with a collar.
  px(1, 14, 14, 4, hex(shirt));
  px(1, 14, 1, 4, shade(shirt, 0.75));
  px(14, 14, 1, 4, shade(shirt, 0.75));
  px(6, 14, 4, 1, hex(trim));
  // Neck and head: a rounded jaw narrowing to the chin, ears at eye height.
  px(6, 12, 4, 2, shade(skin, 0.85));
  px(4, 4, 8, 7, hex(skin));
  px(5, 11, 6, 1, hex(skin));
  px(6, 12, 4, 1, shade(skin, 0.92));
  px(11, 5, 1, 6, shade(skin, 0.86));
  px(10, 11, 1, 1, shade(skin, 0.86));
  px(3, 7, 1, 2, shade(skin, 0.9));
  px(12, 7, 1, 2, shade(skin, 0.8));
  // Eyes, brows, mouth.
  px(5, 8, 2, 1, '#0e1015');
  px(9, 8, 2, 1, '#0e1015');
  px(5, 10, 6, 1, shade(skin, 0.94));
  px(7, 11, 2, 1, shade(skin, 0.7));
  // Hair.
  const h = hex(hair);
  const hd = shade(hair, 0.7);
  const cuts = HAIR_STYLE_NAMES.length;
  switch (((Math.trunc(p.hairStyle) % cuts) + cuts) % cuts) {
    case 0: // short crop
      px(4, 3, 8, 2, h);
      px(4, 5, 1, 2, h);
      px(11, 5, 1, 2, hd);
      break;
    case 1: // buzz
      px(4, 4, 8, 1, hd);
      break;
    case 2: // longer, over the ears
      px(3, 3, 10, 2, h);
      px(3, 5, 2, 5, h);
      px(11, 5, 2, 5, hd);
      px(5, 5, 3, 1, h);
      break;
    case 3: // tall curls
      px(4, 1, 8, 4, h);
      px(3, 2, 1, 3, hd);
      px(12, 2, 1, 3, hd);
      px(5, 1, 1, 1, hd);
      px(9, 1, 1, 1, hd);
      break;
    case 4: // swept-up quiff with a side part, faded sides
      px(5, 1, 7, 1, h);
      px(4, 2, 8, 2, h);
      px(4, 2, 2, 1, hd);
      px(4, 4, 1, 2, hd);
      px(11, 4, 1, 2, hd);
      break;
    default: // dreadlocks to the shoulders
      px(3, 2, 10, 3, h);
      px(5, 2, 1, 1, hd);
      px(8, 2, 1, 1, hd);
      px(11, 2, 1, 1, hd);
      px(2, 5, 2, 8, h);
      px(12, 5, 2, 8, hd);
      px(3, 5, 1, 8, hd);
      px(4, 5, 1, 3, h);
      px(11, 5, 1, 3, hd);
  }
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
};

export const portraitImg = (team: TeamSetup, p: PlayerSetup, className = 'face'): HTMLImageElement => {
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.width = W * 3;
  img.height = H * 3;
  img.src = portrait(team, p);
  return img;
};
