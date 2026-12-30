import type { PoolPlayer } from '../application/PlayerPool';
import { frameOf, type Tier } from '../application/Tiers';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { RoleLabels } from '../domain/models/Types';
import { overall } from '../domain/rules/Overall';
import { tr } from '../i18n/Language';
import { el, hex } from './dom';
import { portraitImg } from './Portrait';

type Key = keyof AttributeValues;
/** Clockwise from the top: what he does going forward on the right, passing and defending on the left. */
const OUTFIELD: readonly Key[] = ['sho', 'pac', 'dri', 'def', 'pas'];
const KEEPER: readonly Key[] = ['ref', 'han', 'pos', 'pac', 'pas'];

export const TIER_NAMES: Readonly<Record<Tier | 'street', string>> = {
  street: tr('동네', 'LOCAL'),
  bronze: tr('브론즈', 'BRONZE'), silver: tr('실버', 'SILVER'), gold: tr('골드', 'GOLD'), legend: tr('레전드', 'LEGEND'),
};

/** The one number for a player at his position, coloured against `than` when there is one to compare with. */
export const ovrBadge = (value: number, than = value): HTMLElement => {
  const badge = el('span', `ovr${value > than ? ' up' : value < than ? ' down' : ''}`, String(value));
  badge.title = tr('종합 능력치', 'Overall');
  return badge;
};

const NS = 'http://www.w3.org/2000/svg';
const W = 190;
const H = 164;
const CX = W / 2;
const CY = 84;
const R = 50;
/** The middle of the chart is this rating: nobody here is near 0, and the differences are what matters. */
const FLOOR = 40;

const node = (name: string, attrs: Readonly<Record<string, string | number>>, text?: string): SVGElement => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
};

export interface CardNotes {
  /** Somebody to compare with, as a dashed outline. Ignored between a keeper and an outfield player. */
  readonly than?: Pick<PlayerSetup, 'role' | 'attributes'>;
  /** Points just gained, beside the ratings. */
  readonly gains?: Readonly<Partial<Record<Key, number>>>;
}

/** A player's five main ratings as a pentagon. */
export const pentagon = (player: Pick<PlayerSetup, 'role' | 'attributes'>, notes: CardNotes = {}): SVGElement => {
  const than = notes.than && (notes.than.role === 'GK') === (player.role === 'GK') ? notes.than : undefined;
  const keys = player.role === 'GK' ? KEEPER : OUTFIELD;
  const at = (i: number, r: number): readonly [number, number] => {
    const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    return [CX + Math.cos(a) * r, CY + Math.sin(a) * r];
  };
  const points = (r: (i: number) => number): string => keys.map((_, i) => at(i, r(i)).map((v) => v.toFixed(1)).join(',')).join(' ');
  const reach = (a: AttributeValues) => (i: number): number => R * Math.min(1, Math.max(0.06, (a[keys[i]!] - FLOOR) / (99 - FLOOR)));
  const mine = player.attributes;
  const svg = node('svg', { class: 'penta', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': keys.map((k) => `${k.toUpperCase()} ${mine[k]}`).join(', ') });
  for (const f of [0.5, 1]) svg.append(node('polygon', { class: 'ring', points: points(() => R * f) }));
  keys.forEach((_, i) => {
    const [x, y] = at(i, R);
    svg.append(node('line', { class: 'ring', x1: CX, y1: CY, x2: x, y2: y }));
  });
  svg.append(node('polygon', { class: 'shape', points: points(reach(mine)) }));
  if (than) svg.append(node('polygon', { class: 'than', points: points(reach(than.attributes)) }));
  const best = Math.max(...keys.map((k) => mine[k]));
  // Beside each corner, clear of the chart.
  const label: ReadonlyArray<readonly [number, number, string]> = [[CX, 12, 'middle'], [CX + R + 6, 62, 'start'], [CX + 38, 138, 'start'], [CX - 38, 138, 'end'], [CX - R - 6, 62, 'end']];
  keys.forEach((k, i) => {
    const [x, y] = at(i, reach(mine)(i));
    svg.append(node('rect', { class: 'dot', x: (x - 2.5).toFixed(1), y: (y - 2.5).toFixed(1), width: 5, height: 5 }));
    const [lx, ly, anchor] = label[i]!;
    const gain = notes.gains?.[k] ?? 0;
    const diff = than ? mine[k] - than.attributes[k] : gain;
    svg.append(
      node('text', { class: 'key', x: lx, y: ly - (i === 0 ? 4 : 1), 'text-anchor': anchor }, k.toUpperCase()),
      node('text', { class: `val${diff > 0 ? ' up' : diff < 0 ? ' down' : !than && mine[k] === best ? ' best' : ''}`, x: lx, y: ly + (i === 0 ? 15 : 18), 'text-anchor': anchor }, gain > 0 ? `${mine[k]} +${gain}` : String(mine[k])),
    );
  });
  return svg;
};

/** What is printed on a player's card: his number and position, his face, his name and club, and his pentagon. */
export const cardFace = ({ club, season, player }: Pick<PoolPlayer, 'club' | 'season' | 'player'>, notes?: CardNotes): HTMLElement => {
  const tier = frameOf(player);
  const face = el('span', `fc ${tier}`);
  const top = el('span', 'fc-top');
  const rank = el('span', 'fc-rank');
  rank.append(el('b', '', String(overall(player))), el('small', '', RoleLabels[player.role]));
  const strip = el('span', 'fc-strip');
  for (const c of [club.kit.primary, club.kit.secondary, club.kit.shorts]) {
    const i = el('i');
    i.style.background = hex(c);
    strip.append(i);
  }
  top.append(rank, portraitImg(club, player), strip);
  const from = el('small', 'fc-from', season ? `${club.name} ${season}` : club.name);
  face.append(top, el('b', 'fc-name', player.name), from, pentagon(player, notes) as unknown as HTMLElement, el('span', 'fc-tier', TIER_NAMES[tier]));
  return face;
};
