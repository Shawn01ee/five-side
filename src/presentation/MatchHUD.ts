import { Styles, type Tally } from '../application/StyleJudge';
import { PERK_NAMES } from '../domain/rules/Perks';
import { GameplayConfig } from '../config/GameplayConfig';
import type { IEventSubscriber } from '../domain/events/EventBus';
import type { GameEventMap, Technique } from '../domain/events/GameEvents';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import { RoleLabels, type TeamSide } from '../domain/models/Types';
import { el, hex } from './dom';
import { Minimap } from './Minimap';
import { PenaltyHUD, type Locate } from './PenaltyHUD';
import type { PenaltyView } from '../simulation/Penalty';
import { tr } from '../i18n/Language';

export interface HudTeam {
  readonly name: string;
  readonly abbreviation: string;
  readonly color: number;
}

export interface HudContext {
  readonly pitch: PitchGeometry;
  readonly teams: Readonly<Record<TeamSide, HudTeam>>;
  /** Display names by player id. */
  readonly playerNames: readonly string[];
  readonly playerSides: readonly TeamSide[];
  /** Header text for the scoreboard: half label and match clock. */
  readonly clock: () => { readonly half: string; readonly time: string };
  /** Screen position (CSS px) above the head of player `id`, or null if off screen. */
  readonly locateHead: (id: number) => { x: number; y: number } | null;
}

const GOAL_SPLASH_SECONDS = 3.2;

/** [Korean, English] commentary, in turn. */
const GOAL_LINES: ReadonlyArray<readonly [string, string]> = [
  ['골!!! 들어갔습니다!', "He's only gone and done it!"],
  ['이걸 넣네요, 이걸!', 'Absolutely unbelievable scenes!'],
  ['골키퍼, 손도 못 댔어요!', 'The keeper had no chance!'],
  ['골망이 출렁입니다!', 'Back of the net!'],
  ['이 한 골로 풋살장이 뒤집어집니다!', 'The floodlights are shaking tonight!'],
  ['이런 마무리는 어디서 배웠을까요!', "That's a finish and a half!"],
];
const REBOUND_LINES: ReadonlyArray<readonly [string, string]> = [
  ['아다리 골! 운도 실력입니다!', 'Fortune favours the brave!'],
  ['튕겨 나온 걸 그대로 밀어 넣습니다!', 'Rebound! Tapped in from the scramble!'],
  ['골키퍼 맞고 나온 공, 놓치지 않았습니다!', 'The keeper spilled it and he pounced!'],
];
const OWN_GOAL_LINES: ReadonlyArray<readonly [string, string]> = [
  ['아이고... 이건 자책골입니다...', 'Oh no... that is an own goal...'],
  ['본인도 믿기지 않는 표정입니다.', "He can't believe it himself."],
];

interface BannerRequest {
  text: string;
  sub?: string;
  big?: boolean;
  seconds: number;
  priority: number;
}

const TECHNIQUE_NAMES: Readonly<Record<Technique, string>> = {
  finesse: tr('감아차기', 'Curler'),
  weakFoot: tr('약발', 'Weak foot'),
  synergy: tr('콤비 플레이', 'Combo play'),
  chip: tr('칩슛', 'Chip'),
  driven: tr('드리븐 패스', 'Driven pass'),
  loftedThrough: tr('로빙 스루', 'Lofted through'),
  passAndRun: tr('패스 앤 런', 'Pass and run'),
  stepOver: tr('스텝오버', 'Step-over'),
  dragBack: tr('드래그백', 'Drag-back'),
  sideStep: tr('사이드스텝', 'Side-step'),
  burst: tr('치고 달리기', 'Burst'),
  fakeShot: tr('페이크 슛', 'Fake shot'),
  elastico: tr('엘라스티코', 'Elástico'),
  roulette: tr('룰렛', 'Roulette'),
  bodyFeint: tr('바디 페인트', 'Body feint'),
  rainbow: tr('레인보우 플릭', 'Rainbow flick'),
  sombrero: tr('솜브레로', 'Sombrero'),
  nutmeg: tr('알까기', 'Nutmeg'),
  rabona: tr('라보나', 'Rabona'),
  volley: tr('발리 슛', 'Volley'),
  header: tr('헤더', 'Header'),
  sideVolley: tr('사이드 발리', 'Side volley'),
  overhead: tr('오버헤드 킥', 'Overhead kick'),
  oneTouch: tr('원터치 패스', 'One-touch pass'),
  firstTime: tr('논스톱 슛', 'First-time shot'),
  keeperRush: tr('골키퍼 전진', 'Keeper rush'),
};

