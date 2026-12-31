import { Difficulty } from '../config/DifficultyConfig';
import { StreetPool, PlayerPool, cardOf } from '../application/PlayerPool';
import {
  BENCH, BossTraits, buy, CAPTAIN, cardByOrigin, chooseCaptain, colourExtra, COIN_RELICS, coloursWith, Condition, conditionOf, goOn, HEARTS, keepFive, leaveShop, levelOf, mustRest, newRun, opponentAt, opponentTeam, placesFor, PLAY_RELICS, Plans, priceOf, Relics, respin,
  restock, restockPrice, runTeam, settle, squadOf, stageAt, STAGES, swap, tiredBy, UPGRADE, upgradePrice, winPay, withArmband, type PlanId, type RelicId, type Run, type RunRecord,
} from '../application/Run';
import { teamColours } from '../application/TeamColour';
import { tierOf } from '../application/Tiers';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { RoleLabels } from '../domain/models/Types';
import { overall, teamOverall } from '../domain/rules/Overall';
import { tr } from '../i18n/Language';
import { colourChips } from './ColourChips';
import { button, el } from './dom';
import { FORMATION, FormationPicker } from './FormationPicker';
import { cardFace } from './PlayerCard';
import { portraitImg } from './Portrait';
import { btn, header, kit, Screen } from './Screens';
import { TacticsBoard, type BoardMemory } from './TacticsBoard';

export type RunSound = 'tick' | 'card' | 'coin' | 'lucky';

export interface RunContext {
  readonly load: () => Run | null;
  readonly save: (run: Run | null) => void;
  readonly record: () => RunRecord;
  readonly play: (index: number, plan: PlanId) => void;
  readonly sound: (kind: RunSound, intensity: number) => void;
  readonly onBack: () => void;
}

const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const coins = (n: number): string => n.toLocaleString('en-US');

/**
 * The roguelike run. Every step asks for a decision: which reels to hold, who leads, whom to meet
 * and with what plan, who rests, and what to spend the coins on.
 */
export class RunScreen extends Screen {
  private readonly body = el('div', 's-body');
  /** Reels held for the next spin. */
  private held = new Set<number>();
  private spinning = false;
  /** The numbers of the five before this spin, to show what it brought. */
  private before: readonly number[] | null = null;
  private foe: number | null = null;
  private plan: PlanId | null = null;
  /** The first of two players about to change places. */
  private moving: number | null = null;
  /** Something bought that needs a player first. */
  private pending: number | null = null;
  private quitArmed = false;
  private shownCoins = 0;
  /** The tactics board as it was last drawn. */
  private board: BoardMemory | null = null;

