import { TeamCatalogue } from '../application/ClubRosters';
import { changeStrip } from '../application/Career';
import { SeasonTeams } from '../application/SeasonTeams';
import { CameraConfig, type CameraPresetId } from '../config/CameraConfig';
import { DIFFICULTY_ORDER, Difficulty, type DifficultyId } from '../config/DifficultyConfig';
import { GraphicsLimits, QualityPresets, RenderModes, ScreenStyles, type GraphicsSettings, type QualityPresetId, type RenderModeId, type ScreenStyleId } from '../config/GraphicsConfig';
import type { GoalRecord } from '../domain/entities/Match';
import type { TeamSetup } from '../domain/models/TeamSetup';
import type { TeamSide } from '../domain/models/Types';
import type { Run, RunRecord } from '../application/Run';
import { ROLE_NAMES } from '../domain/rules/RosterRules';
import type { SideStats } from '../application/MatchStats';
import type { Weather } from '../config/WeatherConfig';
import { el, kit, readableHex } from './dom';
import type { TouchSettings } from './TouchSettings';
import { LineupPicker } from './LineupPicker';
import { portraitImg } from './Portrait';
import { runAside, runHero } from './RunGlance';
import { getLanguage, setLanguage, tr, type LanguageId } from '../i18n/Language';

// ---------------------------------------------------------------------------
// Controls (only controls that work are listed)
// ---------------------------------------------------------------------------

const CONTROLS: ReadonlyArray<readonly [string, string] | string> = [
  tr('공을 가졌을 때', 'With the ball'),
  ['← ↑ → ↓', tr('드리블 — 발로 툭툭 치며 몰고 갑니다 · 손을 떼면 발바닥으로 공을 멈춤', 'Dribble — nudge the ball along · release to stop it under your sole')],
  ['E', tr('대시 (공을 더 길게 치고 달림)', 'Sprint (knock the ball further ahead)')],
  ['C', tr('컨트롤 드리블 · 가까운 수비수 반대편으로 공 감추기', 'Close control · shield the ball from the nearest defender')],
  ['S', tr('짧은 패스 · Z+S 드리븐 · Q+S 패스 앤 런', 'Short pass · Z+S driven · Q+S pass and run')],
  ['W', tr('스루 패스 · Q+W 로빙 스루', 'Through pass · Q+W lofted through')],
  ['A', tr('로빙 패스 · 크로스', 'Lofted pass · cross')],
  [tr('S · W · A 길게', 'Hold S · W · A'), tr('뗄 때 나갑니다. 톡 치면 알아서 맞는 세기, 길게 누를수록 세게(너무 세면 지나감)', 'Goes on release. A tap picks the right pace; the longer you hold, the harder (too hard and it runs past)')],
  ['D', tr('슛 (누른 만큼 파워) · Z+D 감아차기 · Q+D 칩슛', 'Shot (power builds while held) · Z+D curler · Q+D chip')],
  [tr('페널티', 'Penalty'), tr('방향키 조준 + D · 막을 땐 방향 + D', 'Arrows aim + D · to save: direction + D')],
  ['D → S', tr('페이크 슛', 'Fake shot')],
  ['SHIFT', tr('스텝오버 · 두 번: 바디 페인트', 'Step-over · twice: body feint')],
  [tr('SHIFT + 방향', 'SHIFT + direction'), tr('앞: 치고 달리기(수비가 바로 앞이면 알까기) · 뒤: 드래그백 · 옆: 사이드스텝', 'Forward: burst (nutmeg if a defender is right ahead) · Back: drag-back · Side: side-step')],
  [tr('이어서', 'Then'), tr('사이드스텝→반대쪽: 엘라스티코 · 드래그백→옆: 룰렛 · 드래그백→앞: 레인보우 플릭(수비가 앞이면 솜브레로)', 'Side-step → opposite: elástico · drag-back → side: roulette · drag-back → forward: rainbow flick (sombrero if a defender is ahead)')],
  ['SHIFT + D / S', tr('라보나 슛 / 라보나 패스 (약발 쪽 공도 주발로)', 'Rabona shot / rabona pass (use your strong foot for balls on the weak side)')],
  tr('공이 떠 있을 때 (몸 앞 가까이)', 'Ball in the air (close in front)'),
  ['D', tr('발리·사이드 발리·헤더 — 몸 방향과 공 높이에 따라 즉시', 'Volley · side volley · header — chosen instantly by body direction and ball height')],
  ['SHIFT + D', tr('오버헤드 킥 — 골대에 등을 지고 가까이 떨어지는 공을 타이밍에 맞춰 슛', 'Overhead kick — back to goal, time a ball dropping close')],
  ['S · A · Q+D', tr('발리·헤더 패스 · 로빙 · 칩', 'Volley / header pass · lofted · chip')],
  tr('패스를 받을 때', 'Receiving a pass'),
  [tr('자동', 'Auto'), tr('받는 선수가 알아서 공 쪽으로 움직입니다', 'The receiver moves to the ball on their own')],
  ['← ↑ → ↓', tr('누르고 있으면 그 방향으로 첫 터치', 'Hold a direction to take your first touch that way')],
  ['S · W · A · D', tr('공이 오는 동안 미리 누르면 원터치 패스 · 논스톱 슛 (머리 위 \'준비\' 표시)', 'Press early while the ball travels for a one-touch pass or a first-time shot (a \'ready\' tag shows above the head)')],
  tr('골키퍼가 공을 잡았을 때 (자동으로 조작이 넘어옴)', 'Goalkeeper has the ball (control passes over automatically)'),
  ['← ↑ → ↓', tr('박스 안에서 이동', 'Move inside the box')],
  ['S · W', tr('굴려주기 · 스루 던지기 (방향키로 받을 선수 지정)', 'Roll out · throw through (aim with the arrows)')],
  ['A / D', tr('롱킥', 'Long kick')],
  [tr('4초', '4 sec'), tr('안에 내보내야 합니다 (넘으면 자동으로 패스)', 'to release it (after that it is passed automatically)')],
  [tr('킥인 · 코너', 'Kick-in · corner'), tr('여기도 4초. 넘으면 자동으로 패스', 'four seconds as well, then it is passed for you')],
  tr('수비할 때', 'Defending'),
  ['S', tr('선수 전환 (방향키로 방향 지정)', 'Switch player (aim with the arrows)')],
  ['D / A', tr('스탠딩 태클 / 슬라이딩 태클', 'Standing tackle / slide tackle')],
  ['C', tr('견제 (공을 보며 버티기)', 'Jockey (hold your ground facing the ball)')],
  [tr('Q 누르기', 'Hold Q'), tr('동료 압박 요청', 'Call a teammate to press')],
  [tr('W 누르기', 'Hold W'), tr('골키퍼 전진', 'Keeper rushes out')],
  tr('경기', 'Match'),
  ['ESC', tr('일시정지', 'Pause')],
  ['V · TAB', tr('카메라 전환 · 전술 와이드 뷰', 'Change camera · tactical wide view')],
  ['F4 · F3', tr('픽셀 ↔ Raw 3D · 디버그 정보', 'Pixel ↔ Raw 3D · debug info')],
  ['M', tr('소리 켜기 / 끄기', 'Sound on / off')],
];