/**
 * Broadcast HUD at native resolution: scoreboard, the controlled player's tag (name,
 * stamina or shot power, arrow, technique call-outs), event banners, minimap and a key
 * strip. Read-only: it never changes the simulation.
 */
export class MatchHUD {
  readonly root = el('div', 'hud');
  private readonly clockHalf = el('span');
  private readonly clockTime = el('span', 'clk');
  private readonly scores: Record<TeamSide, HTMLSpanElement> = { home: el('span'), away: el('span') };
  /** Per team: accumulated fouls this half, and a man-short marker. */
  private readonly foulCells: Record<TeamSide, HTMLTableCellElement> = { home: el('td', 'fl'), away: el('td', 'fl') };
  private lastFouls = '';
  private readonly youTags: Record<TeamSide, HTMLElement> = { home: el('span', 'you', 'YOU'), away: el('span', 'you', 'YOU') };
  private readonly tag = el('div', 'ptag');
  private readonly tech = el('div', 'tech');
  private readonly tagName = el('span', 'name');
  private readonly tagRole = el('span', 'pos');
  private readonly bar = el('div', 'bar');
  private readonly barFill = el('i');
  private readonly banner = el('div', 'banner panel');
  /** The goal splash: a loud, slightly over the top TV moment (text only, no replay). */
  private readonly splash = el('div', 'goal-splash');
  private splashUntil = 0;
  private goalsShown = 0;
  private readonly minimap: Minimap;
  private readonly penalty: PenaltyHUD;
  private bannerUntil = 0;
  private bannerPriority = 0;
  private techUntil = 0;
  /** Boards and boss specialities as they come into play, the newest last. */
  private readonly perks = el('div', 'perks');
  /** Rogue run: what a goal would pay right now. */
  private readonly combo = el('div', 'combo hidden');
  private comboText = '';
  private readonly perkNotes: Array<{ readonly note: HTMLElement; readonly until: number }> = [];
  private readyShown = false;
  private keys!: HTMLElement;
  private holdingSince = -1;
  private counting = false;
  private time = 0;
  private lastScore = '';
  private humanSide: TeamSide | null = null;
  private readonly unsubscribe: Array<() => void> = [];

  constructor(
    parent: HTMLElement,
    private readonly ctx: HudContext,
  ) {
    const sb = el('div', 'sb panel');
    const head = el('div', 'sb-h');
    head.append(this.clockHalf, this.clockTime);
    const table = el('table');
    for (const side of ['home', 'away'] as const) {
      const t = ctx.teams[side];
      const tr = el('tr');
      const chip = el('td', 'chip');
      const i = el('i');
      i.style.background = hex(t.color);
      chip.append(i);
      const nm = el('td', 'nm', t.abbreviation);
      nm.append(el('small', '', t.name), this.youTags[side]);
      const pt = el('td', 'pt');
      this.scores[side].textContent = '0';
      pt.append(this.scores[side]);
      tr.append(chip, nm, this.foulCells[side], pt);
      table.append(tr);
    }
    sb.append(head, table);

    this.bar.append(this.barFill);
    const identity = el('div', 'identity');
    identity.append(this.tagName, this.tagRole);
    this.tag.append(this.tech, identity, this.bar, el('div', 'arrow'));

    this.minimap = new Minimap(ctx.pitch, { home: ctx.teams.home.color, away: ctx.teams.away.color });
    const mapBox = el('div', 'minimap panel');
    mapBox.append(this.minimap.canvas);

    const keys = el('div', 'keybar');
    const keySet = (cls: string, entries: ReadonlyArray<readonly [string, string]>): HTMLElement => {
      const set = el('div', cls);
      for (const [k, label] of entries) {
        const s = el('span');
        s.append(el('kbd', '', k), label);
        set.append(s);
      }
      return set;
    };
    keys.append(
      keySet('keys-play', [
        ['S', tr('패스', 'Pass')],
        ['W', tr('스루', 'Through')],
        ['A', tr('로빙', 'Lofted')],
        ['D', tr('슛', 'Shoot')],
        ['E', tr('대시', 'Sprint')],
        ['SHIFT', tr('스킬', 'Skill')],
        ['ESC', tr('메뉴', 'Menu')],
      ]),
      keySet('keys-keeper', [
        [tr('방향키', 'Arrows'), tr('이동 (박스 안)', 'Move (in the box)')],
        ['S', tr('굴려주기', 'Roll out')],
        ['W', tr('스루 던지기', 'Throw through')],
        ['A/D', tr('롱킥', 'Long kick')],
        [tr('4초', '4 sec'), tr('안에 내보내기', 'to release')],
      ]),
    );
    this.keys = keys;
    sb.append(this.combo, this.perks);
    this.root.append(sb, this.tag, this.banner, this.splash, mapBox, keys);
    this.penalty = new PenaltyHUD(this.root);
    parent.append(this.root);
  }