  constructor(parent: HTMLElement, private readonly ctx: RunContext) {
    super(parent, 'fe rn-screen');
    this.root.append(el('div', 'fe-shade'), header('ROGUE RUN', () => this.ctx.onBack()), this.body);
    // Cards lean toward the pointer.
    this.root.addEventListener('pointermove', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.rn-card');
      if (!card || e.pointerType !== 'mouse') return;
      const r = card.getBoundingClientRect();
      card.style.setProperty('--ry', `${(((e.clientX - r.left) / r.width - 0.5) * 14).toFixed(1)}deg`);
      card.style.setProperty('--rx', `${((0.5 - (e.clientY - r.top) / r.height) * 12).toFixed(1)}deg`);
    });
    this.root.addEventListener('pointerout', (e) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>('.rn-card');
      if (card && !card.contains(e.relatedTarget as Node | null)) card.style.removeProperty('--rx'), card.style.removeProperty('--ry');
    });
  }

  override open(): void {
    super.open();
    // A match left before the end counts as lost.
    const run = this.ctx.load();
    if (run && run.playing !== null) this.ctx.save(settle(run));
    this.forget();
    this.shownCoins = 0;
    this.show(true);
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    if (this.pending !== null || this.moving !== null) {
      this.pending = this.moving = null;
      this.show(false);
    } else this.ctx.onBack();
    return true;
  }

  private forget(): void {
    this.held.clear();
    this.before = null;
    this.spinning = false;
    this.foe = this.plan = this.moving = this.pending = null;
    this.quitArmed = false;
    this.board = null;
  }

  /** On to the next step: from the top, with the cards dealt afresh. */
  private go(run: Run): void {
    this.forget();
    this.ctx.save(run);
    this.show(true);
  }

  /** The same step, changed. */
  private stay(run: Run): void {
    this.ctx.save(run);
    this.show(false);
  }

  private show(fresh: boolean): void {
    const top = this.root.scrollTop;
    const run = this.ctx.load();
    const parts =
      !run ? this.start()
      : run.phase === 'draw' ? this.machine(run, fresh)
      : run.phase === 'captain' ? this.captain(run)
      : run.phase === 'shop' ? this.shop(run)
      : run.phase === 'route' ? this.route(run)
      : this.finish(run);
    // The same screen drawn again keeps the keyboard where it was.
    const focused = fresh ? -1 : [...this.body.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
    this.body.replaceChildren(...parts);
    if (focused >= 0) this.body.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
    this.root.classList.toggle('dealt', !fresh);
    this.root.scrollTop = fresh ? 0 : top;
    [...this.root.querySelectorAll<HTMLElement>('.rn-card')].forEach((c, i) => {
      c.style.setProperty('--i', String(i));
      if (fresh && !calm()) window.setTimeout(() => c.isConnected && this.ctx.sound('card', 0.4), 70 * i);
    });
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('button:not([tabindex])')) b.tabIndex = 0;
  }

  // ---------------------------------------------------------------------------
  // Start: the machine
  // ---------------------------------------------------------------------------

  private start(): HTMLElement[] {
    const panel = el('section', 'rn-start panel');
    const rules = el('ul');
    for (const [mark, head, text] of [
      ['▦', tr('뽑기', 'DRAW'), tr('레버로 다섯 명', 'Five from the lever')],
      ['◎', tr('골 = 코인', 'GOALS = COINS'), tr('멋지게 넣을수록 비싸다', 'The better the goal, the more it pays')],
      ['▲', tr('영입 · 강화', 'BUILD'), tr('코인으로 팀을 키운다', 'Coins make the team')],
      ['♥', tr('하트 셋', 'THREE HEARTS'), tr('지면 하나씩 사라진다', 'Every defeat costs one')],
    ] as const) {
      const li = el('li');
      li.append(el('i', '', mark), el('b', '', head), el('span', '', text));
      rules.append(li);
    }
    const r = this.ctx.record();
    panel.append(rules, el('p', 'rn-record', r.runs > 0 ? tr(`도전 ${r.runs} · 최고 ${r.best}승 · 완주 ${r.cleared}`, `Runs ${r.runs} · best ${r.best} wins · cleared ${r.cleared}`) : tr('첫 도전!', 'Your first run!')));
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('레버 당기기 ▶', 'PULL THE LEVER ▶'), () => this.pull(), 'btn go'));
    return [panel, acts];
  }

  private pull(): void {
    this.forget();
    this.ctx.save(newRun(Math.floor(Math.random() * 0x7fffffff)));
    this.spin(new Set());
  }

  /**
   * Every reel not in `still` turns, and they stop one after another. The one moment that counts is
   * a real card: its reel turns on alone while the others go dark, and then it lands.
   */
  private spin(still: ReadonlySet<number>): void {
    this.spinning = !calm();
    this.show(true);
    if (!this.spinning) return;
    const machine = this.root.querySelector<HTMLElement>('.rn-machine')!;
    const reels = [...machine.querySelectorAll<HTMLElement>('.rn-reel')];
    const turning = reels.filter((_, i) => !still.has(i));
    machine.classList.add('running');
    let stop = 0.45;
    turning.forEach((reel, n) => {
      const strip = reel.querySelector<HTMLElement>('.rn-strip')!;
      const lucky = reel.classList.contains('hit');
      const alone = stop * 1000;
      stop += lucky ? 1.15 : 0.24;
      const seconds = stop;
      reel.classList.add('turning');
      strip.style.transition = 'none';
      strip.style.transform = `translateY(-${((strip.childElementCount - 1) / strip.childElementCount) * 100}%)`;
      void strip.offsetHeight;
      strip.style.transition = `transform ${seconds}s cubic-bezier(0.16, 0.84, 0.3, 1.04)`;
      strip.style.transform = 'translateY(0)';
      const ticks = 7 + n * 2;
      for (let k = 0; k < ticks; k++) window.setTimeout(() => reel.isConnected && this.ctx.sound('tick', 0.5), (seconds * 1000 * k * k) / ticks ** 2);
      if (lucky) window.setTimeout(() => {
        machine.classList.add('hush');
        reel.classList.add('alone');
      }, alone);
      window.setTimeout(() => {
        if (!reel.isConnected) return;
        machine.classList.remove('hush');
        reel.classList.remove('turning', 'alone');
        reel.classList.add('landed');
        this.ctx.sound(lucky ? 'lucky' : 'card', 0.8);
        if (n < turning.length - 1) return;
        this.spinning = false;
        machine.classList.remove('running');
        this.root.querySelector('.rn-sum')?.classList.add('landed');
        for (const b of this.root.querySelectorAll<HTMLButtonElement>('.rn-machine button, .rn-draw button')) b.disabled = b.dataset.off === 'yes';
      }, seconds * 1000);
    });
  }

  private machine(run: Run, fresh: boolean): HTMLElement[] {
    const machine = el('section', 'rn-machine panel');
    run.team.players.forEach((p, i) => {
      const card = cardOf(p);
      const street = card?.from === 'DNG';
      const reel = el('div', `rn-reel${street ? '' : ` hit ${tierOf(p.origin ?? '')}`}${this.held.has(i) ? ' held' : ''}`);
      const window_ = el('div', 'rn-window');
      const strip = el('div', 'rn-strip');
      strip.append(portraitImg(card?.club ?? run.team, p));
      if (fresh) for (let k = 0; k < 13; k++) {
        const pool = k % 4 === 3 ? PlayerPool : StreetPool;
        const other = pool[(run.draws * 31 + i * 17 + k * 7) % pool.length]!;
        strip.append(portraitImg(other.club, other.player));
      }
      window_.append(strip);
      const text = el('div', 'rn-reel-text');
      text.append(
        el('span', 'rn-role', RoleLabels[p.role]),
        this.number(overall(p), this.held.has(i) ? undefined : this.before?.[i]),
        el('b', '', p.name),
        el('small', '', street ? '' : card?.season ? `${card.club.name} ${card.season}` : (card?.club.name ?? '')),
      );
      const hold = btn(this.held.has(i) ? tr('■ 고정됨', '■ HELD') : tr('고정', 'HOLD'), () => {
        if (this.held.has(i)) this.held.delete(i);
        else this.held.add(i);
        this.ctx.sound('tick', 1);
        this.show(false);
      }, 'btn rn-hold');
      window_.addEventListener('click', () => hold.click()); // the face is the easy target
      hold.setAttribute('aria-pressed', String(this.held.has(i)));
      hold.disabled = this.spinning || run.spins <= 0;
      if (run.spins <= 0) hold.dataset.off = 'yes';
      reel.append(window_, text, hold);
      machine.append(reel);
    });
    const acts = el('div', 'su-acts rn-draw');
    const again = btn(tr(`다시 돌리기 (${run.spins})`, `SPIN AGAIN (${run.spins})`), () => {
      const still = new Set(this.held);
      this.before = run.team.players.map(overall);
      this.ctx.save(respin(run, still));
      this.held = still;
      this.spin(still);
    });
    const none = run.spins <= 0 || this.held.size >= 5;
    if (none) again.dataset.off = 'yes';
    again.disabled = this.spinning || none;
    const go = btn(tr('이 다섯으로 ▶', 'THESE FIVE ▶'), () => this.go(keepFive(this.ctx.load()!)), 'btn go');
    go.disabled = this.spinning;
    const sum = el('div', `rn-sum${this.spinning ? '' : ' still'}`);
    const was = this.before ? Math.round(this.before.reduce((a, b) => a + b, 0) / this.before.length) : undefined;
    sum.append(el('small', '', tr('팀 OVR', 'TEAM OVR')), this.number(teamOverall(run.team), was));
    acts.append(sum, again, go);
    return [el('p', 'ca-intro', run.spins > 0 ? tr('남길 선수를 고정하고 다시 돌리세요.', 'Hold who you want, spin the rest.') : tr('이 다섯 명과 시작!', 'These are your five!')), machine, acts, colourChips(run.team.players)];
  }

  /** A rating as a big number, with what changed since `was`. */
  private number(now: number, was?: number): HTMLElement {
    const box = el('span', 'rn-big', String(now));
    if (was !== undefined && was !== now) box.append(el('em', now > was ? 'up' : 'down', `${now > was ? '▲' : '▼'}${Math.abs(now - was)}`));
    return box;
  }

  /** One of the five you drew puts on the armband. */
  private captain(run: Run): HTMLElement[] {
    const list = el('div', 'rn-offers rn-five');
    const face = (p: PlayerSetup): HTMLElement => cardFace({ club: cardOf(p)?.club ?? run.team, season: cardOf(p)?.season ?? null, player: p });
    run.team.players.forEach((p, i) => {
      const card = button('', () => {
        const chosen = chooseCaptain(run, i);
        if (calm()) return this.go(chosen);
        // The armband goes on, his numbers go up, and off you go.
        for (const b of list.querySelectorAll('button')) b.disabled = true;
        list.classList.add('chosen');
        card.classList.add('crowned');
        card.replaceChildren(face(withArmband(chosen, p)), el('span', 'rn-armband', '©'));
        this.ctx.sound('lucky', 0.8);
        window.setTimeout(() => card.isConnected && this.go(chosen), 850);
      }, 'rn-card player');
      card.append(face(p));
      list.append(card);
    });
    return [el('p', 'ca-intro', tr(`주장을 고르세요. 완장을 차면 능력치 +${CAPTAIN}`, `Choose your captain. The armband gives +${CAPTAIN}.`)), list];
  }

  // ---------------------------------------------------------------------------
  // Between matches
  // ---------------------------------------------------------------------------

  /** Where you are: stages, hearts, coins and relics. */
  private status(run: Run): HTMLElement {
    const bar = el('section', 'rn-status panel');
    const path = el('ol', 'rn-path');
    const from = run.endless ? Math.max(0, run.stage - 3) : 0;
    for (let i = from; i < from + STAGES.length; i++) {
      const s = stageAt(i);
      const li = el('li', `${i < run.stage ? 'done' : i === run.stage ? 'now' : ''}${s.boss ? ' boss' : ''}`, i < run.stage ? '✓' : s.boss ? '★' : String(i + 1));
      li.title = `${s.boss ? tr('보스 · ', 'Boss · ') : ''}${Difficulty[s.difficulty].name}`;
      if (i === run.stage) li.setAttribute('aria-current', 'step');
      path.append(li);
    }
    const hearts = el('span', 'rn-hearts');
    hearts.setAttribute('role', 'img');
    hearts.setAttribute('aria-label', tr(`하트 ${run.hearts}개`, `${run.hearts} hearts`));
    for (let i = 0; i < HEARTS; i++) hearts.append(el('i', i < run.hearts ? 'on' : '', '♥'));
    const purse = el('span', 'rn-purse');
    const amount = el('b', '', coins(run.coins));
    purse.append(amount, el('small', '', tr('코인', 'coins')));
    this.count(amount, run.coins);
    bar.append(path, hearts, purse);
    if (run.relics.length > 0) {
      const relics = el('ul', 'rn-relics');
      for (const id of run.relics) {
        const li = el('li');
        li.append(el('b', '', Relics[id].name), el('span', '', Relics[id].text));
        relics.append(li);
      }
      bar.append(relics);
    }
    return bar;
  }

  /** The purse runs up (or down) to what is in it now. */
  private count(out: HTMLElement, to: number): void {
    const from = this.shownCoins;
    this.shownCoins = to;
    if (from === to || calm()) return;
    const began = performance.now();
    const step = (now: number): void => {
      if (!out.isConnected && now - began > 60) return;
      const k = Math.min(1, (now - began) / 600);
      out.textContent = coins(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /** Everybody you have, with how fresh they are. `pick`: who can be chosen, and what then happens. `beside`: what stands next to them. */
  private squad(run: Run, title: string, pick: (place: number) => { readonly note?: string; readonly run: () => void } | null, beside?: HTMLElement): HTMLElement {
    const panel = el('section', 'rn-squad panel');
    const head = el('div', 'su-heading');
    head.append(kit(run.team), el('span', 'tname', title), el('span', 'rn-count', `${squadOf(run).length}/${5 + BENCH}`));
    const men = el('div', 'rn-men');
    panel.append(head, men);
    const spent = new Set(mustRest(run));
    const row = (label: string, from: number, players: readonly PlayerSetup[]): void => {
      const list = el('div', 'rn-row');
      players.forEach((p, i) => {
        const place = from + i;
        const choice = pick(place);
        const condition = conditionOf(run, p);
        const b = button('', () => choice?.run(), `rn-mini${this.moving === place ? ' picked' : ''}${spent.has(place) ? ' spent' : ''}`);
        b.disabled = !choice;
        const level = levelOf(run, p);
        const name = el('b', '', `${p.shirtNumber === run.captain ? '© ' : ''}${p.nickname || p.name}`);
        const bar = el('i', `rn-bar ${condition >= Condition.tired ? '' : condition >= Condition.spent ? 'low' : 'out'}`);
        bar.style.setProperty('--v', `${condition}%`);
        const less = tiredBy(condition);
        b.append(
          portraitImg(cardOf(p)?.club ?? run.team, p), name,
          el('span', 'rn-role', `${RoleLabels[p.role]} ${overall(withArmband(run, p))}${level > 0 ? ` +${level}` : ''}`),
          bar,
          el('small', less > 0 ? 'low' : '', choice?.note ?? (condition < Condition.spent ? tr('탈진', 'Spent') : less > 0 ? `${condition}% · -${less}` : `${condition}%`)),
        );
        list.append(b);
      });
      men.append(el('h4', '', label), list);
    };
    row(tr('주전', 'STARTING FIVE'), 0, run.team.players);
    if (run.bench.length > 0) row(tr(`벤치 · 쉬면 +${Condition.rest}%`, `BENCH · rest +${Condition.rest}%`), 5, run.bench);
    men.append(colourChips(run.team.players, colourExtra(run)));
    if (beside) {
      panel.classList.add('with-board');
      panel.append(beside);
    }
    return panel;
  }

  private route(run: Run): HTMLElement[] {
    const stage = stageAt(run.stage);
    const last = run.stage === STAGES.length - 1;
    const say_ = `${run.walkedOut ? tr('중간에 나와 패배 처리됐습니다. ', 'Walking out counted as a defeat. ') : ''}${last ? tr('마지막 보스!', 'The last boss!') : stage.boss ? tr('보스전! 이기면 ♥ +1', 'Boss match! Win for ♥ +1') : ''}`;
    const intro = say_ ? [el('p', 'ca-intro', say_)] : [];
    const list = el('div', 'rn-foes');
    run.route.forEach((_, i) => {
      const o = opponentAt(run, i);
      const c = button('', () => {
        this.foe = i;
        this.ctx.sound('card', 0.8);
        this.show(false);
      }, `rn-foe ca-foe panel${o.elite ? ' elite' : ''}${this.foe === i ? ' chosen' : ''}`);
      c.setAttribute('aria-pressed', String(this.foe === i));
      const title = el('div', 'su-heading');
      title.append(kit(o.team), el('span', 'tname', o.season ? `${o.team.name} ${o.season}` : o.team.name), this.number(teamOverall(opponentTeam(o, this.plan))), el('span', 'tag', o.boss ? tr('보스', 'BOSS') : o.elite ? tr('강적', 'ELITE') : tr('일반', 'NORMAL')));
      const faces = el('div', 'ms-faces');
      for (const p of o.team.players) {
        const f = el('div');
        f.append(portraitImg(o.team, p), el('span', '', p.nickname || p.name));
        faces.append(f);
      }
      c.append(title, faces);
      for (const id of o.traits) {
        const trait = BossTraits[id];
        const box = el('div', 'rn-trait');
        box.append(el('b', '', `★ ${trait.name}`), el('span', '', trait.text), el('small', '', `→ ${trait.tip}`));
        c.append(box);
      }
      const terms = [Difficulty[o.difficulty].name, o.session === 'day' ? tr('낮', 'Day') : tr('밤', 'Night'), o.weather === 'rain' ? tr('비', 'Rain') : tr('맑음', 'Clear')];
      const line = el('p', 'ca-terms', terms.join(' · '));
      line.append(el('b', 'rn-win', tr(`승리 +${winPay(o)}`, `Win +${winPay(o)}`)));
      c.append(line);
      list.append(c);
    });

    const plans = el('div', 'rn-plans');
    for (const id of run.plans) {
      const p = Plans[id];
      const b = button('', () => {
        this.plan = id;
        this.ctx.sound('card', 0.8);
        this.show(false);
      }, `rn-plan${this.plan === id ? ' chosen' : ''}`);
      b.setAttribute('aria-pressed', String(this.plan === id));
      b.append(el('b', '', p.name), el('span', 'good', `+ ${p.good}`), el('span', 'bad', `− ${p.bad}`));
      plans.append(b);
    }

    /** The first press chooses a player, the second who changes places with him: on the board or among the cards. */
    const change = (place: number): void => {
      if (this.moving === null) this.moving = place;
      else {
        const next = swap(run, this.moving, place);
        this.moving = null;
        if (next !== run) return this.stay(next);
      }
      this.show(false);
    };
    const phase = this.board?.phase ?? 'attack';
    const tactics = el('div', 'rn-tactics');
    tactics.append(
      new TacticsBoard({
        team: run.team,
        captain: run.captain,
        shirtOf: (p) => cardOf(p)?.club ?? run.team,
        foe: this.foe === null ? null : opponentTeam(opponentAt(run, this.foe), this.plan),
        phase,
        picked: this.moving !== null && this.moving < run.team.players.length ? this.moving : null,
        from: this.board,
        onPick: change,
        onPhase: (to) => (this.board = { formationId: run.team.formationId, phase: to }),
      }).root,
      new FormationPicker(FORMATION, run.team.formationId, (formationId) => this.stay({ ...run, team: { ...run.team, formationId } })).root,
    );
    this.board = { formationId: run.team.formationId, phase };
    const board = this.squad(run, tr('3. 선수 · 전술', '3. TEAM · TACTICS'), (place) => ({ run: () => change(place) }), tactics);
    board.querySelector('.su-heading')!.after(el('p', 'rn-hint', this.moving === null ? tr('두 명을 눌러 교체', 'Press two to swap') : tr('누구와 바꿀까요?', 'Swap with whom?')));

    const spent = mustRest(run);
    const missing = this.foe === null && this.plan === null ? tr('상대와 작전을 고르세요', 'Choose an opponent and a plan') : this.foe === null ? tr('상대를 고르세요', 'Choose an opponent') : this.plan === null ? tr('작전을 고르세요', 'Choose a plan') : '';
    const foot = el('footer', 'ed-foot ca-foot');
    const acts = el('div', 'su-acts ca-acts');
    const say = spent.length > 0 ? tr(`${run.team.players[spent[0]!]!.name} 탈진! 벤치와 바꾸세요`, `${run.team.players[spent[0]!]!.name} is spent: swap him`) : missing;
    const go = btn('KICK OFF ▶', () => this.ctx.play(this.foe!, this.plan!), 'btn go');
    go.disabled = say !== '';
    acts.append(this.quit(), go);
    foot.append(...(say ? [el('div', 'ed-msg warn', say)] : [this.versus(run)]), acts);
    return [this.status(run), ...intro, el('h3', 'rn-h', tr('1. 상대', '1. OPPONENT')), list, el('h3', 'rn-h', tr('2. 작전', '2. PLAN')), plans, board, foot];
  }

  /** Your side against theirs as they would kick off now: plan, colours, relics and tired legs included. */
  private versus(run: Run): HTMLElement {
    const o = opponentAt(run, this.foe!);
    const us = teamOverall(runTeam(run, o.weather, this.plan));
    const them = teamOverall(opponentTeam(o, this.plan));
    const box = el('div', 'rn-versus');
    box.append(el('small', '', tr('우리', 'US')), el('b', us >= them ? 'up' : 'down', String(us)), el('i', '', 'VS'), el('b', '', String(them)), el('small', '', o.team.abbreviation));
    return box;
  }

  private card(origin: string, run: Run, price: number | null, onPick: () => void): HTMLButtonElement {
    const c = cardByOrigin(origin);
    const tier = tierOf(origin);
    const b = button('', onPick, `rn-card player ${tier}`);
    b.append(cardFace(c));
    // What he would light up or strengthen, in the place where he does it best.
    const now = new Map(teamColours(run.team.players, colourExtra(run)).map((x) => [`${x.kind}${x.id}`, x.bonus]));
    const gain = coloursWith(run, origin).filter((x) => x.kind !== 'complete' && x.bonus > (now.get(`${x.kind}${x.id}`) ?? 0));
    if (gain.length > 0) b.append(el('span', 'rn-link', `▲ ${gain.map((x) => `${x.name} +${x.bonus}`).join(', ')}`));
    if (price !== null) b.append(this.tag(run, price));
    return b;
  }

  private tag(run: Run, price: number): HTMLElement {
    return el('span', `rn-price${price > run.coins ? ' dear' : ''}`, `${coins(price)} ${tr('코인', 'coins')}`);
  }

  // ---------------------------------------------------------------------------
  // The shop
  // ---------------------------------------------------------------------------

  private shop(run: Run): HTMLElement[] {
    if (this.pending !== null) return this.choosing(run, this.pending);
    const shelf = el('div', 'rn-shelf');
    run.shelf.forEach((w, i) => {
      const o = w.offer;
      const price = priceOf(run, i);
      let c: HTMLButtonElement;
      if (o.kind === 'card') c = this.card(o.origin, run, price, () => (run.bench.length < BENCH ? this.purchase(run, i) : this.choose(i)));
      else {
        const [mark, name, kind, text] =
          o.kind === 'relic' ? ['◆', Relics[o.id].name, relicKind(o.id), Relics[o.id].text] as const
          : o.kind === 'heart' ? ['♥', tr('하트', 'Heart'), tr('회복', 'RECOVERY'), tr('♥ +1', '♥ +1')] as const
          : o.kind === 'physio' ? ['✚', tr('집중 치료', 'Treatment'), tr('컨디션', 'CONDITION'), tr(`한 명 +${Condition.physio}%`, `One player +${Condition.physio}%`)] as const
          : ['▲', tr('선수 강화', 'Upgrade'), tr('강화', 'UPGRADE'), tr(`한 명 +${UPGRADE.points} (최대 3번)`, `One player +${UPGRADE.points} (3 times at most)`)] as const;
        c = button('', () => (o.kind === 'relic' || o.kind === 'heart' ? this.purchase(run, i) : this.choose(i)), `rn-card ware ${o.kind}${o.kind === 'relic' ? ` ${relicClass(o.id)}` : ''}`);
        c.append(el('span', 'rn-mark', mark), el('b', 'rn-name', name), el('span', 'rn-kind', kind), el('span', 'rn-text', text), this.tag(run, price));
      }
      c.disabled = w.sold || price > run.coins;
      if (w.sold) {
        c.classList.add('sold');
        c.querySelector('.rn-price')!.replaceWith(el('span', 'rn-price rn-sold', tr('판매됨', 'SOLD')));
      }
      shelf.append(c);
    });
    const foot = el('footer', 'ed-foot ca-foot');
    const acts = el('div', 'su-acts ca-acts');
    const price = restockPrice(run);
    const again = btn(tr(`새 물건 (${price === 0 ? '무료' : coins(price)})`, `RESTOCK (${price === 0 ? 'FREE' : coins(price)})`), () => {
      this.ctx.save(restock(run));
      this.show(true);
    });
    again.disabled = price > run.coins;
    acts.append(this.quit(), again, btn(tr('다음 상대 ▶', 'NEXT OPPONENT ▶'), () => this.go(leaveShop(run)), 'btn go'));
    foot.append(acts);
    return [
      this.status(run), ...(run.pay ? [this.payslip(run)] : []),
      el('h3', 'rn-h', tr('상점', 'THE SHOP')), shelf,
      this.squad(run, tr('우리 선수단', 'Your squad'), () => null), foot,
    ];
  }

  private payslip(run: Run): HTMLElement {
    const p = run.pay!;
    const line = el('p', 'ca-intro rn-pay');
    const parts = [
      [tr('골', 'Goals'), p.goals], [tr('승리', 'Win'), p.win], [tr('무실점', 'Clean sheet'), p.cleanSheet], [tr('이자', 'Interest'), p.interest], [tr('내기', 'Bet'), p.wager],
    ] as const;
    const shown = parts.filter(([, n]) => n !== 0);
    if (shown.length === 0) line.textContent = tr('이번엔 코인 0', 'No coins this time');
    for (const [name, n] of shown) {
      const s = el('span', n < 0 ? 'minus' : '');
      s.append(el('small', '', name), el('b', '', `${n > 0 ? '+' : ''}${coins(n)}`));
      line.append(s);
    }
    return line;
  }

  private purchase(run: Run, ware: number, place?: number): void {
    const next = buy(run, ware, place);
    if (next === run) return;
    this.pending = null;
    this.ctx.sound('coin', 0.6);
    this.stay(next);
  }

  private choose(ware: number): void {
    this.pending = ware;
    this.show(false);
    this.root.scrollTop = 0;
  }

  /** Who gets the upgrade or the treatment, or leaves for the new man. */
  private choosing(run: Run, ware: number): HTMLElement[] {
    const o = run.shelf[ware]!.offer;
    const [title, text] =
      o.kind === 'card' ? [tr('누구를 내보낼까요?', 'Who leaves?'), tr(`벤치가 꽉 찼습니다. ${cardByOrigin(o.origin).player.name} 대신 한 명이 떠납니다.`, `The bench is full: one player leaves for ${cardByOrigin(o.origin).player.name}.`)]
      : o.kind === 'physio' ? [tr('누구를 치료할까요?', 'Whom to treat?'), tr(`컨디션 +${Condition.physio}%`, `Condition +${Condition.physio}%`)]
      : [tr('누구를 강화할까요?', 'Whom to upgrade?'), tr(`능력치 +${UPGRADE.points}. 할수록 비싸집니다.`, `Ratings +${UPGRADE.points}. Each step costs more.`)];
    const board = this.squad(run, title, (place) => {
      if (o.kind === 'card') return placesFor(run, o.origin).includes(place) ? { note: tr('내보내기', 'Leaves'), run: () => this.purchase(run, ware, place) } : null;
      if (o.kind === 'physio') return conditionOf(run, squadOf(run)[place]!) < 100 ? { run: () => this.purchase(run, ware, place) } : null;
      const price = upgradePrice(run, place);
      return price !== null && price <= run.coins ? { note: `${coins(price)} ${tr('코인', 'coins')}`, run: () => this.purchase(run, ware, place) } : null;
    });
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('상점으로 돌아가기', 'BACK TO THE SHOP'), () => {
      this.pending = null;
      this.show(false);
    }));
    return [this.status(run), el('p', 'ca-intro', text), board, acts];
  }

  // ---------------------------------------------------------------------------

  private finish(run: Run): HTMLElement[] {
    const won = run.phase === 'won';
    const panel = el('section', 'ca-champion panel');
    const faces = el('div', 'ms-faces');
    for (const p of run.team.players) {
      const f = el('div');
      f.append(portraitImg(cardOf(p)?.club ?? run.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    const r = this.ctx.record();
    panel.append(
      el('h2', '', won ? tr('일곱 팀 전부 격파!', 'ALL SEVEN BEATEN!') : tr(`${run.stage}승에서 멈췄습니다`, `STOPPED AFTER ${run.stage} WINS`)),
      el('p', '', won ? tr('완주! 더 가면 모두가 보스급입니다.', 'Cleared! From here on, everybody plays like a boss.') : tr('하트를 모두 잃었습니다.', 'No hearts left.')),
      faces, colourChips(run.team.players, colourExtra(run)),
      el('p', 'ca-record', tr(`도전 ${r.runs} · 최고 ${r.best}승 · 완주 ${r.cleared}`, `Runs ${r.runs} · best ${r.best} wins · cleared ${r.cleared}`)),
    );
    const acts = el('div', 'su-acts');
    if (won) acts.append(btn(tr('새로 도전', 'NEW RUN'), () => this.pull()), btn(tr('무한 도전 ▶', 'GO ON ▶'), () => this.go(goOn(run)), 'btn go'));
    else acts.append(btn(tr('레버 당기기 ▶', 'PULL THE LEVER ▶'), () => this.pull(), 'btn go'));
    return [this.status(run), panel, acts];
  }

  private quit(): HTMLButtonElement {
    const b = btn(tr('도전 포기', 'GIVE UP'), () => {
      if (!this.quitArmed) {
        this.quitArmed = true;
        b.textContent = tr('정말 끝낼까요?', 'END THIS RUN?');
        return;
      }
      this.go({ ...this.ctx.load()!, phase: 'over', hearts: 0, route: [], shelf: [], playing: null });
    }, 'btn warn');
    return b;
  }
}

const relicClass = (id: RelicId): string => ((PLAY_RELICS as readonly string[]).includes(id) ? 'play' : (COIN_RELICS as readonly string[]).includes(id) ? 'money' : 'stat');
const relicKind = (id: RelicId): string => ({ play: tr('플레이 유물', 'PLAY RELIC'), money: tr('코인 유물', 'COIN RELIC'), stat: tr('능력치 유물', 'STAT RELIC') })[relicClass(id) as 'play' | 'money' | 'stat'];
