import type { AxisScore } from '../application/Profile';
import { tr } from '../i18n/Language';
import { el } from './dom';

const NS = 'http://www.w3.org/2000/svg';
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string | number>>): SVGElementTagNameMap[K] => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

const R = 100;
/** Room for the dots on the outer ring. */
const PAD = 8;

/** Corner `i` of `n` at `value` (0–100) around the origin, the first one straight up. */
const corner = (i: number, n: number, value: number): readonly [number, number] => {
  const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
  const r = (R * Math.min(100, Math.max(0, value))) / 100;
  return [Math.cos(a) * r, Math.sin(a) * r];
};
const polygon = (values: readonly number[]): string => values.map((v, i) => corner(i, values.length, v).map((x) => x.toFixed(1)).join(',')).join(' ');

/** Where each of the six labels sits around the drawing (grid areas in main.css), clockwise from the top. */
const PLACES = ['top', 'right-up', 'right-down', 'bottom', 'left-down', 'left-up'] as const;

/**
 * The six-sided chart: all matches as a filled shape, recent form as a dashed line over it, and
 * the CPU's average as the marked ring at 50. The labels are ordinary text in grid cells around
 * the drawing, so they keep their size on a small screen and cannot run into it or each other.
 * `onPoint` hears which side is pointed at.
 */
export const radarChart = (all: readonly AxisScore[], recent: readonly AxisScore[] | null, onPoint: (index: number | null) => void): HTMLElement => {
  const n = all.length;
  const root = el('div', 'radar');
  const halfWidth = Math.cos(Math.PI / 6) * R + PAD;
  const drawing = svg('svg', { viewBox: `${-halfWidth} ${-R - PAD} ${halfWidth * 2} ${(R + PAD) * 2}`, role: 'img' });
  drawing.setAttribute('aria-label', tr(`경기력 그래프. ${all.map((s) => `${s.axis.label} ${s.score}`).join(', ')}`, `How you play. ${all.map((s) => `${s.axis.label} ${s.score}`).join(', ')}`));
  for (const ring of [25, 50, 75, 100]) drawing.append(svg('polygon', { points: polygon(all.map(() => ring)), class: ring === 50 ? 'ring mid' : 'ring' }));
  all.forEach((_, i) => {
    const [x, y] = corner(i, n, 100);
    drawing.append(svg('line', { x1: 0, y1: 0, x2: x, y2: y, class: 'spoke' }));
  });
  drawing.append(svg('polygon', { points: polygon(all.map((s) => s.score)), class: 'shape all' }));
  if (recent) drawing.append(svg('polygon', { points: polygon(recent.map((s) => s.score)), class: 'shape form' }));
  const hear = (target: Element, i: number): void => {
    target.addEventListener('pointerenter', () => onPoint(i));
    target.addEventListener('pointerleave', () => onPoint(null));
  };
  all.forEach((s, i) => {
    const [x, y] = corner(i, n, s.score);
    const hit = svg('circle', { cx: x, cy: y, r: 16, class: 'hit' });
    hear(hit, i);
    drawing.append(svg('circle', { cx: x, cy: y, r: 4.5, class: s.enough ? 'dot' : 'dot few' }), hit);
    const label = el('div', `radar-label ${PLACES[i]!}`);
    label.append(el('span', '', s.axis.label), s.enough ? el('b', '', String(s.score)) : el('small', '', tr('기록 적음', 'Few tries')));
    hear(label, i);
    root.append(label);
  });
  root.append(drawing);
  return root;
};
