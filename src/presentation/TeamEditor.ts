import { FormationList, formationById } from '../domain/models/Formation';
import type { AttributePresetId, AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import type { PlayerRole, TeamSide } from '../domain/models/Types';
import {
  ATTRIBUTE_KEYS,
  OUTFIELD_ATTRIBUTE_KEYS,
  checkTeams,
  PLAY_STYLE_NAMES,
  PLAY_STYLES,
  presetAttributes,
  ROLE_NAMES,
  ROLES,
  type RosterIssue,
} from '../domain/rules/RosterRules';
import type { Rosters } from '../infrastructure/LocalRosterRepository';
import { HAIR_COLORS, HAIR_STYLE_NAMES, SKIN_TONES } from '../rendering/views/PlayerLooks';
import { el, hex } from './dom';
import { portrait } from './Portrait';
import { Screen } from './Screens';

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
const HAIR_COLOR_NAMES = ['검정', '흑갈색', '갈색', '밤색', '금발'];
const SKIN_NAMES = ['밝은', '중간 밝은', '중간', '어두운', '아주 어두운'];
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
  pac: '속도',
  sho: '슈팅',
  pas: '패스',
  dri: '드리블',
  def: '수비',
  sta: '체력',
  agi: '민첩성 · 방향 전환',
  cmp: '침착성 · 압박 속 정확도',
  ftc: '퍼스트 터치 · 강한 패스 받기',
  wkf: '약발 · 반대발 정확도',
  rea: '반응 속도 · 상황 판단',
  ref: '반사 신경',
  han: '핸들링',
  pos: '위치 선정',
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * Team editor: friends' names, numbers, positions, looks and ratings for both sides.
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

  constructor(parent: HTMLElement, private readonly ctx: TeamEditorContext) {
    super(parent, 'fe');
    const head = el('header', 's-head');
    const back = el('button', 's-back', '◀ BACK');
    back.type = 'button';
    back.append(el('kbd', '', 'ESC'));
    back.addEventListener('click', () => this.leave());
    head.append(back, el('h1', '', 'EDIT TEAMS'), this.tabs);
    this.root.append(el('div', 'fe-shade'), head, this.body);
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
      this.say('warn', '저장하지 않은 변경 사항이 있습니다. 한 번 더 누르면 저장하지 않고 나갑니다.');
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
    acts.append(this.button('기본값으로', () => this.resetSide(), 'btn warn'), this.button('SAVE', () => this.save(), 'btn go'));
    this.body.replaceChildren(grid, this.message, acts);
  }

  private teamPanel(team: DraftTeam): HTMLElement {
    const p = el('section', 'ed-team panel');
    p.append(el('h3', '', 'TEAM'));
    p.append(
      this.text('팀 이름', team.name, 24, (v) => {
        team.name = v;
      }),
      this.text('약자 (3글자)', team.abbreviation, 3, (v) => {
        team.abbreviation = v.toUpperCase();
      }),
    );
    const colors = el('div', 'colors');
    const kitFields: ReadonlyArray<readonly [keyof DraftTeam['kit'], string]> = [
      ['primary', '상의'],
      ['secondary', '번호'],
      ['shorts', '하의'],
      ['socks', '양말'],
      ['goalkeeperPrimary', '골키퍼'],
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
    f.append(el('span', '', '유니폼'), colors);
    const hint = el('small', 'field-hint', formationById(team.formationId).description);
    const formation = this.select('포메이션', FormationList.map((x) => [x.id, x.label] as const), formationById(team.formationId).id, (v) => {
      team.formationId = v;
      hint.textContent = formationById(v).description;
    });
    formation.append(hint);
    p.append(f, formation);
    return p;
  }

  private playersPanel(team: DraftTeam): HTMLElement {
    const p = el('section', 'ed-players panel');
    p.append(el('h3', '', 'PLAYERS'));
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
    face.dataset.player = String(index);
    face.src = portrait(team, player);
    const number = this.number('번호', player.shirtNumber, 1, 99, (v) => {
      player.shirtNumber = v;
    });
    const name = this.text('이름', player.name, 20, (v) => {
      player.name = v;
    });
    const nick = this.text('별명 (표시 이름)', player.nickname, 12, (v) => {
      player.nickname = v;
    });
    const role = this.select(
      '포지션',
      ROLES.map((r) => [r, ROLE_NAMES[r]] as const),
      player.role,
      (v) => this.changeRole(team, player, v as PlayerRole),
    );
    const style = this.select(
      '플레이 스타일',
      [...PLAY_STYLES.map((s) => [s, PLAY_STYLE_NAMES[s]] as const), ['custom', '커스텀'] as const],
      player.playStyle ?? 'custom',
      (v) => {
        if (v === 'custom') return;
        player.playStyle = v as AttributePresetId;
        player.attributes = presetAttributes(v as AttributePresetId);
        this.render();
      },
    );
    const more = el('button', 'pl-more', this.openRow === index ? '−' : '+');
    more.type = 'button';
    more.title = '외모·능력치';
    more.addEventListener('click', () => {
      this.openRow = this.openRow === index ? -1 : index;
      this.render();
    });
    row.append(face, number, name, nick, role, style, more);
    if (this.openRow === index) row.append(this.detail(team, player));
    return row;
  }

  private detail(team: DraftTeam, player: DraftPlayer): HTMLElement {
    const d = el('div', 'pl-detail');
    d.append(
      this.select('주발', [['right', '오른발'], ['left', '왼발']] as const, player.preferredFoot, (v) => {
        player.preferredFoot = v as 'left' | 'right';
      }),
      this.number('키 (cm)', Math.round(player.height * 100), 160, 195, (v) => {
        player.height = v / 100;
      }),
      this.select('피부', SKIN_TONES.map((_, i) => [String(i), SKIN_NAMES[i]!] as const), String(player.skinTone), (v) => {
        player.skinTone = Number(v);
        this.refreshFaces(team);
      }),
      this.select('헤어', HAIR_STYLES.map((n, i) => [String(i), n] as const), String(player.hairStyle), (v) => {
        player.hairStyle = Number(v);
        this.refreshFaces(team);
      }),
      this.select('머리색', HAIR_COLORS.map((_, i) => [String(i), HAIR_COLOR_NAMES[i]!] as const), String(player.hairColor), (v) => {
        player.hairColor = Number(v);
        this.refreshFaces(team);
      }),
    );
    const attrs = el('div', 'attrs');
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
        out.textContent = input.value;
        this.touch();
      });
      a.append(el('b', '', ATTR_LABELS[key]), input, out);
      attrs.append(a);
    }
    d.append(attrs);
    return d;
  }

  /** Positions stay a valid line-up: taking a position swaps it with whoever had it. */
  private changeRole(team: DraftTeam, player: DraftPlayer, role: PlayerRole): void {
    const holder = team.players.find((p) => p.role === role);
    if (holder && holder !== player) holder.role = player.role;
    player.role = role;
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
    this.say('warn', '기본 팀으로 되돌렸습니다. SAVE를 눌러야 적용됩니다.');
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
      this.say('err', '브라우저가 저장을 허용하지 않아 이번 실행에서만 적용됩니다.');
    } else {
      const warning = issues.find((i) => i.level === 'warning');
      this.say(warning ? 'warn' : 'ok', warning ? `저장했습니다. ${warning.message}` : '저장했습니다. 다음 경기부터 적용됩니다.');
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
