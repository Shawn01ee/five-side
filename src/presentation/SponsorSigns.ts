import { SLOTS, Boards, Mains, type BoardId, type Contract, type Sign } from '../application/Sponsors';
import type { Run } from '../application/Run';
import { tr } from '../i18n/Language';
import { el } from './dom';

/** A sponsor's sign, painted as it stands beside the pitch. */
export const sign = (s: Sign, className = ''): HTMLElement => {
  const e = el('span', `sp-sign ${className}`.trim(), s.name);
  e.style.setProperty('--bg', s.bg);
  e.style.setProperty('--fg', s.fg);
  return e;
};

const held = (c: Contract): HTMLElement => {
  const text = el('span', 'sp-text');
  text.append(el('span', '', Mains[c.id].says.money(c.money)), el('span', '', Mains[c.id].says.power(c.power)));
  return text;
};

/** A rented board: its sign, and what it does. */
export const rented = (id: BoardId): HTMLElement[] => [sign(Boards[id]), el('span', 'sp-text', Boards[id].text)];

/** The main sponsor and the four boards, empty ones too. */
export const signs = (run: Run): HTMLElement => {
  const list = el('ul', 'sp-list');
  if (run.main) {
    const li = el('li', 'main');
    li.append(sign(Mains[run.main.id]), held(run.main));
    list.append(li);
  }
  for (let i = 0; i < SLOTS; i++) {
    const id = run.boards[i];
    const li = el('li', id ? '' : 'free');
    if (id) li.append(...rented(id));
    else li.append(el('span', 'sp-sign', tr('빈 광고판', 'FREE BOARD')));
    list.append(li);
  }
  const panel = el('section', 'sp-board panel');
  panel.append(list);
  return panel;
};
