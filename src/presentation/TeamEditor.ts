import { FormationList, formationById } from '../domain/models/Formation';
import type { AttributePresetId, AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PlayerRole, TeamSide } from '../domain/models/Types';
import { isRetiredTeam } from '../domain/rules/RetiredTeams';
import {
  ATTRIBUTE_KEYS,
  OUTFIELD_ATTRIBUTE_KEYS,
  assignRole,
  checkTeams,
  PLAY_STYLE_NAMES,
  PLAY_STYLES,
  presetAttributes,
  ROLE_NAMES,
  ROLES,
  signPlayer,
  type RosterIssue,
} from '../domain/rules/RosterRules';
import type { Rosters } from '../infrastructure/LocalRosterRepository';
import { HAIR_COLORS, HAIR_STYLE_NAMES, SKIN_TONES } from '../rendering/views/PlayerLooks';
import { colourChips } from './ColourChips';
import { el, hex } from './dom';
import { overall } from '../domain/rules/Overall';
import { ovrBadge, pentagon } from './PlayerCard';
import { PlayerPicker } from './PlayerPicker';
import { portrait } from './Portrait';
import { traitOf } from '../domain/rules/PlayStyleTraits';
import { Screen } from './Screens';
import { tr } from '../i18n/Language';

type Mutable<T> = { -readonly [K in keyof T]: T[K] extends object ? Mutable<T[K]> : T[K] };
type DraftPlayer = Mutable<Omit<PlayerSetup, 'attributes'>> & { attributes: Mutable<AttributeValues> };
interface DraftTeam extends Mutable<Omit<TeamSetup, 'players' | 'kit'>> {
  kit: Mutable<TeamSetup['kit']>;
  players: DraftPlayer[];
}

export interface TeamEditorContext {
  readonly load: () => Rosters;
  /** Persists the rosters; returns false if the browser refused to store them. */
  readonly save: (rosters: Rosters) => boolean;
  readonly defaults: () => Rosters;
  readonly onBack: () => void;
}

const HAIR_STYLES = HAIR_STYLE_NAMES;
const HAIR_COLOR_NAMES = [tr('검정', 'Black'), tr('흑갈색', 'Dark brown'), tr('갈색', 'Brown'), tr('밤색', 'Chestnut'), tr('금발', 'Blond')];
const SKIN_NAMES = [tr('밝은', 'Light'), tr('중간 밝은', 'Medium light'), tr('중간', 'Medium'), tr('어두운', 'Dark'), tr('아주 어두운', 'Very dark')];
const ATTR_LABELS: Readonly<Record<(typeof ATTRIBUTE_KEYS)[number], string>> = {
  pac: 'PAC',
  sho: 'SHO',
  pas: 'PAS',
  dri: 'DRI',
  def: 'DEF',
  sta: 'STA',
  agi: 'AGI',
  cmp: 'CMP',
  ftc: 'FTC',
  wkf: 'WKF',
  rea: 'REA',
  ref: 'REF',
  han: 'HAN',
  pos: 'POS',
};