  set visible(value: boolean) {
    this.root.classList.toggle('hidden', !value);
  }

  /**
   * A menu (pause, results) is open over the match: keep the scoreboard and minimap,
   * but hide what floats over the pitch (player tag, banners) and the key hints.
   */
  set covered(value: boolean) {
    this.root.classList.toggle('covered', value);
  }

  bind(events: IEventSubscriber): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
    const name = (id: number | null): string => (id !== null ? (this.ctx.playerNames[id] ?? '') : '');
    this.unsubscribe.push(
      events.on('GoalScored', (e) => {
        const team = this.ctx.teams[e.scoringSide].name;
        this.showGoal(e, name(e.scorerId), team);
        this.scores[e.scoringSide].classList.remove('hot');
        void this.scores[e.scoringSide].offsetWidth;
        this.scores[e.scoringSide].classList.add('hot');
      }),
      events.on('ShotSaved', (e) => {
        const text = e.diving && e.speed > 15 ? 'WHAT A SAVE!' : 'SAVED!';
        this.show({ text, sub: name(e.goalkeeperId), seconds: 1.6, priority: 2 });
      }),
      events.on('BallHitPost', (e) => this.show({ text: e.crossbar ? 'OFF THE BAR!' : 'OFF THE POST!', seconds: 1.6, priority: 2 })),
      events.on('TackleWon', (e) => this.show({ text: 'TACKLE!', sub: name(e.tacklerId), seconds: 1.1, priority: 1 })),
      events.on('FoulCalled', (e) => {
        const reason = e.reason === 'fromBehind' ? tr('뒤에서 걸기', 'Tackle from behind') : e.reason === 'dangerousSlide' ? tr('위험한 슬라이딩', 'Dangerous slide') : tr('늦은 태클', 'Late tackle');
        const text = e.restart === 'penalty' ? tr('페널티킥', 'Penalty kick') : e.tenMetre ? tr('10 m 프리킥', '10 m free kick') : tr('직접 프리킥', 'Direct free kick');
        const count = e.tenMetre ? tr(` · 누적 파울 ${e.fouls}`, ` · ${e.fouls} team fouls`) : '';
        const late = e.afterAdvantage ? tr('어드밴티지 취소 · ', 'Advantage called back · ') : '';
        this.show({ text, sub: `${late}${reason} · ${name(e.tacklerId)}${count}`, seconds: 2.2, priority: 2 });
      }),
      events.on('AdvantagePlayed', () => this.show({ text: tr('어드밴티지', 'Advantage'), sub: tr('계속 진행', 'Play on'), seconds: 1.4, priority: 1 })),
      events.on('CardShown', (e) => {
        const text = e.color === 'red' ? tr('🟥 레드카드', '🟥 Red card') : tr('🟨 옐로카드', '🟨 Yellow card');
        const sub = e.secondYellow ? tr(`${name(e.playerId)} · 경고 누적 퇴장`, `${name(e.playerId)} · second yellow, sent off`) : name(e.playerId);
        this.show({ text, sub, seconds: 2.4, priority: 3 });
      }),
      events.on('PlayerReturned', (e) => this.show({ text: tr('인원 복귀', 'Back to full strength'), sub: name(e.playerId), seconds: 1.4, priority: 1 })),
      events.on('BallOutOfPlay', (e) => {
        const label = e.restart === 'corner' ? 'CORNER' : e.restart === 'kickIn' ? 'KICK IN' : 'GOAL CLEARANCE';
        this.show({ text: label, sub: this.ctx.teams[e.side].abbreviation, seconds: 1.3, priority: 1 });
      }),
      events.on('LastAttack', () => this.show({ text: tr('마지막 공격', 'LAST ATTACK'), seconds: 1.6, priority: 2 })),
      events.on('HalfTimeReached', () => this.show({ text: 'HALF TIME', big: true, seconds: 3.5, priority: 3 })),
      events.on('SecondHalfStarted', () => this.show({ text: '2ND HALF', seconds: 1.5, priority: 2 })),
      events.on('ExtraTimeReached', () => this.show({ text: 'EXTRA TIME', sub: tr('동점 · 연장전', 'Level · extra time'), big: true, seconds: 3.5, priority: 3 })),
      events.on('ExtraTimeStarted', (e) => this.show({ text: e.half === 3 ? 'EXTRA TIME · 1ST' : 'EXTRA TIME · 2ND', seconds: 1.8, priority: 2 })),
      events.on('MatchFinished', () => this.show({ text: 'FULL TIME', big: true, seconds: 3, priority: 4 })),
      events.on('PerkTriggered', (e) => this.showPerk(e)),
      events.on('TechniqueUsed', (e) => {
        if (this.humanSide !== null && this.ctx.playerSides[e.playerId] === this.humanSide) {
          this.tech.textContent = TECHNIQUE_NAMES[e.technique];
          this.tech.classList.remove('ready');
          this.tech.classList.add('show');
          this.techUntil = this.time + 1.0;
        }
      }),
    );
  }

  /** The user takes or faces a penalty: only the aim, the power and the keys for it. */
  setPenalty(view: PenaltyView | null, locate: Locate): void {
    this.root.classList.toggle('duel', view !== null);
    this.penalty.show(view, this.ctx.pitch.halfLength, locate);
  }

  /** What a goal would pay now (null: nothing worth showing). */
  setProspect(t: Tally | null): void {
    const text = t ? `${t.base + t.fromPasses}${t.styles.map((s) => ` ×${s.times} ${Styles[s.id].name}`).join('')}` : '';
    if (text === this.comboText) return;
    this.comboText = text;
    this.combo.classList.toggle('hidden', !t);
    if (!t) return;
    this.combo.replaceChildren(el('small', '', tr('지금 넣으면', 'A goal now')), el('b', '', String(t.total)), el('span', '', text));
  }

  /** The goal has been priced: under the splash, one part after the other. */
  showTally(t: Tally): void {
    const box = el('div', 'gs-tally');
    const part = (cls: string, big: string, small: string): void => {
      const p = el('span', cls);
      p.style.setProperty('--i', String(box.childElementCount));
      p.append(el('b', '', big), el('small', '', small));
      box.append(p);
    };
    part('', String(t.base), tr('골', 'Goal'));
    if (t.fromPasses > 0) part('', `+${t.fromPasses}`, tr(`패스 ${t.passes}`, `${t.passes} passes`));
    for (const s of t.styles) part('times', `×${s.times}`, Styles[s.id].name);
    if (t.all !== 1) part('times', `×${Math.round(t.all * 100) / 100}`, tr('광고·작전', 'Board, plan'));
    if (t.extra > 0) part('', `+${t.extra}`, tr('스폰서', 'Sponsor'));
    part('sum', `${t.total}`, tr('코인', 'coins'));
    this.splash.append(box);
  }

  /** A board or a boss's speciality at work: a short note under the scoreboard, in its side's place. */
  private showPerk(e: GameEventMap['PerkTriggered']): void {
    const mine = e.side === this.humanSide;
    const who = e.playerId !== null ? this.ctx.playerNames[e.playerId] : null;
    const note = el('div', `perk ${mine ? 'mine' : 'theirs'}`);
    note.append(el('b', '', PERK_NAMES[e.perk]), el('span', '', who ?? this.ctx.teams[e.side].abbreviation));
    this.perks.append(note);
    while (this.perks.childElementCount > 3) this.perks.firstElementChild!.remove();
    this.perkNotes.push({ note, until: this.time + 2.6 });
  }

  /** A goal as a broadcaster of a certain kind would call it. */
  private showGoal(e: GameEventMap['GoalScored'], who: string, team: string): void {
    const pool = e.ownGoal ? OWN_GOAL_LINES : e.rebound ? REBOUND_LINES : GOAL_LINES;
    const line = pool[this.goalsShown++ % pool.length]!;
    const word = e.ownGoal ? 'OWN GOAL!' : e.rebound ? 'TAP-IN!' : 'GOOOAL!';
    const colour = `#${this.ctx.teams[e.scoringSide].color.toString(16).padStart(6, '0')}`;
    this.splash.style.setProperty('--gs', colour);
    this.splash.replaceChildren(
      el('i', 'gs-flash'),
      el('div', 'gs-band'),
      el('div', 'gs-word', word),
      el('div', 'gs-who', e.ownGoal ? tr(`${who} · 자책골`, `${who} · own goal`) : `${who} · ${team}`),
      el('div', 'gs-line', tr(line[0], line[1])),
      el('div', 'gs-score', `${this.ctx.teams.home.abbreviation} ${e.score.home} – ${e.score.away} ${this.ctx.teams.away.abbreviation}`),
    );
    this.splash.classList.remove('show');
    void this.splash.offsetWidth;
    this.splash.classList.add('show');
    this.splashUntil = this.time + GOAL_SPLASH_SECONDS;
  }

  show(request: BannerRequest): void {
    if (this.time < this.bannerUntil && request.priority < this.bannerPriority) return;
    this.banner.replaceChildren(request.text);
    if (request.sub) this.banner.append(el('span', 'sub', request.sub));
    this.banner.classList.toggle('big', request.big === true);
    this.banner.classList.add('show');
    this.bannerUntil = this.time + request.seconds;
    this.bannerPriority = request.priority;
  }

  update(s: MatchSnapshot, dt: number): void {
    this.time += dt;
    this.humanSide = s.humanSide;
    if (this.time >= this.bannerUntil) this.banner.classList.remove('show');
    if (this.time >= this.splashUntil) this.splash.classList.remove('show');
    while (this.perkNotes[0] && this.time >= this.perkNotes[0].until) this.perkNotes.shift()!.note.remove();
    if (this.time >= this.techUntil) this.tech.classList.remove('show');

    const scoreKey = `${s.score.home}-${s.score.away}-${s.humanSide}`;
    if (scoreKey !== this.lastScore) {
      this.lastScore = scoreKey;
      this.scores.home.textContent = String(s.score.home);
      this.scores.away.textContent = String(s.score.away);
      this.youTags.home.classList.toggle('hidden', s.humanSide !== 'home');
      this.youTags.away.classList.toggle('hidden', s.humanSide !== 'away');
    }
    const foulKey = `${s.fouls.home}-${s.fouls.away}-${s.players.filter((p) => p.sentOff).map((p) => p.side[0]).join('')}`;
    if (foulKey !== this.lastFouls) {
      this.lastFouls = foulKey;
      for (const side of ['home', 'away'] as const) {
        const short = s.players.filter((p) => p.side === side && p.sentOff).length;
        const cell = this.foulCells[side];
        cell.textContent = `${tr('파울', 'Fouls')} ${s.fouls[side]}${short > 0 ? ` · −${short}` : ''}`;
        // The next foul is already a 10 m kick.
        cell.classList.toggle('hot', s.fouls[side] >= GameplayConfig.discipline.foulsAllowed);
      }
    }
    const clock = this.ctx.clock();
    if (this.clockHalf.textContent !== clock.half) this.clockHalf.textContent = clock.half;
    this.clockTime.textContent = clock.time;

    const id = s.controlledPlayerId;
    const at = id !== null ? this.ctx.locateHead(id) : null;
    const player = id !== null ? s.players[id] : undefined;
    if (!player || !at) {
      this.tag.style.visibility = 'hidden';
    } else {
      this.tag.style.visibility = 'visible';
      this.tag.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px) translate(-50%, -100%)`;
      const name = this.ctx.playerNames[player.id] ?? '';
      const role = RoleLabels[player.role];
      if (this.tagName.textContent !== name) this.tagName.textContent = name;
      if (this.tagRole.textContent !== role) this.tagRole.textContent = role;
      const charging = s.shotCharge > 0;
      this.bar.classList.toggle('power', charging);
      this.barFill.style.width = `${Math.round((charging ? s.shotCharge : player.stamina) * 100)}%`;
    }
    // A pass or shot pressed for a ball still on its way: show that it is primed.
    const ready = s.oneTouch;
    if (ready && this.time >= this.techUntil) {
      const label = ready === 'pass' ? tr('원터치 준비', 'One-touch ready') : tr('논스톱 준비', 'First-time ready');
      if (this.tech.textContent !== label) this.tech.textContent = label;
      this.tech.classList.add('show', 'ready');
      this.readyShown = true;
    } else if (this.readyShown && !ready) {
      this.readyShown = false;
      this.tech.classList.remove('ready');
      if (this.time >= this.techUntil) this.tech.classList.remove('show');
    }
    // Our keeper with the ball in his hands: four-second count and his own keys. The same count at a kick-in.
    const holding = player !== undefined && player.isGoalkeeper && s.possession.state === 'gkHeld' && s.possession.ownerId === player.id;
    this.keys.classList.toggle('keeper', holding);
    if (!holding) this.holdingSince = -1;
    else if (this.holdingSince < 0) this.holdingSince = this.time;
    const left = holding ? Math.max(0, GameplayConfig.goalkeeper.holdLimit - (this.time - this.holdingSince)) : player && s.restart.takerId === player.id ? s.restart.left : null;
    if (left !== null) {
      this.tech.textContent = `${Math.ceil(left)}${tr('초', ' s')}`;
      this.tech.classList.add('show', 'count');
      this.tech.classList.toggle('hurry', left <= 2);
      this.techUntil = this.time;
    } else if (this.counting) this.tech.classList.remove('show', 'count', 'hurry');
    this.counting = left !== null;
    this.minimap.draw(s);
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.root.remove();
  }
}
