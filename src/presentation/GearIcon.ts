import { Gears, type GearId } from '../application/Gear';
import { el } from './dom';

/** Pixel pictures of the gear. `k` outline, `#` its colour, `o` the shaded side, `+` the light, `w` white. */
const BOOT = [
  '.kkkkk........',
  '.k+##k........',
  '.k+##kk.......',
  '.k+#w#kk......',
  '.k+##w##kkk...',
  '.k+###w###+kk.',
  '.k##########+k',
  '.koooooooooook',
  '.kwwwwwwwwwwwk',
  '.kkkkkkkkkkkkk',
  '..kk.kk...kk..',
];
const GLOVE = [
  '...kkkkkkk....',
  '..k+k#k#k#k...',
  '..k+k#k#k#k...',
  '..k+k#k#k#kkk.',
  '..k+#######k#k',
  '..k+#########k',
  '..k+########k.',
  '...k#######k..',
  '...kwwwwwwwk..',
  '...k#####ook..',
  '...kkkkkkkkk..',
];
const SHIN = [
  '...kkkkkkkk...',
  '..k++####ook..',
  '..k+#k##k#ok..',
  '..k+#k##k#ok..',
  '..k+#k##k#ok..',
  '..k+#k##k#ok..',
  '...k#k##k#k...',
  '...k#k##k#k...',
  '...kwwwwwwk...',
  '....k####k....',
  '.....kkkk.....',
];
const KNEE = [
  '....kkkkkk....',
  '...kwwwwwwk...',
  '...k######k...',
  '..k+#kkkk#ok..',
  '.k+#k++##k#ok.',
  '.k+#k+###k#ok.',
  '.k##k####k#ok.',
  '..k##kkkk#ok..',
  '...k#####ok...',
  '...kwwwwwwk...',
  '....kkkkkk....',
];
const HEART = [
  '..kkk....kkk..',
  '.k+++kkkk###k.',
  'k+w########ook',
  'k+###w######ok',
  'kwwwwwkw#wwwwk',
  '.k####wkw#ook.',
  '..k###w###ok..',
  '...k#####ok...',
  '....k##ok.....',
  '.....kkk......',
];
const CHAIN = [
  '.k#k......k#k.',
  '.k+k......k#k.',
  '.k#k......kok.',
  '..k#k....k#k..',
  '..k+#k..k#ok..',
  '...k##kk#ok...',
  '....kk++kk....',
  '....k+w##k....',
  '....k+##ok....',
  '....k##ook....',
  '.....kkkk.....',
];
const SHADES = [
  '..............',
  '.k..........k.',
  'k............k',
  'kkkkkkkkkkkkkk',
  'k+w###kk+w###k',
  'k+####kk+####k',
  'k####ok.k###ok',
  '.k##ok..k##ok.',
  '..kkk....kkk..',
  '..............',
];
const CUSHION = [
  '..............',
  '.kk........kk.',
  'k++kkkkkkkk##k',
  '.k++########k.',
  '.k+###ww####k.',
  '.k+##w##w##ok.',
  '.k###w##w##ok.',
  '.k####ww##ook.',
  '.k########ook.',
  'k##kkkkkkkkook',
  '.kk........kk.',
];
const PICTURES: Readonly<Record<GearId, readonly string[]>> = {
  spikes: BOOT, cannon: BOOT, rice: BOOT, tops: BOOT, octopus: GLOVE, springs: GLOVE, shins: SHIN, knees: KNEE, heart: HEART, chain: CHAIN, shades: SHADES, cushion: CUSHION,
};
const W = 14;
const H = 12;
const cache = new Map<GearId, string>();

const draw = (id: GearId): string => {
  const hit = cache.get(id);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const { colour } = Gears[id];
  const lit = (f: number): string => `rgb(${[16, 8, 0].map((s) => Math.min(255, Math.round(((colour >> s) & 255) * f + (f > 1 ? 40 : 0)))).join(',')})`;
  const inks: Readonly<Record<string, string>> = { k: '#0a0f13', '#': lit(1), o: lit(0.72), '+': lit(1.1), w: '#f6f1e3' };
  const rows = PICTURES[id];
  const top = Math.floor((H - rows.length) / 2);
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    const ink = inks[ch];
    if (!ink) return;
    g.fillStyle = ink;
    g.fillRect(x, top + y, 1, 1);
  }));
  const url = c.toDataURL();
  cache.set(id, url);
  return url;
};

export const gearIcon = (id: GearId): HTMLImageElement => {
  const img = el('img', 'gr-icon');
  img.src = draw(id);
  img.alt = Gears[id].name;
  return img;
};
