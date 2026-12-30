import { ClubPool, PlayerPool, samePerson, SeasonPool, type PoolPlayer } from '../application/PlayerPool';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { RoleLabels, type PlayerRole } from '../domain/models/Types';
import { PLAY_STYLE_NAMES, ROLE_NAMES } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { button, el, hex } from './dom';
import { portraitImg } from './Portrait';

type Place = 'all' | 'GK' | 'FIX' | 'ALA' | 'PIV';
const PLACES: readonly Place[] = ['all', 'GK', 'FIX', 'ALA', 'PIV'];
const placeOf = (role: PlayerRole): Place => (role === 'ALA_L' || role === 'ALA_R' ? 'ALA' : role);

const OUTFIELD: ReadonlyArray<keyof AttributeValues> = ['pac', 'sho', 'pas', 'dri', 'def'];
const KEEPER: ReadonlyArray<keyof AttributeValues> = ['ref', 'han', 'pos', 'pas'];

/** A club player as a card: face, club, style, and his ratings coloured against the player he would replace. */
export const playerCard = (choice: PoolPlayer, leaving: PlayerSetup, note: string | null, onPick: () => void): HTMLButtonElement => {
  const { club, player } = choice;
  const card = button('', onPick, 'pp-card');
  const who = el('div', 'pp-who');
  const clubLine = el('span', 'pp-from');
  const dot = el('i');
  dot.style.background = hex(club.kit.primary);
  clubLine.append(dot, choice.season ? `${club.name} ${choice.season}` : club.name);
  const style = player.playStyle && player.playStyle !== 'custom' ? PLAY_STYLE_NAMES[player.playStyle] : '';
  who.append(el('b', '', player.name), clubLine, el('span', 'pp-role', note ?? `${RoleLabels[player.role]} · ${style}`));
  const stats = el('div', 'pp-stats');
  for (const key of leaving.role === 'GK' ? KEEPER : OUTFIELD) {
    const diff = player.attributes[key] - leaving.attributes[key];
    const stat = el('span', diff > 0 ? 'up' : diff < 0 ? 'down' : '');
    stat.append(el('small', '', key.toUpperCase()), el('b', '', String(player.attributes[key])));
    stats.append(stat);
  }
  card.append(portraitImg(club, player), who, stats);
  return card;
};

export interface PickRequest {
  readonly team: readonly PlayerSetup[];
  /** Whose place is being filled. */
  readonly index: number;
  readonly onPick: (choice: PoolPlayer) => void;
  readonly onClose: () => void;
}

/**
 * Choose a club player for one place in your own team. Opens on the position being filled;
 * each card shows the ratings that matter there, coloured against the player he would replace.
 */
export class PlayerPicker {
  readonly root = el('div', 'pp hidden');
  private readonly out = el('p', 'pp-out');
  private readonly places = el('div', 'seg pp-places');
  private readonly clubs = el('select', 'pp-club');
  private readonly list = el('div', 'pp-list');
  private place: Place = 'all';
  private request: PickRequest | null = null;

  constructor() {
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', tr('선수 고르기', 'Pick a player'));
    const panel = el('div', 'pp-panel panel');
    const head = el('header', 'pp-head');
    head.append(el('h2', '', tr('선수 고르기', 'PICK A PLAYER')), button(tr('닫기', 'CLOSE'), () => this.close(), 'btn pp-close'), this.out);
    this.places.setAttribute('role', 'group');
    this.places.setAttribute('aria-label', tr('포지션', 'Position'));
    for (const place of PLACES) {
      this.places.append(
        button(place === 'all' ? tr('전체', 'ALL') : place, () => {
          this.place = place;
          this.render();
        }, ''),
      );
    }
    this.clubs.setAttribute('aria-label', tr('소속 팀', 'Club'));
    this.clubs.append(new Option(tr('모든 팀', 'All clubs'), ''));
    const group = (label: string, cards: readonly PoolPlayer[]): void => {
      const g = document.createElement('optgroup');
      g.label = label;
      for (const [from, c] of new Map(cards.map((p) => [p.from, p]))) g.append(new Option(c.season ? `${c.club.name} ${c.season}` : c.club.name, from));
      this.clubs.append(g);
    };
    group(tr('클럽', 'Clubs'), ClubPool);
    group(tr('시즌', 'Seasons'), SeasonPool.filter((p) => p.colour !== null));
    group(tr('국가대표', 'National teams'), SeasonPool.filter((p) => p.colour === null));
    this.clubs.addEventListener('change', () => this.render());
    const filters = el('div', 'pp-filters');
    filters.append(this.places, this.clubs);
    panel.append(head, filters, this.list);
    this.root.append(panel);
    // A press beside the panel closes it, like the close button.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.close();
    });
  }

  get isOpen(): boolean {
    return this.request !== null;
  }

  open(request: PickRequest): void {
    this.request = request;
    const leaving = request.team[request.index]!;
    this.place = placeOf(leaving.role);
    this.clubs.value = '';
    this.out.textContent = tr(`${ROLE_NAMES[leaving.role]} 자리 · 나가는 선수 ${leaving.name}`, `${ROLE_NAMES[leaving.role]} · replaces ${leaving.name}`);
    this.root.classList.remove('hidden');
    this.render();
    this.list.querySelector<HTMLButtonElement>('.pp-card:not(:disabled)')?.focus({ preventScroll: true });
  }

  close(): void {
    const request = this.request;
    if (!request) return;
    this.request = null;
    this.root.classList.add('hidden');
    request.onClose();
  }

  private render(): void {
    const request = this.request;
    if (!request) return;
    PLACES.forEach((place, i) => this.places.children[i]!.setAttribute('aria-pressed', String(place === this.place)));
    const shown = PlayerPool.filter(
      (p) => (this.place === 'all' || placeOf(p.player.role) === this.place) && (!this.clubs.value || p.from === this.clubs.value),
    );
    // Those already here cannot be picked, so they go last.
    const here = (p: PoolPlayer): number => Number(request.team.some((t) => samePerson(t, p.player)));
    shown.sort((a, b) => here(a) - here(b));
    this.list.replaceChildren(...shown.map((p) => this.card(p, request)));
    this.list.scrollTop = 0;
  }

  private card(choice: PoolPlayer, request: PickRequest): HTMLElement {
    const mine = request.team.some((p) => samePerson(p, choice.player));
    const card = playerCard(choice, request.team[request.index]!, mine ? tr('이미 우리 팀', 'Already in your team') : null, () => {
      this.close();
      request.onPick(choice);
    });
    card.disabled = mine;
    return card;
  }
}