const isTouchDevice = (): boolean => document.documentElement.classList.contains('touch-device');

const TOUCH_CONTROLS: typeof CONTROLS = [
  tr('왼손은 이동 · 오른손은 네 버튼', 'Left hand moves · right hand has four buttons'),
  [tr('왼쪽 스틱', 'Left stick'), tr('방향을 정하고 움직입니다. 손을 떼면 멈춥니다.', 'Sets your direction. Let go to stop.')],
  [tr('버튼의 화살표', 'Button arrows'), tr('누른 채 화살표 방향으로 밀면 다른 기술을 씁니다.', 'Hold and slide toward an arrow for another move.')],
  tr('공격', 'Attack'),
  [tr('패스', 'Pass'), tr('짧은 패스 · 공이 오기 전에 누르면 논스톱 패스', 'Short pass · press before the ball arrives for a one-touch pass')],
  [tr('스루', 'Through'), tr('짧게 탭하면 스루 패스 · 위로 밀면 로빙 패스', 'Tap for a through pass · slide up for a lofted pass')],
  [tr('슛', 'Shoot'), tr('누른 만큼 힘을 모읍니다. 위로 밀고 놓으면 감아차기', 'Power builds while held. Slide up and release to curl it')],
  [tr('대시', 'Sprint'), tr('누르면 달리기 · 위로 밀면 스킬 · 왼쪽으로 밀어 유지하면 볼 컨트롤', 'Hold to run · slide up for a skill · slide left and hold for close control')],
  tr('수비', 'Defence'),
  [tr('전환 · 대시', 'Switch · Sprint'), tr('조작 선수 바꾸기 · 빠르게 달리기', 'Change player · run fast')],
  [tr('태클', 'Tackle'), tr('탭하면 태클 · 아래로 밀면 슬라이딩', 'Tap to tackle · slide down for a slide tackle')],
  [tr('견제', 'Jockey'), tr('누르면 상대를 견제합니다. 위로 밀어 유지하면 골키퍼 전진', 'Hold to jockey the opponent. Slide up and hold to send the keeper forward')],
  tr('골키퍼가 공을 잡았을 때', 'Goalkeeper has the ball'),
  [tr('굴리기 · 스루', 'Roll · Through'), tr('가까운 동료에게 굴리거나 달려갈 공간으로 던집니다.', 'Roll it to a close teammate or throw it into space for a run.')],
  [tr('롱킥 · 시야', 'Long kick · View'), tr('멀리 차거나 시야를 누르고 있는 동안 경기장을 넓게 봅니다.', 'Kick it long, or hold View to see more of the pitch.')],
];

export const controlsList = (): HTMLDListElement => {
  const dl = el('dl', 'ms-keys');
  for (const row of isTouchDevice() ? TOUCH_CONTROLS : CONTROLS) {
    if (typeof row === 'string') {
      dl.append(el('div', 'sec', row));
    } else {
      dl.append(el('dt', '', row[0]), el('dd', '', row[1]));
    }
  }
  return dl;
};

// ---------------------------------------------------------------------------
// Base screen with keyboard handling
// ---------------------------------------------------------------------------

export abstract class Screen {
  readonly root: HTMLElement;

  constructor(parent: HTMLElement, className: string, tag: 'div' | 'section' = 'div') {
    this.root = el(tag, `${className} hidden`);
    parent.append(this.root);
  }

  get isOpen(): boolean {
    return !this.root.classList.contains('hidden');
  }

  open(): void {
    this.root.classList.remove('hidden');
  }

  close(): void {
    this.root.classList.add('hidden');
  }

  /** Keyboard while this screen is in front. Returns true when the key was used. */
  key(_code: string): boolean {
    return false;
  }
}

export const header = (title: string, onBack: () => void): HTMLElement => {
  const h = el('header', 's-head');
  const back = el('button', 's-back', '◀ BACK');
  back.type = 'button';
  back.append(el('kbd', '', 'ESC'));
  back.addEventListener('click', onBack);
  h.append(back, el('h1', '', title));
  return h;
};

