import { FormationList, formationById } from '../domain/models/Formation';
import type { TeamSetup } from '../domain/models/TeamSetup';
import { RoleLabels, type PlayerRole } from '../domain/models/Types';
import { assignRole, ROLE_NAMES, ROLES } from '../domain/rules/RosterRules';
import { numberColour } from '../rendering/views/PlayerLooks';
import { colourChips } from './ColourChips';
import { el, hex } from './dom';
import { tr } from '../i18n/Language';

/** Match-only changes. Keep the roster order so player IDs, names and appearances stay paired. */
export class LineupPicker {
  readonly root = el('div', 'su-lineup');
  private readonly note = el('div', 'su-note');
  private readonly options = el('div', 'su-formations');
  private readonly slots = ROLES.map((role) => this.makeSlot(role));
  private selected: PlayerRole | null = null;
  private draft: TeamSetup;

  constructor(private readonly original: TeamSetup, colourExtra = 0) {
    this.draft = original;
    this.options.setAttribute('role', 'group');
    this.options.setAttribute('aria-label', original.name + tr(' 포메이션', ' formation'));
    for (const formation of FormationList) {
      const [shape, ...label] = formation.label.split(' ');
      const button = el('button');
      button.type = 'button';
      button.append(el('b', '', shape), ' ', label.join(' '));
      button.addEventListener('click', () => {
        this.draft = { ...this.draft, formationId: formation.id };
        this.selected = null;
        this.refresh();
      });
      this.options.append(button);
    }

    const layout = el('div', 'su-layout');
    const pitch = el('div', 'su-pitch');
    pitch.append(el('div', 'su-circle'));
    const list = el('ol');
    for (const { marker, row } of this.slots) {
      pitch.append(marker);
      const item = el('li');
      item.append(row);
      list.append(item);
    }
    layout.append(pitch, list);
    this.note.setAttribute('aria-live', 'polite');
    this.root.append(this.options, layout, this.note, colourChips(original.players, colourExtra));
    this.refresh();
  }

  get team(): TeamSetup {
    return this.draft;
  }

  reset(): void {
    this.draft = this.original;
    this.selected = null;
    this.refresh();
  }

  private makeSlot(role: PlayerRole) {
    const marker = el('button', 'su-marker');
    const row = el('button', 'su-player');
    const number = el('span', 'num');
    const position = el('abbr', 'pos', RoleLabels[role]);
    position.title = ROLE_NAMES[role];
    const name = el('span', 'su-name');
    row.append(number, position, name);
    marker.tabIndex = -1; // The corresponding row is the keyboard target.
    for (const button of [marker, row]) {
      button.type = 'button';
      button.addEventListener('click', () => this.pick(role));
    }
    return { role, marker, row, number, name };
  }

  private pick(role: PlayerRole): void {
    if (this.selected && this.selected !== role) {
      const players = this.draft.players.map((p) => ({ ...p }));
      const first = players.find((p) => p.role === this.selected)!;
      assignRole(players, first, role);
      this.draft = { ...this.draft, players };
      this.selected = null;
    } else {
      this.selected = this.selected === role ? null : role;
    }
    this.refresh();
  }

  private refresh(): void {
    const team = this.draft;
    const formation = formationById(team.formationId);
    FormationList.forEach((item, i) => {
      this.options.children[i]!.setAttribute('aria-pressed', String(item.id === formation.id));
    });
    this.note.textContent = formation.description;
    for (const { role, marker, row, number, name } of this.slots) {
      const player = team.players.find((p) => p.role === role)!;
      const slot = formation.slots.find((s) => s.role === role)!.attack;
      const selected = this.selected === role;
      if (selected) this.note.textContent = tr(player.name + ' 선수와 자리를 바꿀 선수를 선택하세요.', 'Pick the player to swap places with ' + player.name + '.');
      marker.style.left = (50 + slot.z * 46) + '%';
      marker.style.top = (44 - slot.x * 44) + '%';
      marker.style.backgroundColor = hex(role === 'GK' ? team.kit.goalkeeperPrimary : team.kit.primary);
      marker.style.color = numberColour(team, role === 'GK');
      const shirtNumber = String(player.shirtNumber);
      marker.textContent = shirtNumber;
      number.textContent = shirtNumber;
      name.textContent = player.name;
      const label = player.name + ' · ' + ROLE_NAMES[role];
      marker.title = label;
      row.title = label;
      marker.setAttribute('aria-label', label);
      marker.setAttribute('aria-pressed', String(selected));
      row.setAttribute('aria-pressed', String(selected));
    }
  }
}
