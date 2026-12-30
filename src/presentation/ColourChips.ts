import { teamColours } from '../application/TeamColour';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { tr } from '../i18n/Language';
import { el } from './dom';

/** The team colours a five plays under, and what each one brings. */
export const colourChips = (players: readonly PlayerSetup[], extra = 0): HTMLElement => {
  const root = el('div', 'tc');
  const active = teamColours(players, extra);
  root.append(el('span', 'tc-label', tr('팀컬러', 'TEAM COLOURS')));
  if (active.length === 0) root.append(el('span', 'tc-none', tr('없음 (같은 클럽·나라 2명부터)', 'None (two of one club or country)')));
  for (const c of active) {
    const chip = el('span', `tc-chip ${c.kind}`);
    const keys = c.kind === 'complete' ? tr('주요 능력치', 'main ratings') : c.keys.map((k) => k.toUpperCase()).join(' ');
    chip.append(el('b', '', c.kind === 'complete' ? c.name : `${c.name} ${c.count}`), el('span', '', `${keys} +${c.bonus}`));
    chip.title = c.members.map((i) => players[i]!.name).join(', ');
    root.append(chip);
  }
  return root;
};