export const btn = (label: string, onClick: () => void, cls = 'btn'): HTMLButtonElement => {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

// ---------------------------------------------------------------------------
// Title
// ---------------------------------------------------------------------------

export class TitleScreen extends Screen {
  constructor(parent: HTMLElement, private readonly onStart: () => void) {
    super(parent, 'fe');
    this.root.id = 'title';
    const logo = el('div', 't-logo');
    const open = el('div', 't-open');
    open.append(el('span', '', tr('풋살 한판', 'FUTSAL ONE')), el('i', 't-ball'));
    logo.append(el('div', 't-top', 'FIVE SIDE'), open, el('div', 't-sub', '5 VS 5 · NIGHT FUTSAL'));
    const foot = el('div', 't-foot');
    foot.append(el('span', '', '10 PLAYERS · 40 × 20 M · ONE BALL'), el('span', '', 'FIVE SIDE'));
    this.root.append(el('div', 'fe-shade'), logo, el('div', 't-press', isTouchDevice() ? tr('화면을 탭해 시작', 'Tap the screen to start') : 'PRESS ENTER'), foot);
    const lang = el('button', 't-lang', getLanguage() === 'ko' ? 'EN' : '한국어');
    lang.type = 'button';
    lang.setAttribute('aria-label', 'Language / 언어');
    lang.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setLanguage(getLanguage() === 'ko' ? 'en' : 'ko');
    });
    this.root.append(lang);
    this.root.addEventListener('click', () => this.onStart());
  }

  override key(code: string): boolean {
    if (code === 'Enter' || code === 'Space' || code === 'NumpadEnter') {
      this.onStart();
      return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Main menu
// ---------------------------------------------------------------------------

export type MenuItemId = 'play' | 'run' | 'career' | 'training' | 'teams' | 'profile' | 'settings' | 'howto';

export interface MainMenuContext {
  readonly teams: () => Readonly<Record<TeamSide, TeamSetup>>;
  readonly settingsSummary: () => ReadonlyArray<readonly [string, string]>;
  readonly careerSummary: () => ReadonlyArray<readonly [string, string]>;
  readonly trainingSummary: () => ReadonlyArray<readonly [string, string]>;
  readonly run: () => Run | null;
  readonly runRecord: () => RunRecord;
  readonly profileSummary: () => ReadonlyArray<readonly [string, string]>;
  readonly choose: (id: MenuItemId) => void;
  readonly back: () => void;
}

/** The run comes first and large; then what else there is to play, then what belongs to you. */
const MENU_ITEMS: ReadonlyArray<readonly [MenuItemId, string, string]> = [
  ['run', 'ROGUE RUN', ''],
  ['play', 'QUICK MATCH', tr('빠르게 한 판', 'One match, now')],
  ['career', 'CAREER', tr('동네 팀으로 리그 우승', 'A local team, a league')],
  ['training', 'TRAINING', tr('훈련하고 메달 받기', 'Drills and medals')],
  ['teams', 'EDIT TEAMS', tr('친구들로 팀 만들기', 'Your friends as a team')],
  ['profile', 'PROFILE', tr('내 기록', 'Your record')],
  ['settings', 'SETTINGS', tr('화면 · 소리', 'Picture, sound')],
  ['howto', 'CONTROLS', tr('조작법', 'How to play')],
];
/** The rows as they stand on the screen, for the arrow keys. */
const MENU_ROWS: ReadonlyArray<readonly number[]> = [[0], [1, 2], [3, 4], [5, 6, 7]];

export class MainMenu extends Screen {
  private index = 0;
  private readonly buttons: HTMLButtonElement[] = [];
  private hero!: HTMLButtonElement;
  private readonly side = el('aside', 'm-side panel');

  constructor(parent: HTMLElement, private readonly ctx: MainMenuContext) {
    super(parent, 'fe');
    this.root.id = 'menu';
    const wrap = el('div', 'm-wrap');
    const left = el('div');
    const logo = el('div', 'm-logo', 'FIVE SIDE ');
    logo.append(el('em', '', tr('풋살', 'FUTSAL')));
    const list = el('nav', 'm-list');
    MENU_ITEMS.forEach(([id, title, desc], i) => {
      const b = el('button', id === 'run' ? 'm-hero' : i >= 5 ? 'm-third' : '');
      b.type = 'button';
      if (id === 'run') this.hero = b;
      else b.append(el('b', '', title), el('small', '', desc));
      b.addEventListener('mouseenter', () => this.highlight(i));
      b.addEventListener('click', () => {
        this.highlight(i);
        this.ctx.choose(id);
      });
      this.buttons.push(b);
      list.append(b);
    });
    left.append(logo, list);
    wrap.append(left, this.side);
    const keys = el('div', 'fe-keys');
    keys.innerHTML = '';
    for (const [k, label] of [
      ['↑↓←→', tr('선택', 'Select')],
      ['ENTER', tr('확인', 'Confirm')],
      ['ESC', tr('타이틀', 'Title')],
    ] as const) {
      const s = el('span');
      s.append(el('kbd', '', k), label);
      keys.append(s);
    }
    this.root.append(el('div', 'fe-shade'), wrap, keys);
  }

  override open(): void {
    super.open();
    this.hero.replaceChildren(...runHero(this.ctx.run(), this.ctx.runRecord()));
    this.render();
  }

  override key(code: string): boolean {
    const row = MENU_ROWS.findIndex((r) => r.includes(this.index));
    const at = MENU_ROWS[row]!.indexOf(this.index);
    /** The entry of that row that stands closest below or above this one. */
    const across = (to: number): number => {
      const [from, next] = [MENU_ROWS[row]!, MENU_ROWS[(to + MENU_ROWS.length) % MENU_ROWS.length]!];
      return next[Math.min(next.length - 1, Math.floor(((at + 0.5) / from.length) * next.length))]!;
    };
    if (code === 'ArrowUp') this.highlight(across(row - 1));
    else if (code === 'ArrowDown') this.highlight(across(row + 1));
    else if (code === 'ArrowLeft') this.highlight((this.index + MENU_ITEMS.length - 1) % MENU_ITEMS.length);
    else if (code === 'ArrowRight') this.highlight((this.index + 1) % MENU_ITEMS.length);
    else if (code === 'Enter' || code === 'Space') this.ctx.choose(MENU_ITEMS[this.index]![0]);
    else if (code === 'Escape') this.ctx.back();
    else return false;
    return true;
  }

  private highlight(i: number): void {
    if (i === this.index && this.side.childElementCount > 0) return;
    this.index = i;
    this.render();
  }

  private render(): void {
    this.buttons.forEach((b, i) => b.setAttribute('aria-current', String(i === this.index)));
    const id = MENU_ITEMS[this.index]![0];
    const side = this.side;
    side.replaceChildren();
    side.style.animation = 'none';
    void side.offsetWidth;
    side.style.animation = '';
    const teams = this.ctx.teams();
    if (id === 'play') {
      side.append(el('h3', '', 'TONIGHT'));
      const vs = el('div', 'ms-teams');
      for (const s of ['home', 'away'] as const) {
        const t = teams[s];
        const box = el('div', 'ms-team');
        box.append(kit(t), el('span', 'disp', t.abbreviation), el('span', '', t.name));
        vs.append(box);
        if (s === 'home') vs.append(el('span', 'ms-vs', 'VS'));
      }
      const ul = el('ul');
      for (const [b, text] of [
        ['5 VS 5', tr('골키퍼 1 + 필드 4, 경기 전에 포메이션 선택', '1 keeper + 4 outfield, pick a formation before kick-off')],
        ['40 × 20 M', tr('인조잔디 풋살장, 오프사이드 없음', 'Artificial turf court, no offside')],
        [tr('3분 × 2', '3 min × 2'), tr('하프타임에 진영 교체 (준비 화면에서 변경)', 'Sides switch at half-time (change it on the setup screen)')],
      ] as const) {
        const li = el('li');
        li.append(el('b', '', b), text);
        ul.append(li);
      }
      side.append(vs, ul);
    } else if (id === 'teams') {
      side.append(el('h3', '', 'YOUR FRIENDS'));
      for (const s of ['home', 'away'] as const) {
        const t = teams[s];
        const faces = el('div', 'ms-faces');
        for (const p of t.players) faces.append(portraitImg(t, p));
        const ul = el('ul');
        const li = el('li');
        li.append(el('b', '', t.abbreviation), t.players.map((p) => p.nickname || p.name).join(' · '));
        ul.append(li);
        side.append(faces, ul);
      }
    } else if (id === 'run') {
      side.append(...runAside(this.ctx.run(), this.ctx.runRecord()));
    } else if (id === 'settings' || id === 'career' || id === 'profile' || id === 'training') {
      side.append(el('h3', '', id === 'settings' ? 'CURRENT' : id === 'career' ? 'CAREER' : id === 'training' ? 'TRAINING' : 'PROFILE'));
      const ul = el('ul');
      for (const [k, v] of id === 'settings' ? this.ctx.settingsSummary() : id === 'career' ? this.ctx.careerSummary() : id === 'training' ? this.ctx.trainingSummary() : this.ctx.profileSummary()) {
        const li = el('li');
        li.append(el('b', '', k), v);
        ul.append(li);
      }
      side.append(ul);
    } else {
      side.append(el('h3', '', 'HOW TO PLAY'), controlsList());
    }
  }
}

// ---------------------------------------------------------------------------
// Quick match setup
// ---------------------------------------------------------------------------

export type Session = 'day' | 'night';

export interface MatchChoice {
  readonly humanSide: TeamSide;
  readonly halfMinutes: number;
  readonly session: Session;
  readonly weather: Weather;
  readonly difficulty: DifficultyId;
}

/** A club ('RML') or a season team ('RML15'). */
const readyMade = (id: string): TeamSetup => TeamCatalogue.find((t) => t.abbreviation === id) ?? SeasonTeams.find((t) => t.id === id)!.team;

export class SetupScreen extends Screen {
  private lineups!: Record<TeamSide, LineupPicker>;
  /** Which team each side plays as: 'mine' (the saved one), a club or a season team. */
  private pick: Record<TeamSide, string> = { home: 'mine', away: 'mine' };
  private choice: MatchChoice;
  private readonly body = el('div', 's-body');

  constructor(
    parent: HTMLElement,
    private readonly teams: () => Readonly<Record<TeamSide, TeamSetup>>,
    /** The last choice (difficulty is remembered between visits). */
    private readonly initial: () => MatchChoice,
    private readonly onStart: (choice: MatchChoice, teams: Readonly<Record<TeamSide, TeamSetup>>) => void,
    private readonly onBack: () => void,
  ) {
    super(parent, 'fe su-screen');
    this.choice = initial();
    const head = header('QUICK MATCH', onBack);
    head.append(el('span', 'su-hint', isTouchDevice()
      ? tr('같은 팀 두 선수를 눌러 자리 교체', 'Tap two teammates to swap places')
      : tr('같은 팀 선수 두 명을 차례로 눌러 자리를 바꾸세요.', 'Tap two players of the same team in turn to swap their places.')));
    this.root.append(el('div', 'fe-shade'), head, this.body);
  }

  override open(): void {
    const teams = this.teams();
    this.lineups = { home: new LineupPicker(teams.home), away: new LineupPicker(teams.away) };
    this.pick = { home: 'mine', away: 'mine' };
    super.open();
    this.root.scrollTop = 0;
    this.choice = this.initial();
    this.render();
  }

  override key(code: string): boolean {
    if (code === 'ArrowUp' || code === 'ArrowDown') {
      // ↑ harder, ↓ easier.
      const i = DIFFICULTY_ORDER.indexOf(this.choice.difficulty);
      const next = DIFFICULTY_ORDER[Math.max(0, Math.min(DIFFICULTY_ORDER.length - 1, i + (code === 'ArrowUp' ? 1 : -1)))]!;
      this.update({ difficulty: next });
    } else if (code === 'ArrowLeft' || code === 'ArrowRight') this.update({ humanSide: this.choice.humanSide === 'home' ? 'away' : 'home' });
    else if (code === 'Enter') this.kickOff();
    else if (code === 'Escape') this.onBack();
    else return false;
    return true;
  }

  private kickOff(): void {
    let home = this.lineups.home.team;
    let away = this.lineups.away.team;
    // A ready-made side wears other colours when the two look alike; your own kits are left as they are.
    if (this.pick.away !== 'mine') away = changeStrip(away, home);
    else if (this.pick.home !== 'mine') home = changeStrip(home, away);
    this.onStart(this.choice, { home, away });
  }

  private resetLineups(): void {
    this.lineups.home.reset();
    this.lineups.away.reset();
  }

  private update(patch: Partial<MatchChoice>): void {
    this.choice = { ...this.choice, ...patch };
    this.render();
  }

  private render(): void {
    const grid = el('div', 'su-grid');
    const card = (side: TeamSide): HTMLElement => {
      const lineup = this.lineups[side];
      const team = lineup.team;
      const you = side === this.choice.humanSide;
      const c = el('section', `su-card panel${you ? ' you' : ''}`);
      c.setAttribute('aria-label', team.name);
      const header = btn('', () => this.update({ humanSide: side }), 'su-heading');
      header.setAttribute('aria-pressed', String(you));
      header.append(kit(team), el('span', 'tname', team.name), el('span', 'tag', you ? 'YOU' : 'CPU'));
      const chooser = document.createElement('select');
      chooser.className = 'su-team';
      chooser.setAttribute('aria-label', `${side === 'home' ? 'HOME' : 'AWAY'} TEAM`);
      const mine = this.teams()[side];
      chooser.append(new Option(tr(`내 팀 · ${mine.name}`, `My team · ${mine.name}`), 'mine'));
      const group = (label: string, teams: ReadonlyArray<readonly [string, string]>): void => {
        const g = document.createElement('optgroup');
        g.label = label;
        for (const [id, name] of teams) g.append(new Option(name, id));
        chooser.append(g);
      };
      const seasons = (national: boolean): Array<readonly [string, string]> => SeasonTeams.filter((t) => (t.colour === t.nations[0] && t.nations.every((n) => n === t.colour)) === national).map((t) => [t.id, `${t.team.name} ${t.season}`] as const);
      group(tr('클럽', 'Clubs'), TeamCatalogue.map((t) => [t.abbreviation, t.name] as const));
      group(tr('시즌', 'Seasons'), seasons(false));
      group(tr('국가대표', 'National teams'), seasons(true));
      chooser.value = this.pick[side];
      chooser.addEventListener('change', () => {
        this.pick[side] = chooser.value;
        this.lineups[side] = new LineupPicker(chooser.value === 'mine' ? mine : readyMade(chooser.value));
        this.render();
      });
      c.append(header, chooser, lineup.root);
      return c;
    };
    const mid = el('div', 'su-mid');
    mid.append(el('div', 'vs', 'VS'), btn('⇄ SWAP', () => this.update({ humanSide: this.choice.humanSide === 'home' ? 'away' : 'home' })));
    grid.append(card('home'), mid, card('away'));

    const opts = el('div', 'su-opts panel');
    const seg = <T extends string | number>(label: string, values: ReadonlyArray<readonly [T, string]>, current: T, set: (v: T) => void): HTMLElement => {
      const o = el('div', 'opt');
      const s = el('div', 'seg');
      for (const [v, text] of values) {
        const b = el('button', '', text);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(v === current));
        b.addEventListener('click', () => set(v));
        s.append(b);
      }
      o.append(el('span', '', label), s);
      return o;
    };
    const level = seg(
      isTouchDevice() ? 'DIFFICULTY' : 'DIFFICULTY  ↑↓',
      DIFFICULTY_ORDER.map((id) => [id, Difficulty[id].label] as const),
      this.choice.difficulty,
      (v) => this.update({ difficulty: v }),
    );
    level.classList.add('opt-wide');
    level.append(el('small', 'opt-note', `${Difficulty[this.choice.difficulty].name} — ${Difficulty[this.choice.difficulty].summary}`));
    opts.append(
      level,
      seg('HALF LENGTH', [[2, '2 MIN'], [3, '3 MIN'], [5, '5 MIN']] as const, this.choice.halfMinutes, (v) => this.update({ halfMinutes: v })),
      seg('SESSION', [['night', 'NIGHT'], ['day', 'DAY']] as const, this.choice.session, (v) => this.update({ session: v })),
      seg('WEATHER', [['clear', 'CLEAR'], ['rain', 'RAIN']] as const, this.choice.weather, (v) => this.update({ weather: v })),
    );
    const acts = el('div', 'su-acts');
    acts.append(
      btn(tr('배치 초기화', 'Reset lineup'), () => this.resetLineups(), 'btn su-reset'),
      btn('KICK OFF ▶', () => this.kickOff(), 'btn go'),
    );
    this.body.replaceChildren(grid, opts, acts);
    // WebKit can skip buttons during Tab navigation unless tabindex is explicit.
    // Pitch markers already have equivalent rows and stay out of the tab order.
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('button:not([tabindex])')) {
      button.tabIndex = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface SettingsCallbacks {
  readonly touch?: TouchSettings;
  readonly onGraphics: (settings: GraphicsSettings) => void;
  readonly onCamera: (preset: CameraPresetId) => void;
}

/** The screen style a render mode belongs to (Raw 3D and Soft Pixel count as the default look). */
const lookOf = (mode: RenderModeId): ScreenStyleId => (mode === 'classic' ? 'wideClassic' : 'broadcast');

/** Graphics and camera settings. Every control shown here works. */
export class SettingsPanel {
  readonly root = el('div', 'settings');
  private settings: GraphicsSettings;
  private readonly camera: HTMLSelectElement;
  private readonly mode: HTMLSelectElement;
  private readonly look: HTMLSelectElement;
  private readonly replay: HTMLSelectElement;
  private readonly follow: HTMLSelectElement;
  private readonly volume: HTMLInputElement;
  private readonly crowd: HTMLInputElement;

  /**
   * What players need up front (camera, graphics, sound, shake); the pixel-art tuning
   * knobs live in a collapsed "advanced" section.
   */
  constructor(initial: GraphicsSettings, camera: CameraPresetId, private readonly callbacks: SettingsCallbacks, withLanguage = false) {
    this.settings = { ...initial };
    const root = callbacks.touch ? el('div', 'settings') : this.root;
    if (callbacks.touch) {
      this.root.className = 'touch-settings';
      this.root.append(callbacks.touch.createPanel(), root);
    }
    // The overall look: a render mode with the camera that suits it (both stay adjustable).
    this.look = this.select(
      root,
      tr('화면 스타일', 'Screen style'),
      (Object.keys(ScreenStyles) as ScreenStyleId[]).map((id) => [id, ScreenStyles[id].label]),
      lookOf(initial.renderMode),
      (v) => {
        const style = ScreenStyles[v as ScreenStyleId];
        this.change({ renderMode: style.renderMode });
        this.callbacks.onCamera(style.camera);
      },
    );
    this.camera = this.select(
      root,
      tr('카메라', 'Camera'),
      CameraConfig.order.map((id) => [id, CameraConfig.presets[id].label]),
      camera,
      (v) => this.callbacks.onCamera(v as CameraPresetId),
    );
    this.select(
      root,
      tr('그래픽', 'Graphics'),
      (Object.keys(QualityPresets) as QualityPresetId[]).map((id) => [id, QualityPresets[id].label]),
      initial.quality,
      (v) => this.change({ quality: v as QualityPresetId }),
    );
    this.volume = this.range(root, tr('소리', 'Sound'), 0, 1, 0.05, initial.volume, (v) => this.change({ volume: v }));
    this.volume.dataset.sound = 'all';
    this.crowd = this.range(root, tr('관중', 'Crowd'), 0, 1, 0.05, initial.crowdVolume, (v) => this.change({ crowdVolume: v }));
    this.crowd.dataset.sound = 'crowd';
    this.select(root, tr('화면 흔들림', 'Screen shake'), [['on', tr('켬', 'On')], ['off', tr('끔', 'Off')]], initial.screenShake ? 'on' : 'off', (v) => this.change({ screenShake: v === 'on' }));
    this.replay = this.select(root, tr('골 리플레이', 'Goal replay'), [['on', tr('켬', 'On')], ['off', tr('끔', 'Off')]], initial.goalReplay ? 'on' : 'off', (v) => this.change({ goalReplay: v === 'on' }));
    this.follow = this.select(root, tr('수비 선수 전환', 'Auto switch'), [['on', tr('공을 따라', 'Follow the ball')], ['off', tr('뺏겼을 때만', 'When it is lost')]], initial.followBall ? 'on' : 'off', (v) => this.change({ followBall: v === 'on' }));
    // Switching reloads the page, so it is only offered outside a match.
    if (withLanguage) this.select(root, 'LANGUAGE / 언어', [['ko', '한국어'], ['en', 'English']], getLanguage(), (v) => setLanguage(v as LanguageId));

    const advanced = el('details', 'adv');
    advanced.append(el('summary', '', tr('고급 — 픽셀아트 세부 조정', 'Advanced — pixel-art tuning')));
    const grid = el('div', 'settings');
    advanced.append(grid);
    root.append(advanced);
    this.mode = this.select(
      grid,
      tr('렌더링', 'Rendering'),
      (Object.keys(RenderModes) as RenderModeId[]).map((id) => [id, RenderModes[id].label]),
      initial.renderMode,
      (v) => this.change({ renderMode: v as RenderModeId }),
    );
    this.range(grid, tr('픽셀 크기', 'Pixel size'), GraphicsLimits.pixelSizeMin, GraphicsLimits.pixelSizeMax, 0.5, initial.pixelSize, (v) => this.change({ pixelSize: v }));
    this.range(grid, tr('팔레트', 'Palette'), 0, 1, 0.05, initial.paletteStrength, (v) => this.change({ paletteStrength: v }));
    this.range(grid, tr('외곽선', 'Outline'), 0, 1, 0.05, initial.outlineStrength, (v) => this.change({ outlineStrength: v }));
    this.select(grid, tr('디더링', 'Dithering'), [['off', tr('끔', 'Off')], ['on', tr('켬', 'On')]], initial.dithering ? 'on' : 'off', (v) => this.change({ dithering: v === 'on' }));
  }

  sync(settings: GraphicsSettings, camera: CameraPresetId): void {
    this.settings = { ...settings };
    this.mode.value = settings.renderMode;
    this.look.value = lookOf(settings.renderMode);
    this.camera.value = camera;
    this.replay.value = settings.goalReplay ? 'on' : 'off';
    this.follow.value = settings.followBall ? 'on' : 'off';
    this.volume.value = String(settings.volume);
    this.crowd.value = String(settings.crowdVolume);
  }

  private change(patch: Partial<GraphicsSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.callbacks.onGraphics(this.settings);
  }

  private select(parent: HTMLElement, label: string, options: ReadonlyArray<readonly [string, string]>, value: string, onChange: (v: string) => void): HTMLSelectElement {
    const select = el('select');
    for (const [v, text] of options) {
      const o = el('option', '', text);
      o.value = v;
      select.append(o);
    }
    select.value = value;
    select.addEventListener('change', () => onChange(select.value));
    parent.append(el('label', '', label), select);
    return select;
  }

  private range(parent: HTMLElement, label: string, min: number, max: number, step: number, value: number, onChange: (v: number) => void): HTMLInputElement {
    const input = el('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => onChange(Number(input.value)));
    parent.append(el('label', '', label), input);
    return input;
  }
}

export class SettingsScreen extends Screen {
  constructor(parent: HTMLElement, panel: SettingsPanel, private readonly onBack: () => void) {
    super(parent, 'fe settings-screen');
    const box = el('div', 's-body panel');
    box.append(panel.root);
    this.root.append(el('div', 'fe-shade'), header('SETTINGS', onBack), box);
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    this.onBack();
    return true;
  }
}

export class HowToPlayScreen extends Screen {
  constructor(
    parent: HTMLElement,
    private readonly onBack: () => void,
    private readonly onPrologue: () => void,
  ) {
    super(parent, 'fe');
    const box = el('div', 's-body panel');
    box.style.width = 'min(760px, 100%)';
    box.style.padding = '18px 22px';
    box.append(controlsList());
    const replay = el('button', 'ms-replay', isTouchDevice() ? tr('프롤로그 다시 보기', 'Watch the prologue again') : tr('P  프롤로그 다시 보기 (처음 배우는 사람용 안내)', 'P  Watch the prologue again (a guide for beginners)'));
    replay.type = 'button';
    replay.addEventListener('click', () => this.onPrologue());
    this.root.append(el('div', 'fe-shade'), header('HOW TO PLAY', onBack), box, replay);
  }

  override key(code: string): boolean {
    if (code === 'KeyP') this.onPrologue();
    else if (code === 'Escape' || code === 'Enter') this.onBack();
    else return false;
    return true;
  }
}

// ---------------------------------------------------------------------------
// In-match overlays
// ---------------------------------------------------------------------------

export interface PauseCallbacks {
  readonly onResume: () => void;
  readonly onRestart: () => void;
  readonly onQuit: () => void;
}

export class PauseMenu extends Screen {
  constructor(parent: HTMLElement, private readonly callbacks: PauseCallbacks, settings: SettingsPanel) {
    super(parent, 'overlay');
    const box = el('div', 'ov-box panel');
    const acts = el('div', 'ov-acts');
    acts.append(btn('MAIN MENU', callbacks.onQuit), btn('RESTART', callbacks.onRestart), btn('RESUME ▶', callbacks.onResume, 'btn go'));
    const howto = el('details', 'howto');
    howto.append(el('summary', '', 'CONTROLS'), controlsList());
    box.append(el('h2', '', 'PAUSED'), settings.root, acts, howto);
    this.root.append(box);
  }

  override key(code: string): boolean {
    if (code === 'Escape' || code === 'Enter') {
      this.callbacks.onResume();
      return true;
    }
    return false;
  }
}

export interface ResultsData {
  readonly teams: Readonly<Record<TeamSide, TeamSetup>>;
  readonly score: Readonly<Record<TeamSide, number>>;
  readonly goals: readonly GoalRecord[];
  readonly stats: Readonly<Record<TeamSide, Readonly<SideStats>>>;
  readonly possession: Readonly<Record<TeamSide, number>>;
  /** Every player's match rating, best first within a team. */
  readonly ratings: readonly PlayerRatingRow[];
  /** The match went to extra time. */
  readonly afterExtraTime?: boolean;
  /** A career match: what it meant, and where the two buttons lead instead of the menu and a rematch. */
  readonly career?: { readonly note: string; readonly growth: ReadonlyArray<{ readonly name: string; readonly text: string }>; readonly back: ResultsAction; readonly next: ResultsAction };
}

export interface ResultsAction {
  readonly label: string;
  readonly run: () => void;
}

export interface PlayerRatingRow {
  readonly id: number;
  readonly side: TeamSide;
  readonly name: string;
  readonly number: number;
  readonly role: string;
  readonly rating: number;
  readonly mom: boolean;
  /** Short notes: goals, assists, saves, cards. */
  readonly notes: string;
}

export class ResultsScreen extends Screen {
  private readonly body = el('div', 'res');
  private readonly acts = el('div', 'ov-acts');
  private back: ResultsAction;
  private next: ResultsAction;

  constructor(parent: HTMLElement, private readonly callbacks: { readonly onRematch: () => void; readonly onMenu: () => void }) {
    super(parent, 'overlay');
    const box = el('div', 'ov-box panel');
    this.back = { label: 'MAIN MENU', run: callbacks.onMenu };
    this.next = { label: 'REMATCH ▶', run: callbacks.onRematch };
    box.append(el('h2', '', 'FULL TIME'), this.body, this.acts);
    this.root.append(box);
  }

  override key(code: string): boolean {
    if (code === 'Enter' || code === 'Space') this.next.run();
    else if (code === 'Escape') this.back.run();
    else return false;
    return true;
  }

  show(data: ResultsData): void {
    this.back = data.career?.back ?? { label: 'MAIN MENU', run: this.callbacks.onMenu };
    this.next = data.career?.next ?? { label: 'REMATCH ▶', run: this.callbacks.onRematch };
    this.acts.replaceChildren(btn(this.back.label, this.back.run), btn(this.next.label, this.next.run, 'btn go'));
    const score = el('div', 'res-score');
    const home = el('span', '', data.teams.home.name);
    home.style.color = readableHex(data.teams.home.kit.primary);
    const away = el('span', 'r', data.teams.away.name);
    away.style.color = readableHex(data.teams.away.kit.primary);
    score.append(home, el('span', 'big', `${data.score.home} - ${data.score.away}`), away);
    const note = data.afterExtraTime
      ? el('div', 'res-note', data.score.home === data.score.away ? tr('연장전을 거쳐도 무승부', 'Level after extra time') : tr('연장전 승부', 'Decided in extra time'))
      : null;

    const scorers = el('div', 'res-scorers');
    const homeList = el('div');
    const awayList = el('div', 'r');
    for (const g of data.goals) {
      (g.side === 'home' ? homeList : awayList).append(el('div', '', `${g.scorerName}${g.ownGoal ? tr(' (자책)', ' (OG)') : ''} ${g.minute}'`));
    }
    scorers.append(homeList, awayList);

    const table = el('table');
    const s = data.stats;
    const pct = (done: number, total: number): string => (total > 0 ? `${Math.round((done / total) * 100)}%` : '-');
    const rows: Array<[string, string | number, string | number]> = [
      [tr('점유율', 'Possession'), `${data.possession.home}%`, `${data.possession.away}%`],
      [tr('슈팅', 'Shots'), s.home.shots, s.away.shots],
      [tr('유효 슈팅', 'Shots on target'), s.home.shotsOnTarget, s.away.shotsOnTarget],
      [tr('패스', 'Pass'), s.home.passes, s.away.passes],
      [tr('패스 성공률', 'Pass accuracy'), pct(s.home.passesCompleted, s.home.passes), pct(s.away.passesCompleted, s.away.passes)],
      [tr('태클 성공', 'Tackles won'), s.home.tackles, s.away.tackles],
      [tr('세이브', 'Saves'), s.home.saves, s.away.saves],
    ];
    for (const [label, h, a] of rows) {
      const tr = el('tr');
      tr.append(el('td', '', String(h)), el('td', '', label), el('td', '', String(a)));
      table.append(tr);
    }
    const ratings = el('div', 'res-rate');
    for (const side of ['home', 'away'] as const) {
      const col = el('div', side === 'away' ? 'r' : '');
      col.append(el('h3', '', tr(`${data.teams[side].name} 평점`, `${data.teams[side].name} ratings`)));
      for (const r of data.ratings.filter((x) => x.side === side)) {
        const row = el('div', r.mom ? 'row mom' : 'row');
        const tone = r.rating >= 8 ? 'hi' : r.rating < 5.5 ? 'lo' : '';
        row.append(el('span', 'no', String(r.number)), el('span', 'nm', `${r.mom ? '★ ' : ''}${r.name}`), el('span', 'nt', r.notes), el('b', tone, r.rating.toFixed(1)));
        col.append(row);
      }
      ratings.append(col);
    }
    const career = data.career ? [el('div', 'res-career', data.career.note)] : [];
    if (data.career && data.career.growth.length > 0) {
      const growth = el('div', 'res-growth');
      growth.append(el('h3', '', tr('선수 성장', 'Player growth')));
      for (const g of data.career.growth) {
        const row = el('div');
        row.append(el('span', '', g.name), el('b', '', g.text));
        growth.append(row);
      }
      career.push(growth);
    }
    this.body.replaceChildren(score, ...(note ? [note] : []), ...career, scorers, table, ratings);
    this.open();
  }
}

export class DebugOverlay {
  private readonly root = el('div', 'debug panel hidden');

  constructor(parent: HTMLElement) {
    parent.append(this.root);
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  toggle(): void {
    this.root.classList.toggle('hidden');
  }

  write(lines: readonly string[]): void {
    if (this.visible) this.root.textContent = lines.join('\n');
  }
}

/** Position labels used across screens. */
export const roleLabel = (role: keyof typeof ROLE_NAMES): string => ROLE_NAMES[role];

// ---------------------------------------------------------------------------
// Prologue story
// ---------------------------------------------------------------------------

const PROLOGUE_PAGES: ReadonlyArray<readonly [string, string]> = [
  [tr('금요일 밤, 비가 막 그친 동네 풋살장.', 'Friday night, a neighbourhood court just after the rain.'), tr('젖은 인조잔디 위로 투광등이 하나둘 켜진다.', 'Floodlights flicker on over the wet turf, one by one.')],
  [tr('낡은 공 하나, 다섯 명이면 충분하다.', 'One worn ball and five players are all it takes.'), tr('오늘은 친구들과 한 판. 빨간 유니폼을 입었다.', 'Tonight it is a match with friends, in the red kit.')],
  [tr('"몸부터 풀자. 하나씩 차근차근."', '"Warm up first. One step at a time."'), tr('코치가 휘슬을 목에 건다. 킥오프까지, 필요한 건 다 알려 줄게.', 'The coach slips a whistle on. Until kick-off, I will show you everything you need.')],
];

/** The story before the lessons: a few lines over the night pitch, ENTER to turn the page. */
export class PrologueScreen extends Screen {
  private page = 0;
  private readonly line = el('h2', 'pr-line');
  private readonly sub = el('p', 'pr-sub');
  private readonly dots = el('div', 'pr-dots');

  constructor(
    parent: HTMLElement,
    private readonly onDone: () => void,
    private readonly onBack: () => void,
  ) {
    super(parent, 'fe prologue');
    const box = el('div', 'pr-box');
    const keys = el('div', 'fe-keys');
    for (const [k, label] of [
      ['ENTER', tr('다음', 'Next')],
      ['ESC', tr('메뉴로', 'Menu')],
    ] as const) {
      const s = el('span');
      s.append(el('kbd', '', k), label);
      keys.append(s);
    }
    if (isTouchDevice()) {
      const menu = btn(tr('메뉴로', 'Menu'), this.onBack);
      menu.addEventListener('click', (e) => e.stopPropagation());
      keys.replaceChildren(el('span', '', tr('화면을 탭해 다음으로', 'Tap to continue')), menu);
    }
    box.append(el('span', 'pr-tag', 'PROLOGUE'), this.line, this.sub, this.dots);
    this.root.append(el('div', 'fe-shade'), box, keys);
    this.root.addEventListener('click', () => this.advance());
  }

  override open(): void {
    super.open();
    this.page = 0;
    this.render();
  }

  override key(code: string): boolean {
    if (code === 'Enter' || code === 'Space') this.advance();
    else if (code === 'Escape') this.onBack();
    else return false;
    return true;
  }

  private advance(): void {
    if (this.page >= PROLOGUE_PAGES.length - 1) {
      this.onDone();
      return;
    }
    this.page++;
    this.render();
  }

  private render(): void {
    const [line, sub] = PROLOGUE_PAGES[this.page]!;
    this.line.textContent = line;
    this.sub.textContent = sub;
    for (const node of [this.line, this.sub]) {
      node.style.animation = 'none';
      void node.offsetWidth;
      node.style.animation = '';
    }
    this.dots.replaceChildren(...PROLOGUE_PAGES.map((_, i) => el('i', i === this.page ? 'now' : i < this.page ? 'on' : '')));
  }
}
