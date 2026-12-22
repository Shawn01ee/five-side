import { GameplayConfig } from '../config/GameplayConfig';
import type { IEventSubscriber } from '../domain/events/EventBus';
import type { Technique } from '../domain/events/GameEvents';
import type { MatchSnapshot } from '../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import { RoleLabels, type TeamSide } from '../domain/models/Types';
import { el, hex } from './dom';
import { Minimap } from './Minimap';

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

interface BannerRequest {
  text: string;
  sub?: string;
  big?: boolean;
  seconds: number;
  priority: number;
}

const TECHNIQUE_NAMES: Readonly<Record<Technique, string>> = {
  finesse: '감아차기',
  weakFoot: '약발',
  synergy: '콤비 플레이',
  chip: '칩슛',
  driven: '드리븐 패스',
  loftedThrough: '로빙 스루',
  passAndRun: '패스 앤 런',
  stepOver: '스텝오버',
  dragBack: '드래그백',
  sideStep: '사이드스텝',
  burst: '치고 달리기',
  fakeShot: '페이크 슛',
  elastico: '엘라스티코',
  roulette: '룰렛',
  bodyFeint: '바디 페인트',
  rainbow: '레인보우 플릭',
  sombrero: '솜브레로',
  nutmeg: '알까기',
  rabona: '라보나',
  volley: '발리 슛',
  header: '헤더',
  sideVolley: '사이드 발리',
  overhead: '오버헤드 킥',
  oneTouch: '원터치 패스',
  firstTime: '논스톱 슛',
  keeperRush: '골키퍼 전진',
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
  private readonly minimap: Minimap;
  private bannerUntil = 0;
  private bannerPriority = 0;
  private techUntil = 0;
  private readyShown = false;
  private keys!: HTMLElement;
  private holdingSince = -1;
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
        ['S', '패스'],
        ['W', '스루'],
        ['A', '로빙'],
        ['D', '슛'],
        ['E', '대시'],
        ['SHIFT', '스킬'],
        ['ESC', '메뉴'],
      ]),
      keySet('keys-keeper', [
        ['방향키', '이동 (박스 안)'],
        ['S', '굴려주기'],
        ['W', '스루 던지기'],
        ['A/D', '롱킥'],
        ['4초', '안에 내보내기'],
      ]),
    );
    this.keys = keys;
    this.root.append(sb, this.tag, this.banner, mapBox, keys);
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
        const sub = e.ownGoal ? `자책골 · ${name(e.scorerId)}` : `${name(e.scorerId)} · ${team}`;
        this.show({ text: 'GOAL!', sub, big: true, seconds: 0.85, priority: 3 });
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
        const reason = e.reason === 'fromBehind' ? '뒤에서 걸기' : e.reason === 'dangerousSlide' ? '위험한 슬라이딩' : '늦은 태클';
        const text = e.restart === 'penalty' ? '페널티킥' : e.tenMetre ? '10 m 프리킥' : '직접 프리킥';
        const count = e.tenMetre ? ` · 누적 파울 ${e.fouls}` : '';
        const late = e.afterAdvantage ? '어드밴티지 취소 · ' : '';
        this.show({ text, sub: `${late}${reason} · ${name(e.tacklerId)}${count}`, seconds: 2.2, priority: 2 });
      }),
      events.on('AdvantagePlayed', () => this.show({ text: '어드밴티지', sub: '계속 진행', seconds: 1.4, priority: 1 })),
      events.on('CardShown', (e) => {
        const text = e.color === 'red' ? '🟥 레드카드' : '🟨 옐로카드';
        const sub = e.secondYellow ? `${name(e.playerId)} · 경고 누적 퇴장` : name(e.playerId);
        this.show({ text, sub, seconds: 2.4, priority: 3 });
      }),
      events.on('PlayerReturned', (e) => this.show({ text: '인원 복귀', sub: name(e.playerId), seconds: 1.4, priority: 1 })),
      events.on('BallOutOfPlay', (e) => {
        const label = e.restart === 'corner' ? 'CORNER' : e.restart === 'kickIn' ? 'KICK IN' : 'GOAL CLEARANCE';
        this.show({ text: label, sub: this.ctx.teams[e.side].abbreviation, seconds: 1.3, priority: 1 });
      }),
      events.on('HalfTimeReached', () => this.show({ text: 'HALF TIME', big: true, seconds: 3.5, priority: 3 })),
      events.on('SecondHalfStarted', () => this.show({ text: '2ND HALF', seconds: 1.5, priority: 2 })),
      events.on('MatchFinished', () => this.show({ text: 'FULL TIME', big: true, seconds: 3, priority: 4 })),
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
        cell.textContent = `파울 ${s.fouls[side]}${short > 0 ? ` · −${short}` : ''}`;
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
      const label = ready === 'pass' ? '원터치 준비' : '논스톱 준비';
      if (this.tech.textContent !== label) this.tech.textContent = label;
      this.tech.classList.add('show', 'ready');
      this.readyShown = true;
    } else if (this.readyShown && !ready) {
      this.readyShown = false;
      this.tech.classList.remove('ready');
      if (this.time >= this.techUntil) this.tech.classList.remove('show');
    }
    // Our keeper with the ball in his hands: four-second count and his own keys.
    const holding = player !== undefined && player.isGoalkeeper && s.possession.state === 'gkHeld' && s.possession.ownerId === player.id;
    this.keys.classList.toggle('keeper', holding);
    if (holding) {
      if (this.holdingSince < 0) this.holdingSince = this.time;
      const left = Math.max(0, GameplayConfig.goalkeeper.holdLimit - (this.time - this.holdingSince));
      this.tech.textContent = `${Math.ceil(left)}초`;
      this.tech.classList.add('show', 'count');
      this.techUntil = this.time;
    } else if (this.holdingSince >= 0) {
      this.holdingSince = -1;
      this.tech.classList.remove('show', 'count');
    }
    this.minimap.draw(s);
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.root.remove();
  }
}
