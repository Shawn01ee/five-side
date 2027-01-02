import { FormationList, formationById, type Formation } from '../domain/models/Formation';
import { tr } from '../i18n/Language';
import { el } from './dom';

const NS = 'http://www.w3.org/2000/svg';
export const svgNode = (name: string, attrs: Readonly<Record<string, string | number>>): SVGElement => {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  return n;
};

/** An empty pitch the size of a stamp. */
export const pitchDrawing = (): SVGElement => {
  const svg = svgNode('svg', { viewBox: '0 0 48 48', width: 48, height: 48, 'aria-hidden': 'true', class: 'fp-pitch' });
  svg.append(svgNode('path', { class: 'fp-field', d: 'M1 1H47V47H1ZM1 24H47M16 1V6H32V1M16 47V42H32V47' }));
  return svg;
};

/** The shape on a small pitch, attacking up. The players who make it what it is are lit. */
const drawing = (f: Formation): SVGElement => {
  const svg = pitchDrawing();
  const at = (role: string): readonly [number, number] => {
    const { x, z } = f.slots.find((s) => s.role === role)!.attack;
    return [Math.round(24 + z * 24), Math.round(28 - x * 28)];
  };
  for (const [a, b] of f.lines) {
    const [x1, y1] = at(a);
    const [x2, y2] = at(b);
    svg.append(svgNode('line', { class: 'fp-line', x1, y1, x2, y2 }));
  }
  for (const { role } of f.slots) {
    if (role === 'GK') continue;
    const [x, y] = at(role);
    svg.append(svgNode('rect', { class: f.key.includes(role) ? 'fp-man key' : 'fp-man', x: x - 3, y: y - 3, width: 6, height: 6 }));
  }
  return svg;
};

/** Every formation as a small picture, and one line about the chosen one. */
export class FormationPicker {
  readonly root = el('div', 'fp');
  private readonly options = el('div', 'su-formations');
  private readonly note = el('p', 'fp-note');

  constructor(label: string, current: string, private readonly onPick: (id: string) => void) {
    this.options.setAttribute('role', 'group');
    this.options.setAttribute('aria-label', label);
    this.note.setAttribute('aria-live', 'polite');
    for (const f of FormationList) {
      const b = el('button');
      b.type = 'button';
      b.title = f.label;
      b.setAttribute('aria-label', f.label);
      b.append(drawing(f), el('b', '', f.label.split(' ')[0]!));
      b.addEventListener('click', () => {
        this.show(f.id);
        this.onPick(f.id);
      });
      this.options.append(b);
    }
    this.root.append(this.options, this.note);
    this.show(current);
  }

  show(id: string): void {
    const chosen = formationById(id);
    FormationList.forEach((f, i) => this.options.children[i]!.setAttribute('aria-pressed', String(f === chosen)));
    this.note.replaceChildren(el('b', '', chosen.label.split(' ').slice(1).join(' ')), el('span', '', chosen.description));
  }
}

export const FORMATION = tr('포메이션', 'Formation');
