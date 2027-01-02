import { Difficulty } from '../config/DifficultyConfig';
import { StreetPool, PlayerPool, cardOf } from '../application/PlayerPool';
import {
  asHePlays, BENCH, BossTraits, buy, CAPTAIN, cardByOrigin, chooseCaptain, chooseTactic, colourExtra, coloursWith, Condition, conditionAhead, conditionOf, goOn, keepFive, leaveShop, levelOf, mainKeys, mustRest, newRun, nextOpponent, opponentTeam, outfitOf, placesFor, Plans, Prices, renewMain, respin,
  restock, restockPrice, runTeam, settle, signMain, squadOf, stageAt, STAGES, swap, tiredBy, train, trainPrice, treat, wearersOf, winPay, type Opponent, type PlanId, type Run, type RunRecord,
} from '../application/Run';
import { averageOf, bestOf, lineOf, stylesOf } from '../application/RunLog';
import { GEAR_PLACES, gearOf, Gears, type GearId } from '../application/Gear';
import { boardKind, Boards, Mains, openClauses, SLOTS, type BoardId, type Clause } from '../application/Sponsors';
import { Styles } from '../application/StyleJudge';
import { teamColours } from '../application/TeamColour';
import { tierOf } from '../application/Tiers';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { RoleLabels } from '../domain/models/Types';
import { overall, teamOverall } from '../domain/rules/Overall';
import { tr } from '../i18n/Language';
import { colourChips } from './ColourChips';
import { button, el, kit } from './dom';
import { FORMATION, FormationPicker } from './FormationPicker';
import { gearIcon } from './GearIcon';
import { cardFace, pentagon } from './PlayerCard';
import { portraitImg } from './Portrait';
import { nextFoe, oursNow, recordLine, runHearts, runPath, runRules, ideaLine } from './RunGlance';
import { TacticPicker } from './TacticPicker';
import { btn, header, Screen } from './Screens';
import { rented, sign, signs } from './SponsorSigns';
import { TacticsBoard, type BoardMemory } from './TacticsBoard';

export type RunSound = 'tick' | 'card' | 'coin' | 'lucky';

export interface RunContext {
  readonly load: () => Run | null;
  readonly save: (run: Run | null) => void;
  readonly record: () => RunRecord;
  readonly play: (plan: PlanId) => void;
  readonly sound: (kind: RunSound, intensity: number) => void;
  readonly onBack: () => void;
}

const calm = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const coins = (n: number): string => n.toLocaleString('en-US');

/**
 * The roguelike run. Every step asks for a decision: which reels to hold, who leads, with what plan
 * to meet whoever has been drawn, who pays for it all, who rests, and what to spend the coins on.
 */
