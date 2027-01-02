import { CORE_TACTICS, CoreTactics, type CoreTacticId } from '../domain/models/CoreTactic';
import { tr } from '../i18n/Language';
import { el } from './dom';
import { pitchDrawing, svgNode } from './FormationPicker';

type Spot = readonly [x: number, y: number];
interface Sketch {
  /** His own men, and the ones who make it what it is. */
  readonly men: readonly Spot[];
  readonly key?: readonly Spot[];
  /** Passes: plain lines. */
  readonly passes?: ReadonlyArray<readonly [Spot, Spot]>;
  /** Where somebody goes, or the ball: with a point. */
  readonly arrows?: ReadonlyArray<readonly [Spot, Spot]>;
}

/** Each idea in one look, attacking up. */
const SKETCHES: Readonly<Record<CoreTacticId, Sketch>> = {
  counter: { men: [[11, 38], [37, 38]], key: [[24, 36]], arrows: [[[24, 31], [24, 9]]] },
  oneTwo: { men: [[36, 24]], key: [[13, 38]], passes: [[[13, 38], [36, 24]], [[36, 24], [15, 12]]], arrows: [[[13, 32], [13, 9]]] },
  tikiTaka: { men: [[24, 11], [24, 38]], key: [[10, 25], [38, 25]], passes: [[[24, 11], [10, 25]], [[10, 25], [24, 38]], [[24, 38], [38, 25]], [[38, 25], [24, 11]], [[10, 25], [38, 25]]] },
  wings: { men: [[24, 32]], key: [[9, 38], [39, 38]], arrows: [[[9, 32], [9, 10]], [[39, 32], [39, 10]]] },
  press: { men: [[24, 35]], key: [[10, 28], [38, 28]], arrows: [[[13, 24], [21, 12]], [[35, 24], [27, 12]]] },
};

export const tacticDrawing = (id: CoreTacticId): SVGElement => {
  const svg = pitchDrawing();
  const { men, key = [], passes = [], arrows = [] } = SKETCHES[id];
  for (const [[x1, y1], [x2, y2]] of passes) svg.append(svgNode('line', { class: 'fp-line', x1, y1, x2, y2 }));
  for (const [[x1, y1], [x2, y2]] of arrows) {
    const d = Math.hypot(x2 - x1, y2 - y1);
    const [ux, uy] = [(x2 - x1) / d, (y2 - y1) / d];
    const [bx, by] = [x2 - ux * 6, y2 - uy * 6];
    svg.append(
      svgNode('line', { class: 'tp-run', x1, y1, x2: bx, y2: by }),
      svgNode('path', { class: 'tp-head', d: `M${x2} ${y2}L${bx - uy * 4} ${by + ux * 4}L${bx + uy * 4} ${by - ux * 4}Z` }),
    );
  }
  for (const [x, y] of [...men, ...key]) svg.append(svgNode('rect', { class: key.some((k) => k[0] === x && k[1] === y) ? 'fp-man key' : 'fp-man', x: x - 3, y: y - 3, width: 6, height: 6 }));
  return svg;
};

/** The five core tactics as small pictures, and one line about the chosen one. */
export class TacticPicker {
  readonly root = el('div', 'fp tp');

  constructor(current: CoreTacticId, onPick: (id: CoreTacticId) => void) {
    const options = el('div', 'su-formations tp-options');
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', tr('전술', 'Tactic'));
    for (const id of CORE_TACTICS) {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(id === current));
      b.append(tacticDrawing(id), el('b', '', CoreTactics[id].name));
      b.addEventListener('click', () => onPick(id));
      options.append(b);
    }
    const note = el('p', 'fp-note');
    note.append(el('b', '', CoreTactics[current].name), el('span', '', CoreTactics[current].text));
    this.root.append(options, note);
  }
}