const ATTR_HINTS: Readonly<Record<(typeof ATTRIBUTE_KEYS)[number], string>> = {
  pac: tr('속도', 'Pace'),
  sho: tr('슈팅', 'Shooting'),
  pas: tr('패스', 'Passing'),
  dri: tr('드리블', 'Dribbling'),
  def: tr('수비', 'Defending'),
  sta: tr('체력', 'Stamina'),
  agi: tr('민첩성 · 방향 전환', 'Agility · changes of direction'),
  cmp: tr('침착성 · 압박 속 정확도', 'Composure · accuracy under pressure'),
  ftc: tr('퍼스트 터치 · 강한 패스 받기', 'First touch · taking hard passes'),
  wkf: tr('약발 · 반대발 정확도', 'Weak foot · off-foot accuracy'),
  rea: tr('반응 속도 · 상황 판단', 'Reactions · reading the game'),
  ref: tr('반사 신경', 'Reflexes'),
  han: tr('핸들링', 'Handling'),
  pos: tr('위치 선정', 'Positioning'),
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * Team editor: friends' names, numbers, positions, looks and ratings for both sides, or
 * players picked from the clubs.
 * Edits a draft; nothing reaches the game until it validates and is saved.
 */
export class TeamEditor extends Screen {
  private draft: Record<TeamSide, DraftTeam> | null = null;
  private side: TeamSide = 'home';
  private openRow = -1;
  private dirty = false;
  private leaveArmed = false;
  private readonly tabs = el('div', 'ed-tabs');
  private readonly body = el('div', 's-body');
  private readonly message = el('div', 'ed-msg');
  private readonly head = el('header', 's-head');
  private readonly picker = new PlayerPicker();

  constructor(parent: HTMLElement, private readonly ctx: TeamEditorContext) {
    super(parent, 'fe ed-screen');
    this.message.setAttribute('role', 'status');
    const back = el('button', 's-back', '◀ BACK');
    back.type = 'button';
    back.append(el('kbd', '', 'ESC'));
    back.addEventListener('click', () => this.leave());
    this.head.append(back, el('h1', '', 'EDIT TEAMS'), this.tabs);
    this.root.append(el('div', 'fe-shade'), this.head, this.body);
    // Beside the screen, not in it: the screen scrolls, the picker covers what is on show.
    parent.append(this.picker.root);
  }

  override open(): void {
    this.draft = clone(this.ctx.load()) as unknown as Record<TeamSide, DraftTeam>;
    this.dirty = false;
    this.leaveArmed = false;
    this.openRow = -1;
    this.say('', '');
    super.open();
    this.render();
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    if (this.picker.isOpen) {
      this.picker.close();
      return true;
    }
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLSelectElement) {
      active.blur();
      return true;
    }
    this.leave();
    return true;
  }

  private leave(): void {
    if (this.dirty && !this.leaveArmed) {
      this.leaveArmed = true;
      this.say('warn', tr('저장하지 않은 변경 사항이 있습니다. 한 번 더 누르면 저장하지 않고 나갑니다.', 'You have unsaved changes. Press again to leave without saving.'));
      return;
    }
    this.ctx.onBack();
  }

  private touch(): void {
    this.dirty = true;
    this.leaveArmed = false;
  }

  private say(kind: '' | 'ok' | 'err' | 'warn', text: string): void {
    this.message.className = `ed-msg ${kind}`;
    this.message.textContent = text;
  }

  // ---------------------------------------------------------------------------

  private render(): void {
    if (!this.draft) return;
    this.tabs.replaceChildren();
    for (const s of ['home', 'away'] as const) {
      const b = el('button', 'btn', s === 'home' ? `HOME · ${this.draft.home.abbreviation}` : `AWAY · ${this.draft.away.abbreviation}`);
      b.type = 'button';
      if (s === this.side) b.classList.add('go');
      b.addEventListener('click', () => {
        this.side = s;
        this.openRow = -1;
        this.render();
      });
      this.tabs.append(b);
    }
    const team = this.draft[this.side];
    const grid = el('div', 'ed-grid');
    grid.append(this.teamPanel(team), this.playersPanel(team));
    const acts = el('div', 'su-acts');
    acts.append(this.button(tr('기본값으로', 'Defaults'), () => this.resetSide(), 'btn warn'), this.button('SAVE', () => this.save(), 'btn go'));
    const foot = el('footer', 'ed-foot');
    foot.append(this.message, acts);
    this.body.replaceChildren(...(isRetiredTeam(team as unknown as TeamSetup) ? [this.retiredNotice(team)] : []), grid, foot);
  }

  /** A dissolved example team the user had edited: kept, and theirs to replace. */
  private retiredNotice(team: DraftTeam): HTMLElement {
    const n = el('div', 'ed-old panel');
    n.append(
      el('span', '', tr(`해체된 예전 기본 팀(${team.name})입니다. 직접 고친 내용이 있어 그대로 두었습니다.`, `${team.name} is an old default team that has been dissolved. You had edited it, so it was kept.`)),
      this.button(tr('새 기본 팀으로', 'Use the new team'), () => this.resetSide(), 'btn'),
    );
    return n;
  }

  /** Fill one place with a club player, chosen in the picker. */
  private pick(team: DraftTeam, index: number): void {
    const focusRow = (): void => this.body.querySelector<HTMLButtonElement>(`.pl-pick[data-player="${index}"]`)?.focus({ preventScroll: true });
    this.head.inert = this.body.inert = true;
    this.picker.open({
      team: team.players as unknown as readonly PlayerSetup[],
      index,
      onClose: () => {
        this.head.inert = this.body.inert = false;
        focusRow();
      },
      onPick: ({ player }) => {
        const leaving = team.players[index]!.name;
        const signed = signPlayer(team.players as unknown as readonly PlayerSetup[], index, player);
        team.players[index] = clone(signed) as unknown as DraftPlayer;
        this.touch();
        this.render();
        focusRow();
        const number = signed.shirtNumber === player.shirtNumber ? '' : tr(` ${player.shirtNumber}번은 이미 있어 ${signed.shirtNumber}번을 답니다.`, ` Number ${player.shirtNumber} is taken: new number ${signed.shirtNumber}.`);
        this.say('warn', tr(`${leaving} 대신 ${player.name}.${number} SAVE를 눌러야 적용됩니다.`, `${player.name} in for ${leaving}.${number} Press SAVE to apply it.`));
      },
    });
  }

  private teamPanel(team: DraftTeam): HTMLElement {
    const p = el('section', 'ed-team panel');
    p.append(el('h3', '', 'TEAM'));
    p.append(
      this.text(tr('팀 이름', 'Team name'), team.name, 24, (v) => {
        team.name = v;
      }),
      this.text(tr('약자 (3글자)', 'Abbreviation (3 letters)'), team.abbreviation, 3, (v) => {
        team.abbreviation = v.toUpperCase();
      }),
    );
    const colors = el('div', 'colors');
    const kitFields: ReadonlyArray<readonly [keyof DraftTeam['kit'], string]> = [
      ['primary', tr('상의', 'Shirt')],
      ['secondary', tr('번호', 'Number')],
      ['shorts', tr('하의', 'Shorts')],
      ['socks', tr('양말', 'Socks')],
      ['goalkeeperPrimary', tr('골키퍼', 'Keeper')],
    ];
    for (const [key, label] of kitFields) {
      const l = el('label');
      const input = el('input');
      input.type = 'color';
      input.value = hex(team.kit[key]);
      input.addEventListener('input', () => {
        team.kit[key] = parseInt(input.value.slice(1), 16);
        this.touch();
        this.refreshFaces(team);
      });
      l.append(input, label);
      colors.append(l);
    }
    const f = el('div', 'field');
    f.append(el('span', '', tr('유니폼', 'Kit')), colors);
    const hint = el('small', 'field-hint', formationById(team.formationId).description);
    const formation = this.select(tr('포메이션', 'Formation'), FormationList.map((x) => [x.id, x.label] as const), formationById(team.formationId).id, (v) => {
      team.formationId = v;
      hint.textContent = formationById(v).description;
    });
    formation.append(hint);
    p.append(f, formation);
    return p;
  }

  private playersPanel(team: DraftTeam): HTMLElement {
    const p = el('section', 'ed-players panel');
    p.append(el('h3', '', 'PLAYERS'), colourChips(team.players as unknown as readonly PlayerSetup[]));
    const order = [...team.players].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
    for (const player of order) {
      const index = team.players.indexOf(player);
      p.append(this.playerRow(team, player, index));
    }
    return p;
  }

  private playerRow(team: DraftTeam, player: DraftPlayer, index: number): HTMLElement {
    const row = el('div', `pl-row${this.openRow === index ? ' open' : ''}`);
    const face = el('img', 'face');
    face.alt = '';
    face.dataset.player = String(index);
    face.src = portrait(team, player);
    const pick = this.button('', () => this.pick(team, index), 'pl-pick');
    pick.dataset.player = String(index);
    pick.setAttribute('aria-label', tr(`${player.name} 대신 다른 선수 고르기`, `Pick another player for ${player.name}`));
    pick.append(face, ovrBadge(overall(player)), el('span', 'pl-swap', tr('교체', 'PICK')));
    const number = this.number(tr('번호', 'Number'), player.shirtNumber, 1, 99, (v) => {
      player.shirtNumber = v;
    });
    const name = this.text(tr('이름', 'Name'), player.name, 20, (v) => {
      player.name = v;
      delete player.origin; // renamed: a friend now, not the club player
    });
    const nick = this.text(tr('표시 이름', 'Shown name'), player.nickname, 12, (v) => {
      player.nickname = v;
    });
    const role = this.select(
      tr('포지션', 'Position'),
      ROLES.map((r) => [r, ROLE_NAMES[r]] as const),
      player.role,
      (v) => this.changeRole(team, player, v as PlayerRole),
    );
    const style = this.select(
      tr('플레이 스타일', 'Play style'),
      [...PLAY_STYLES.map((s) => [s, PLAY_STYLE_NAMES[s]] as const), ['custom', tr('커스텀', 'Custom')] as const],
      player.playStyle ?? 'custom',
      (v) => {
        if (v === 'custom') return;
        player.playStyle = v as AttributePresetId;
        player.attributes = presetAttributes(v as AttributePresetId);
        this.render();
      },
    );
    const more = this.button('', () => {
      this.openRow = this.openRow === index ? -1 : index;
      this.render();
    }, 'pl-more');
    more.title = tr('외모·능력치', 'Looks · stats');
    more.setAttribute('aria-expanded', String(this.openRow === index));
    more.append(el('span', '', more.title), el('b', '', this.openRow === index ? '−' : '+'));
    number.classList.add('f-num');
    name.classList.add('f-name');
    nick.classList.add('f-nick');
    role.classList.add('f-role');
    style.classList.add('f-style');
    row.append(pick, number, name, nick, role, style, more);
    if (this.openRow === index) row.append(this.detail(team, player));
    return row;
  }

  private detail(team: DraftTeam, player: DraftPlayer): HTMLElement {
    const d = el('div', 'pl-detail');
    d.append(
      this.select(tr('주발', 'Strong foot'), [['right', tr('오른발', 'Right')], ['left', tr('왼발', 'Left')]] as const, player.preferredFoot, (v) => {
        player.preferredFoot = v as 'left' | 'right';
      }),
      this.number(tr('키 (cm)', 'Height (cm)'), Math.round(player.height * 100), 160, 195, (v) => {
        player.height = v / 100;
      }),
      this.select(tr('피부', 'Skin'), SKIN_TONES.map((_, i) => [String(i), SKIN_NAMES[i]!] as const), String(player.skinTone), (v) => {
        player.skinTone = Number(v);
        this.refreshFaces(team);
      }),
      this.select(tr('헤어', 'Hair'), HAIR_STYLES.map((n, i) => [String(i), n] as const), String(player.hairStyle), (v) => {
        player.hairStyle = Number(v);
        this.refreshFaces(team);
      }),
      this.select(tr('머리색', 'Hair colour'), HAIR_COLORS.map((_, i) => [String(i), HAIR_COLOR_NAMES[i]!] as const), String(player.hairColor), (v) => {
        player.hairColor = Number(v);
        this.refreshFaces(team);
      }),
    );
    const trait = el('p', 'pl-trait');
    const describe = (): void => {
      const t = traitOf(player.playStyle);
      trait.replaceChildren(el('b', '', t.name), ...[t.summary, t.movement].filter((line) => line !== '').map((line) => el('span', '', line)));
    };
    describe();
    d.append(trait);
    const attrs = el('div', 'attrs');
    const chart = el('div', 'pl-chart');
    const draw = (): void => chart.replaceChildren(pentagon(player as unknown as PlayerSetup));
    draw();
    const keys = player.role === 'GK' ? ATTRIBUTE_KEYS : OUTFIELD_ATTRIBUTE_KEYS;
    for (const key of keys) {
      const a = el('label', 'attr');
      a.title = ATTR_HINTS[key];
      const input = el('input');
      input.type = 'range';
      input.min = '1';
      input.max = '99';
      input.value = String(player.attributes[key]);
      const out = el('output', '', input.value);
      input.addEventListener('input', () => {
        player.attributes[key] = Number(input.value);
        player.playStyle = 'custom';
        describe();
        out.textContent = input.value;
        const badge = d.closest('.pl-row')?.querySelector('.pl-pick .ovr');
        if (badge) badge.textContent = String(overall(player));
        draw();
        this.touch();
      });
      a.append(el('b', '', ATTR_LABELS[key]), input, out);
      attrs.append(a);
    }
    d.append(chart, attrs);
    return d;
  }

  /** Positions stay a valid line-up: taking a position swaps it with whoever had it. */
  private changeRole(team: DraftTeam, player: DraftPlayer, role: PlayerRole): void {
    assignRole(team.players, player, role);
    this.render();
  }

  private refreshFaces(team: DraftTeam): void {
    for (const img of this.body.querySelectorAll<HTMLImageElement>('img.face[data-player]')) {
      const p = team.players[Number(img.dataset.player)];
      if (p) img.src = portrait(team, p);
    }
  }

  private resetSide(): void {
    if (!this.draft) return;
    this.draft[this.side] = clone(this.ctx.defaults()[this.side]) as unknown as DraftTeam;
    this.openRow = -1;
    this.touch();
    this.render();
    this.say('warn', tr('기본 팀으로 되돌렸습니다. SAVE를 눌러야 적용됩니다.', 'Reset to the default team. Press SAVE to apply it.'));
  }

  private save(): void {
    if (!this.draft) return;
    const rosters = this.draft as unknown as Rosters;
    const issues: RosterIssue[] = checkTeams(rosters.home, rosters.away);
    const errors = issues.filter((i) => i.level === 'error');
    if (errors.length > 0) {
      this.say('err', errors.slice(0, 3).map((e) => e.message).join('  '));
      return;
    }
    if (!this.ctx.save(clone(rosters))) {
      this.say('err', tr('브라우저가 저장을 허용하지 않아 이번 실행에서만 적용됩니다.', 'The browser does not allow saving, so this only applies to this session.'));
    } else {
      const warning = issues.find((i) => i.level === 'warning');
      this.say(warning ? 'warn' : 'ok', warning ? tr(`저장했습니다. ${warning.message}`, `Saved. ${warning.message}`) : tr('저장했습니다. 다음 경기부터 적용됩니다.', 'Saved. It applies from the next match.'));
    }
    this.dirty = false;
    this.leaveArmed = false;
    this.render();
  }

  // ---------------------------------------------------------------------------

  private field(label: string, control: HTMLElement): HTMLElement {
    const f = el('label', 'field');
    f.append(el('span', '', label), control);
    return f;
  }

  private text(label: string, value: string, max: number, set: (v: string) => void): HTMLElement {
    const input = el('input');
    input.type = 'text';
    input.value = value;
    input.maxLength = max;
    input.spellcheck = false;
    input.addEventListener('input', () => {
      set(input.value);
      this.touch();
    });
    return this.field(label, input);
  }

  private number(label: string, value: number, min: number, max: number, set: (v: number) => void): HTMLElement {
    const input = el('input');
    input.type = 'number';
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    input.addEventListener('change', () => {
      const v = Math.min(max, Math.max(min, Math.round(Number(input.value) || min)));
      input.value = String(v);
      set(v);
      this.touch();
    });
    return this.field(label, input);
  }

  private select(label: string, options: ReadonlyArray<readonly [string, string]>, value: string, set: (v: string) => void): HTMLElement {
    const s = el('select');
    for (const [v, text] of options) {
      const o = el('option', '', text);
      o.value = v;
      s.append(o);
    }
    s.value = value;
    s.addEventListener('change', () => {
      set(s.value);
      this.touch();
    });
    return this.field(label, s);
  }

  private button(label: string, onClick: () => void, cls: string): HTMLButtonElement {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
}