export class RunScreen extends Screen {
  private readonly body = el('div', 's-body');
  /** Reels held for the next spin. */
  private held = new Set<number>();
  private spinning = false;
  /** The numbers of the five before this spin, to show what it brought. */
  private before: readonly number[] | null = null;
  private plan: PlanId | null = null;
  /** The first of two players about to change places. */
  private moving: number | null = null;
  /** Something bought that needs a player first. */
  private pending: number | null = null;
  /** Whose sheet is open in the shop, by his place in the squad, and the rating he has just been trained in. */
  private man: number | null = null;
  private trained: string | null = null;
  private quitArmed = false;
  private shownCoins = 0;
  /** How good the five were when the shop opened, to show what the money did. */
  private arrived: number | null = null;
  /** The opponent last uncovered: everyone comes out from under his card once. */
  private met = '';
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
    if (run?.playing) this.ctx.save(settle(run));
    this.forget();
    this.shownCoins = 0;
    this.show(true);
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    if (this.pending !== null || this.moving !== null || this.man !== null) {
      this.pending = this.moving = this.man = null;
      this.show(false);
    } else this.ctx.onBack();
    return true;
  }

  private forget(): void {
    this.held.clear();
    this.before = null;
    this.spinning = false;
    this.plan = this.moving = this.pending = this.arrived = this.man = null;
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
      : run.phase === 'contract' ? this.contract(run)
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
    panel.append(runRules(), el('p', 'rn-record', recordLine(this.ctx.record())));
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
        card.replaceChildren(face(asHePlays(chosen, p)), el('span', 'rn-armband', '©'));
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

  /** Where you are: stages, hearts and coins. */
  private status(run: Run): HTMLElement {
    const bar = el('section', 'rn-status panel');
    const purse = el('span', 'rn-purse');
    const amount = el('b', '', coins(run.coins));
    purse.append(amount, el('small', '', tr('코인', 'coins')));
    this.count(amount, run.coins);
    bar.append(runPath(run), runHearts(run), purse);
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

  /** Everybody you have, with how fresh they are. `pick`: who can be chosen, and what then happens. `beside`: the tactics board, before a match. */
  private squad(run: Run, title: string, pick: (place: number) => { readonly note?: string; readonly run: () => void } | null, beside?: HTMLElement): HTMLElement {
    const panel = el('section', 'rn-squad panel');
    // Before a match: how fresh they would be after it, with the plan on the table.
    const ahead = beside ? conditionAhead(run, this.plan) : null;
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
        const then = ahead?.[p.shirtNumber] ?? condition;
        const bar = el('i', `rn-bar ${levelClass(then)}`);
        bar.style.setProperty('--v', `${Math.min(condition, then)}%`);
        bar.style.setProperty('--w', `${Math.max(condition, then)}%`);
        bar.classList.toggle('gain', then > condition);
        const less = tiredBy(run, condition);
        const role = el('span', 'rn-role', `${RoleLabels[p.role]} `);
        role.append(el('span', less > 0 ? 'low' : '', String(overall(asHePlays(run, p)) - less)), level > 0 ? ` +${level}` : '');
        const fresh = el('small', '', choice?.note);
        if (!choice?.note) {
          fresh.append(el('span', levelClass(condition), condition < Condition.spent ? tr('탈진', 'Spent') : then !== condition ? String(condition) : `${condition}%`));
          if (then !== condition) fresh.append(' → ', el('span', levelClass(then), `${then}%`));
        }
        b.append(
          portraitImg(cardOf(p)?.club ?? run.team, p), name,
          role, bar, fresh, wears(run, p),
        );
        list.append(b);
      });
      if (from > 0) for (let i = players.length; i < BENCH; i++) list.append(el('div', 'rn-mini rn-empty', tr('빈 자리', 'Empty')));
      men.append(el('h4', '', label), list);
    };
    row(ahead ? tr('주전 · 지금 → 경기 뒤', 'STARTING FIVE · now → after') : tr('주전', 'STARTING FIVE'), 0, run.team.players);
    row(tr(`벤치 ${run.bench.length}/${BENCH} · 쉬면 +${Condition.rest}%`, `BENCH ${run.bench.length}/${BENCH} · rest +${Condition.rest}%`), 5, run.bench);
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
    const say_ = `${last ? tr('마지막 보스!', 'The last boss!') : stage.boss ? tr('보스전! 이기면 ♥ +1', 'Boss match! Win for ♥ +1') : ''}`;
    const intro = say_ ? [el('p', 'ca-intro', say_)] : [];
    const o = nextOpponent(run);
    const foe = el('section', `rn-foe ca-foe panel${o.elite ? ' elite' : ''}`);
    const title = el('div', 'su-heading');
    title.append(kit(o.team), el('span', 'tname', o.season ? `${o.team.name} ${o.season}` : o.team.name), this.number(teamOverall(opponentTeam(o, this.plan))), ...(o.boss || o.elite ? [el('span', 'tag', o.boss ? tr('보스', 'BOSS') : tr('강적', 'ELITE'))] : []));
    const faces = el('div', 'ms-faces');
    for (const p of o.team.players) {
      const f = el('div');
      f.append(portraitImg(o.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    const terms = el('p', 'ca-terms', [Difficulty[o.difficulty].name, o.session === 'day' ? tr('낮', 'Day') : tr('밤', 'Night'), o.weather === 'rain' ? tr('비', 'Rain') : tr('맑음', 'Clear')].join(' · '));
    terms.append(el('b', 'rn-win', tr(`승리 +${winPay(o)}`, `Win +${winPay(o)}`)));
    const how = el('div', 'rn-how');
    how.append(ideaLine(o), ...o.traits.map((id) => {
      const trait = BossTraits[id];
      const box = el('div', 'rn-trait');
      box.append(el('b', '', `★ ${trait.name}`), el('span', '', trait.text), el('small', '', `→ ${trait.tip}`));
      return box;
    }), terms);
    foe.append(title, faces, how);
    this.reveal(run, foe);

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
        foe: opponentTeam(o, this.plan),
        phase,
        picked: this.moving !== null && this.moving < run.team.players.length ? this.moving : null,
        from: this.board,
        onPick: change,
        onPhase: (to) => (this.board = { formationId: run.team.formationId, phase: to }),
      }).root,
      new FormationPicker(FORMATION, run.team.formationId, (formationId) => this.stay({ ...run, team: { ...run.team, formationId } })).root,
      new TacticPicker(run.tactic, (id) => this.stay(chooseTactic(run, id))).root,
    );
    this.board = { formationId: run.team.formationId, phase };
    const board = this.squad(run, tr('선수 · 전술', 'TEAM · TACTICS'), (place) => ({ run: () => change(place) }), tactics);
    board.querySelector('.su-heading')!.after(el('p', 'rn-hint', this.moving === null ? tr('두 명을 눌러 교체', 'Press two to swap') : tr('누구와 바꿀까요?', 'Swap with whom?')));

    const spent = mustRest(run);
    const foot = el('footer', 'ed-foot ca-foot');
    const acts = el('div', 'su-acts ca-acts');
    const say = spent.length > 0 ? tr(`${run.team.players[spent[0]!]!.name} 탈진! 벤치와 바꾸세요`, `${run.team.players[spent[0]!]!.name} is spent: swap him`) : this.plan === null ? tr('작전 카드를 고르세요', 'Choose a plan') : '';
    const go = btn('KICK OFF ▶', () => this.ctx.play(this.plan!), 'btn go');
    go.disabled = say !== '';
    acts.append(this.quit(), go);
    foot.append(...(say ? [el('div', 'ed-msg warn', say)] : [this.versus(run, o)]), acts);
    return [this.status(run), ...intro, el('h3', 'rn-h', tr('상대', 'OPPONENT')), foe, el('h3', 'rn-h', tr('작전 카드', 'PLAN CARD')), plans, board, el('h3', 'rn-h', tr('스폰서', 'SPONSORS')), signs(run), foot];
  }

  /** Whoever has been drawn comes out from under a card, once; an elite side with a flash. */
  private reveal(run: Run, box: HTMLElement): void {
    const id = `${run.seed} ${run.met.length}`;
    if (this.met === id) return;
    this.met = id;
    if (calm()) return;
    box.classList.add('drawn');
    window.setTimeout(() => box.isConnected && this.ctx.sound(run.elite ? 'lucky' : 'card', 0.8), 450);
  }

  /** Your side against theirs as they would kick off now: plan, colours, sponsors and tired legs included. */
  private versus(run: Run, o: Opponent): HTMLElement {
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
    if (this.man !== null) return this.sheet(run, this.man);
    const people = el('div', 'rn-shelf');
    const goods = el('div', 'rn-goods');
    run.shelf.forEach((w, i) => {
      const o = w.offer;
      let c: HTMLButtonElement;
      if (o.kind === 'card') c = this.card(o.origin, run, w.price, () => (run.bench.length < BENCH ? this.purchase(run, i) : this.choose(i)));
      else {
        const atOnce = o.kind === 'heart' || (o.kind === 'board' && run.boards.length < SLOTS);
        c = button('', () => (atOnce ? this.purchase(run, i) : this.choose(i)), `rn-card ware ${o.kind}${o.kind === 'board' ? ` ${boardKind(o.id)}` : ''}`);
        if (o.kind === 'board') c.append(sign(Boards[o.id], 'big'), el('span', 'rn-text', Boards[o.id].text));
        else if (o.kind === 'gear') c.append(...gearFace(o.id));
        else c.append(el('span', 'rn-mark', '♥'), el('b', 'rn-name', tr('하트 +1', 'Heart +1')));
        c.append(this.tag(run, w.price));
      }
      c.disabled = w.sold || w.price > run.coins;
      if (w.sold) {
        c.classList.add('sold');
        c.querySelector('.rn-price')!.replaceWith(el('span', 'rn-price rn-sold', tr('판매됨', 'SOLD')));
      }
      (o.kind === 'card' ? people : goods).append(c);
    });
    const shelf = el('div', 'rn-stand');
    shelf.append(people, goods);
    const foot = el('footer', 'ed-foot ca-foot rn-till');
    const acts = el('div', 'su-acts ca-acts');
    const price = restockPrice(run);
    const again = btn(tr(`새 물건 (${price === 0 ? '무료' : coins(price)})`, `RESTOCK (${price === 0 ? 'FREE' : coins(price)})`), () => {
      this.ctx.save(restock(run));
      this.show(true);
    });
    again.disabled = price > run.coins;
    acts.append(this.quit(), again, btn(tr('다음 상대 ▶', 'NEXT OPPONENT ▶'), () => this.go(leaveShop(run)), 'btn go'));
    foot.append(acts);
    // Always in sight while shopping: what the money does against whoever comes next.
    const us = oursNow(run);
    this.arrived ??= us;
    const versus = el('div', 'rn-versus');
    versus.append(el('small', '', tr('우리', 'US')), this.number(us, this.arrived), el('i', '', 'VS'), el('b', '', String(teamOverall(opponentTeam(nextOpponent(run))))));
    foot.prepend(versus);
    const squad = this.squad(run, tr('우리 선수단', 'Your squad'), (place) => ({ run: () => this.inspect(place) }));
    squad.querySelector('.su-heading')!.after(el('p', 'rn-hint', tr('선수를 눌러 강화 · 치료', 'Press a player to train or treat him')));
    const ahead = el('section', 'rn-ahead panel');
    const next = nextFoe(run);
    ahead.append(el('h3', 'rn-h', tr('다음 상대', 'NEXT OPPONENT')), next);
    this.reveal(run, next);
    return [
      this.status(run), ...(run.walkedOut ? [el('p', 'ca-intro', tr('중간에 나와 패배 처리됐습니다.', 'Walking out counted as a defeat.'))] : run.pay ? [this.payslip(run)] : []), ahead,
      el('h3', 'rn-h', tr('상점', 'THE SHOP')), shelf,
      el('h3', 'rn-h', tr('스폰서', 'SPONSORS')), signs(run),
      squad, foot,
    ];
  }

  /** One player: what to train him in, what he wears, and a treatment when he is tired. */
  private sheet(run: Run, place: number): HTMLElement[] {
    const squad = squadOf(run);
    const p = squad[place]!;
    const now = asHePlays(run, p);
    const condition = conditionOf(run, p);
    const less = tiredBy(run, condition);
    const turn = (by: number): HTMLButtonElement => {
      const b = button(by < 0 ? '◀' : '▶', () => this.inspect((place + by + squad.length) % squad.length), 'btn rn-turn');
      b.setAttribute('aria-label', by < 0 ? tr('이전 선수', 'Previous player') : tr('다음 선수', 'Next player'));
      return b;
    };
    const head = el('div', 'rn-who');
    const name = el('div', 'rn-whose');
    const role = el('span', 'rn-role', `${RoleLabels[p.role]} `);
    role.append(el('b', less > 0 ? 'low' : '', String(overall(now) - less)));
    name.append(el('b', '', `${p.shirtNumber === run.captain ? '© ' : ''}${p.nickname || p.name}`), role);
    head.append(turn(-1), portraitImg(cardOf(p)?.club ?? run.team, p), name, turn(1));

    const price = trainPrice(run, place);
    const ratings = el('div', 'rn-train');
    const title = el('h4', '', tr('강화', 'TRAIN'));
    title.append(price === null ? el('span', 'rn-price dear', tr('끝', 'DONE')) : this.tag(run, price));
    ratings.append(title);
    for (const key of mainKeys(p)) {
      // What it would make of him, whoever pays.
      const then = train({ ...run, coins: Infinity }, place, key);
      const man = asHePlays(then, squadOf(then)[place]!);
      const better = then !== run && price !== null && man.attributes[key] > now.attributes[key];
      const b = button('', () => {
        const next = train(run, place, key);
        if (next === run) return;
        this.trained = key;
        this.ctx.sound('coin', 0.6);
        this.stay(next);
        this.trained = null;
      }, `rn-rating${this.trained === key ? ' bumped' : ''}`);
      b.disabled = !better || price > run.coins;
      const gain = overall(man) - overall(now);
      b.append(el('b', '', key.toUpperCase()), el('span', 'rn-now', String(now.attributes[key])));
      if (better) b.append(el('span', 'rn-then', `▲ ${man.attributes[key]}`), el('small', '', gain > 0 ? `OVR +${gain}` : ''));
      ratings.append(b);
    }

    const care = el('div', 'rn-care');
    const bar = el('i', `rn-bar ${levelClass(condition)}`);
    bar.style.setProperty('--v', `${condition}%`);
    bar.style.setProperty('--w', `${Math.min(100, condition + Condition.physio)}%`);
    bar.classList.add('gain');
    const cure = button('', () => {
      const next = treat(run, place);
      if (next === run) return;
      this.ctx.sound('coin', 0.6);
      this.stay(next);
    }, 'btn rn-cure');
    const gain = Math.min(Condition.physio, 100 - condition);
    cure.append(el('span', '', gain > 0 ? tr(`✚ 치료 +${gain}%`, `✚ TREAT +${gain}%`) : tr('✚ 치료', '✚ TREAT')), this.tag(run, Prices.physio));
    cure.disabled = condition >= 100 || Prices.physio > run.coins;
    care.append(el('h4', '', tr(`컨디션 ${condition}%`, `CONDITION ${condition}%`)), bar, cure);

    const gear = el('div', 'rn-gear');
    gear.append(el('h4', '', tr('장비', 'GEAR')));
    const outfit = outfitOf(run, p);
    for (const where of GEAR_PLACES) {
      const id = outfit[where];
      const slot = el('div', `rn-slot${id ? '' : ' free'}`);
      if (id) slot.append(...gearFace(id));
      else slot.append(el('span', '', where === 'extra' ? tr('빈 소품 칸', 'No extra') : p.role === 'GK' ? tr('빈 장갑 칸', 'No gloves') : tr('빈 신발 칸', 'No boots')));
      gear.append(slot);
    }

    const panel = el('section', 'rn-sheet panel');
    const chart = el('div', 'rn-chart');
    chart.append(pentagon(now) as unknown as HTMLElement);
    panel.append(head, chart, ratings, care, gear);
    return [this.status(run), panel, this.backToShop()];
  }

  private inspect(place: number): void {
    this.man = place;
    this.show(false);
    this.root.scrollTop = 0;
  }

  private payslip(run: Run): HTMLElement {
    const p = run.pay!;
    const line = el('p', 'ca-intro rn-pay');
    const parts = [
      [tr('골', 'Goals'), p.goals], [tr('승리', 'Win'), p.win], [tr('무실점', 'Clean sheet'), p.cleanSheet], [tr('스폰서', 'Sponsor'), p.sponsor], [tr('이자', 'Interest'), p.interest], [tr('내기', 'Bet'), p.wager],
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

  /** Who wears the new gear, or leaves for the new man; which board comes down for the new one. */
  private choosing(run: Run, ware: number): HTMLElement[] {
    const o = run.shelf[ware]!.offer;
    if (o.kind === 'board') return this.takeDown(run, ware);
    if (o.kind === 'gear') {
      const fresh = el('div', 'rn-slot rn-fresh panel');
      fresh.append(...gearFace(o.id));
      const can = new Set(wearersOf(run, o.id));
      const board = this.squad(run, tr('누가 쓸까요?', 'Who wears it?'), (place) => {
        if (!can.has(place)) return null;
        const old = outfitOf(run, squadOf(run)[place]!)[Gears[o.id].place];
        return { note: old ? tr(`${Gears[old].name} 버림`, `Drops ${Gears[old].name}`) : tr('착용', 'Wears it'), run: () => this.purchase(run, ware, place) };
      });
      return [this.status(run), fresh, board, this.backToShop()];
    }
    const name = o.kind === 'card' ? cardByOrigin(o.origin).player.name : '';
    const board = this.squad(run, tr('누구를 내보낼까요?', 'Who leaves?'), (place) => {
      if (o.kind !== 'card' || !placesFor(run, o.origin).includes(place)) return null;
      const p = squadOf(run)[place]!;
      // What has been put into him goes too.
      const [level, worn] = [levelOf(run, p), gearOf(outfitOf(run, p)).length];
      const lost = [...(level > 0 ? [tr(`강화 ${level}`, `training ${level}`)] : []), ...(worn > 0 ? [tr(`장비 ${worn}`, `gear ${worn}`)] : [])];
      return { note: lost.length > 0 ? tr(`${lost.join(' · ')} 잃음`, `Loses ${lost.join(', ')}`) : tr('내보내기', 'Leaves'), run: () => this.purchase(run, ware, place) };
    });
    return [this.status(run), el('p', 'ca-intro', tr(`벤치가 꽉 찼습니다. ${name} 대신 한 명이 떠납니다.`, `The bench is full: one player leaves for ${name}.`)), board, this.backToShop()];
  }

  private backToShop(): HTMLElement {
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('상점으로 돌아가기', 'BACK TO THE SHOP'), () => {
      this.pending = this.man = null;
      this.show(false);
    }));
    return acts;
  }

  /** Every board is let: one has to come down. */
  private takeDown(run: Run, ware: number): HTMLElement[] {
    const o = run.shelf[ware]!.offer as { readonly id: BoardId };
    const fresh = el('div', 'sp-new panel');
    fresh.append(...rented(o.id));
    const list = el('div', 'sp-slots');
    run.boards.forEach((id, i) => {
      const b = button('', () => this.purchase(run, ware, i), 'rn-card board');
      b.append(...rented(id), el('span', 'rn-price', tr('내리기', 'TAKE DOWN')));
      list.append(b);
    });
    return [el('p', 'ca-intro', tr('광고판이 꽉 찼습니다. 무엇을 내릴까요?', 'Every board is let. Which one comes down?')), fresh, list, this.backToShop()];
  }

  // ---------------------------------------------------------------------------
  // The main sponsor
  // ---------------------------------------------------------------------------

  /** Three want to sign, one may; after a boss the one you have pays more, or helps more. */
  private contract(run: Run): HTMLElement[] {
    const list = el('div', 'sp-offers');
    /** The sign goes up, and on. */
    const take = (card: HTMLElement, next: Run): void => {
      if (next === run) return;
      if (calm()) return this.go(next);
      for (const b of list.querySelectorAll('button')) b.disabled = true;
      list.classList.add('chosen');
      card.classList.add('taken');
      this.ctx.sound('lucky', 0.8);
      window.setTimeout(() => card.isConnected && this.go(next), 750);
    };
    const { main } = run;
    if (!main) {
      for (const id of run.offers) {
        const card = button('', () => take(card, signMain(run, id)), 'rn-card sp-offer');
        card.append(sign(Mains[id], 'big'), line('money', Mains[id].says.money(0)), line('power', Mains[id].says.power(0)));
        list.append(card);
      }
      return [el('p', 'ca-intro', tr('끝까지 함께할 메인 스폰서를 고르세요.', 'Choose a main sponsor for the whole run.')), list];
    }
    const { says } = Mains[main.id];
    for (const clause of openClauses(main)) {
      const now = main[clause];
      const card = button('', () => take(card, renewMain(run, clause)), `rn-card sp-offer ${clause}`);
      card.append(line(clause, ''), el('s', 'sp-was', says[clause](now)), el('b', 'sp-will', says[clause](now + 1)));
      list.append(card);
    }
    return [el('p', 'ca-intro', tr('보스를 이겼습니다! 계약을 하나 올리세요.', 'The boss is beaten! Raise one clause.')), sign(Mains[main.id], 'big sp-head'), list];
  }

  // ---------------------------------------------------------------------------

  private finish(run: Run): HTMLElement[] {
    const won = run.phase === 'won';
    const panel = el('section', 'ca-champion panel');
    const faces = el('div', 'ms-faces');
    const best = bestOf(run.log);
    for (const p of run.team.players) {
      const f = el('div');
      const line = lineOf(run.log, p);
      f.append(portraitImg(cardOf(p)?.club ?? run.team, p), el('span', '', p.nickname || p.name));
      if (line) {
        // The two things he did most of; nobody is told what he did not do.
        const did = ([[line.goals, tr('골', 'G')], [line.assists, tr('도움', 'A')], [line.saves, tr('선방', 'SV')], [line.tackles, tr('태클', 'TKL')]] as const).filter(([n]) => n > 0).slice(0, 2);
        f.append(el('small', '', did.map(([n, what]) => `${what} ${n}`).join(' · ') || '–'), el('small', 'rn-rate', averageOf(line).toFixed(1)));
        if (line === best) f.classList.add('mvp');
      }
      faces.append(f);
    }
    const made = el('p', 'rn-made');
    for (const [id, n] of stylesOf(run.log)) made.append(el('span', '', `${Styles[id].name} ×${n}`));
    panel.append(
      el('h2', '', won ? tr('일곱 팀 전부 격파!', 'ALL SEVEN BEATEN!') : tr(`${run.stage}승에서 멈췄습니다`, `STOPPED AFTER ${run.stage} WINS`)),
      el('p', '', won ? tr('완주! 더 가면 모두가 보스급입니다.', 'Cleared! From here on, everybody plays like a boss.') : tr('하트를 모두 잃었습니다.', 'No hearts left.')),
      faces, ...(made.childElementCount > 0 ? [made] : []),
      el('p', 'ca-record', recordLine(this.ctx.record())),
    );
    const acts = el('div', 'su-acts');
    if (won) acts.append(btn(tr('새로 도전', 'NEW RUN'), () => this.pull()), btn(tr('무한 도전 ▶', 'GO ON ▶'), () => this.go(goOn(run)), 'btn go'));
    else acts.append(btn(tr('레버 당기기 ▶', 'PULL THE LEVER ▶'), () => this.pull(), 'btn go'));
    return [this.status(run), panel, signs(run), acts];
  }

  private quit(): HTMLButtonElement {
    const b = btn(tr('도전 포기', 'GIVE UP'), () => {
      if (!this.quitArmed) {
        this.quitArmed = true;
        b.textContent = tr('정말 끝낼까요?', 'END THIS RUN?');
        return;
      }
      this.go({ ...this.ctx.load()!, phase: 'over', hearts: 0, foe: null, elite: false, shelf: [], playing: false });
    }, 'btn warn');
    return b;
  }
}

/** A piece of gear as it lies in the shop. */
const gearFace = (id: GearId): HTMLElement[] => [gearIcon(id), el('b', 'rn-name', Gears[id].name), el('span', 'rn-text', Gears[id].text)];
/** What he wears, small: an empty place too. */
const wears = (run: Run, p: PlayerSetup): HTMLElement => {
  const box = el('span', 'rn-wears');
  for (const where of GEAR_PLACES) {
    const id = outfitOf(run, p)[where];
    box.append(id ? gearIcon(id) : el('i'));
  }
  return box;
};
/** How a condition is coloured: fresh, tired or spent. */
const levelClass = (condition: number): string => (condition >= Condition.tired ? '' : condition >= Condition.spent ? 'low' : 'out');
/** One clause of a contract: what it is for, and what it says. */
const line = (clause: Clause, text: string): HTMLElement => {
  const p = el('span', `sp-clause ${clause}`);
  p.append(el('small', '', clause === 'money' ? tr('코인', 'COINS') : tr('전력', 'TEAM')), text);
  return p;
};
