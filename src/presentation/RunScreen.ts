import { Difficulty } from '../config/DifficultyConfig';
import { StreetPool, PlayerPool, cardOf } from '../application/PlayerPool';
import {
  BENCH, BossTraits, buy, cardByOrigin, cardRating, chooseCaptain, colourExtra, COIN_RELICS, coloursWith, Condition, conditionOf, goOn, HEARTS, keepFive, leaveShop, levelOf, mustRest, newRun, opponentAt, placesFor, PLAY_RELICS, Plans, priceOf, Relics, respin,
  restock, restockPrice, settle, squadOf, stageAt, STAGES, swap, tierOf, tiredBy, UPGRADE, upgradePrice, type PlanId, type RelicId, type Run, type RunRecord,
} from '../application/Run';
import { teamColours } from '../application/TeamColour';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import { FormationList } from '../domain/models/Formation';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import { RoleLabels } from '../domain/models/Types';
import { PLAY_STYLE_NAMES } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { colourChips } from './ColourChips';
import { button, el, hex } from './dom';
import { portraitImg } from './Portrait';
import { btn, header, kit, Screen } from './Screens';

export type RunSound = 'tick' | 'card' | 'coin' | 'lucky';

export interface RunContext {
  readonly load: () => Run | null;
  readonly save: (run: Run | null) => void;
  readonly record: () => RunRecord;
  readonly play: (index: number, plan: PlanId) => void;
  readonly sound: (kind: RunSound, intensity: number) => void;
  readonly onBack: () => void;
}

const TIER_NAMES = { bronze: tr('브론즈', 'BRONZE'), silver: tr('실버', 'SILVER'), gold: tr('골드', 'GOLD') } as const;
const OUTFIELD: ReadonlyArray<keyof AttributeValues> = ['pac', 'sho', 'pas', 'dri', 'def'];
const KEEPER: ReadonlyArray<keyof AttributeValues> = ['ref', 'han', 'pos', 'pas'];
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
  private foe: number | null = null;
  private plan: PlanId | null = null;
  /** The first of two players about to change places. */
  private moving: number | null = null;
  /** Something bought that needs a player first. */
  private pending: number | null = null;
  private quitArmed = false;
  private shownCoins = 0;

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
    this.spinning = false;
    this.foe = this.plan = this.moving = this.pending = null;
    this.quitArmed = false;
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
    this.body.replaceChildren(...parts);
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
    for (const [head, text] of [
      [tr('뽑기', 'THE DRAW'), tr('레버를 당겨 첫 다섯 명을 뽑습니다. 마음에 드는 자리는 고정하고 두 번 더 돌릴 수 있습니다.', 'Pull the lever for your first five. Hold the ones you like and spin the rest twice more.')],
      [tr('골이 곧 돈', 'GOALS ARE MONEY'), tr('패스를 많이 잇고 2대1, 논스톱, 역습으로 넣을수록 골 하나가 비싸집니다. 코인으로 선수, 강화, 유물을 삽니다.', 'More passes, a one-two, a first-time finish, a counter: the better the goal, the more it pays. Coins buy players, upgrades and relics.')],
      [tr('컨디션', 'CONDITION'), tr('뛴 만큼 지치고, 벤치에서 쉬면 회복합니다. 아무리 좋은 선수도 계속 뛸 수는 없습니다.', 'Players tire by how much they run and recover on the bench. Not even the best can play every match.')],
      [tr('하트 세 개', 'THREE HEARTS'), tr('지면 하나를 잃고, 다 잃으면 처음부터입니다. 경기 중간에 나가도 패배로 칩니다.', 'A defeat costs one, and without hearts it is over. Walking out counts as a defeat.')],
    ] as const) {
      const li = el('li');
      li.append(el('b', '', head), el('span', '', text));
      rules.append(li);
    }
    const r = this.ctx.record();
    panel.append(rules, el('p', 'rn-record', r.runs > 0 ? tr(`지금까지 ${r.runs}번 도전 · 최고 ${r.best}승 · 완주 ${r.cleared}번`, `${r.runs} runs so far · best ${r.best} wins · cleared ${r.cleared}`) : tr('아직 도전한 적이 없습니다.', 'No runs yet.')));
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('레버 당기기 ▶', 'PULL THE LEVER ▶'), () => this.pull(), 'btn go'));
    return [panel, acts];
  }

  private pull(): void {
    this.forget();
    this.ctx.save(newRun(Math.floor(Math.random() * 0x7fffffff)));
    this.spin(new Set());
  }

  /** Shows the machine with every reel not in `still` turning until it stops on the player drawn. */
  private spin(still: ReadonlySet<number>): void {
    this.spinning = !calm();
    this.show(true);
    if (!this.spinning) return;
    const reels = [...this.root.querySelectorAll<HTMLElement>('.rn-reel')];
    const turning = reels.filter((_, i) => !still.has(i));
    const run = this.ctx.load()!;
    turning.forEach((reel, n) => {
      const strip = reel.querySelector<HTMLElement>('.rn-strip')!;
      const seconds = 0.9 + n * 0.32;
      reel.classList.add('turning');
      strip.style.transition = 'none';
      strip.style.transform = `translateY(-${((strip.childElementCount - 1) / strip.childElementCount) * 100}%)`;
      void strip.offsetHeight;
      strip.style.transition = `transform ${seconds}s cubic-bezier(0.16, 0.84, 0.3, 1.04)`;
      strip.style.transform = 'translateY(0)';
      for (let k = 0; k < 7 + n * 2; k++) window.setTimeout(() => reel.isConnected && this.ctx.sound('tick', 0.5), (seconds * 1000 * k * k) / (7 + n * 2) ** 2);
      window.setTimeout(() => {
        if (!reel.isConnected) return;
        reel.classList.remove('turning');
        reel.classList.add('landed');
        const lucky = !cardOf(run.team.players[reels.indexOf(reel)]!)?.player.origin?.startsWith('DNG');
        this.ctx.sound(lucky ? 'lucky' : 'card', 0.8);
        if (n < turning.length - 1) return;
        this.spinning = false;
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
        el('b', '', p.name),
        el('span', 'rn-role', `${RoleLabels[p.role]} · ${cardRating(p)}`),
        el('small', '', street ? tr('동네 선수', 'Local') : card?.season ? `${card.club.name} ${card.season}` : (card?.club.name ?? '')),
      );
      const hold = btn(this.held.has(i) ? tr('고정됨', 'HELD') : tr('고정', 'HOLD'), () => {
        if (this.held.has(i)) this.held.delete(i);
        else this.held.add(i);
        this.ctx.sound('tick', 1);
        this.show(false);
      }, 'btn rn-hold');
      hold.setAttribute('aria-pressed', String(this.held.has(i)));
      hold.disabled = this.spinning || run.spins <= 0;
      if (run.spins <= 0) hold.dataset.off = 'yes';
      reel.append(window_, text, hold);
      machine.append(reel);
    });
    const acts = el('div', 'su-acts rn-draw');
    const again = btn(tr(`다시 돌리기 (${run.spins})`, `SPIN AGAIN (${run.spins})`), () => {
      const still = new Set(this.held);
      this.ctx.save(respin(run, still));
      this.held = still;
      this.spin(still);
    });
    const none = run.spins <= 0 || this.held.size >= 5;
    if (none) again.dataset.off = 'yes';
    again.disabled = this.spinning || none;
    const go = btn(tr('이 다섯으로 ▶', 'THESE FIVE ▶'), () => this.go(keepFive(this.ctx.load()!)), 'btn go');
    go.disabled = this.spinning;
    acts.append(again, go);
    return [el('p', 'ca-intro', run.spins > 0 ? tr('남기고 싶은 자리를 고정하고 나머지를 다시 돌리세요. 가끔 진짜 카드가 터집니다.', 'Hold the ones you want to keep and spin the others. Now and then a real card turns up.') : tr('더 돌릴 수 없습니다. 이 다섯 명과 시작합니다.', 'No spins left: these are your five.')), machine, acts, colourChips(run.team.players)];
  }

  private captain(run: Run): HTMLElement[] {
    const list = el('div', 'rn-offers');
    run.offers.forEach((o, i) => {
      if (o.kind === 'card') list.append(this.card(o.origin, run, null, () => this.go(chooseCaptain(run, i))));
    });
    return [el('p', 'ca-intro', tr('주장을 고르세요. 그 자리에 있던 선수는 벤치로 갑니다. 주장과 같은 클럽이나 나라 선수를 모으면 팀컬러가 켜집니다.', 'Choose your captain. Whoever had his position goes to the bench. Team-mates of his club or country will light up a team colour.')), list];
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

  /** Everybody you have, with how fresh they are. `pick`: who can be chosen, and what then happens. */
  private squad(run: Run, title: string, pick: (place: number) => { readonly note?: string; readonly run: () => void } | null): HTMLElement {
    const panel = el('section', 'rn-squad panel');
    const head = el('div', 'su-heading');
    head.append(kit(run.team), el('span', 'tname', title), el('span', 'rn-count', tr(`${squadOf(run).length}명 (최대 ${5 + BENCH}명)`, `${squadOf(run).length} players (${5 + BENCH} at most)`)));
    panel.append(head);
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
          el('span', 'rn-role', `${RoleLabels[p.role]} ${cardRating(p)}${level > 0 ? ` +${level}` : ''}`),
          bar,
          el('small', less > 0 ? 'low' : '', choice?.note ?? (condition < Condition.spent ? tr('탈진', 'Spent') : less > 0 ? tr(`${condition}% · 능력 -${less}`, `${condition}% · -${less}`) : `${condition}%`)),
        );
        list.append(b);
      });
      panel.append(el('h4', '', label), list);
    };
    row(tr('주전', 'STARTING FIVE'), 0, run.team.players);
    if (run.bench.length > 0) row(tr(`벤치 · 쉬면 한 경기에 +${Condition.rest}`, `BENCH · a match off gives +${Condition.rest}`), 5, run.bench);
    panel.append(colourChips(run.team.players, colourExtra(run)));
    return panel;
  }

  private route(run: Run): HTMLElement[] {
    const stage = stageAt(run.stage);
    const last = run.stage === STAGES.length - 1;
    const intro = el('p', 'ca-intro', `${run.walkedOut ? tr('중간에 나온 경기는 패배로 칩니다. ', 'The match you left counts as a defeat. ') : ''}${last ? tr('마지막 보스입니다. 상대를 고르고, 작전을 고르고, 누구를 쉬게 할지 정하세요.', 'The last boss. Choose him, choose a plan, and decide who rests.') : stage.boss ? tr('보스전입니다. 두 보스의 특징을 비교하고 작전을 고르세요. 이기면 하트 하나를 되찾습니다.', 'A boss match. Compare what the two are known for and choose a plan. A win gives back a heart.') : tr('상대를 고르고, 작전을 고르고, 누구를 쉬게 할지 정하세요.', 'Choose an opponent, choose a plan, and decide who rests.')}`);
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
      title.append(kit(o.team), el('span', 'tname', o.season ? `${o.team.name} ${o.season}` : o.team.name), el('span', 'tag', o.boss ? tr('보스', 'BOSS') : o.elite ? tr('강적', 'ELITE') : tr('일반', 'NORMAL')));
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
        box.append(el('b', '', `★ ${trait.name}`), el('span', '', trait.text), el('small', '', tr(`공략: ${trait.tip}`, `Tip: ${trait.tip}`)));
        c.append(box);
      }
      const terms = [Difficulty[o.difficulty].name, o.session === 'day' ? tr('낮', 'Day') : tr('밤', 'Night'), o.weather === 'rain' ? tr('비', 'Rain') : tr('맑음', 'Clear')];
      c.append(el('p', 'ca-terms', terms.join(' · ')));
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

    const board = this.squad(run, tr('누가 뛰고 누가 쉴까요?', 'Who plays, who rests?'), (place) => ({
      run: () => {
        if (this.moving === null) this.moving = place;
        else {
          const next = swap(run, this.moving, place);
          this.moving = null;
          if (next !== run) return this.stay(next);
        }
        this.show(false);
      },
    }));
    const shapes = el('div', 'seg rn-shapes');
    for (const f of FormationList) {
      const b = button(f.label, () => this.stay({ ...run, team: { ...run.team, formationId: f.id } }), '');
      b.setAttribute('aria-pressed', String(f.id === run.team.formationId));
      shapes.append(b);
    }
    board.append(el('p', 'rn-hint', this.moving === null ? tr('두 선수를 차례로 누르면 자리를 바꿉니다.', 'Press two players in turn to swap them.') : tr('바꿀 선수를 누르세요.', 'Now the one to swap with.')), shapes);

    const spent = mustRest(run);
    const missing = this.foe === null && this.plan === null ? tr('상대와 작전을 고르세요.', 'Choose an opponent and a plan.') : this.foe === null ? tr('상대를 고르세요.', 'Choose an opponent.') : this.plan === null ? tr('작전을 고르세요.', 'Choose a plan.') : '';
    const foot = el('footer', 'ed-foot ca-foot');
    const acts = el('div', 'su-acts ca-acts');
    const say = spent.length > 0 ? tr(`${run.team.players[spent[0]!]!.name} 선수는 탈진했습니다. 벤치와 바꾸세요.`, `${run.team.players[spent[0]!]!.name} is spent: bring somebody on.`) : missing;
    const go = btn('KICK OFF ▶', () => this.ctx.play(this.foe!, this.plan!), 'btn go');
    go.disabled = say !== '';
    acts.append(this.quit(), go);
    foot.append(el('div', 'ed-msg warn', say), acts);
    return [this.status(run), intro, list, el('h3', 'rn-h', tr('이번 경기 작전', 'THE PLAN FOR THIS MATCH')), plans, board, foot];
  }

  private card(origin: string, run: Run, price: number | null, onPick: () => void): HTMLButtonElement {
    const c = cardByOrigin(origin);
    const tier = tierOf(origin);
    const b = button('', onPick, `rn-card ${tier}`);
    const from = el('span', 'pp-from');
    const dot = el('i');
    dot.style.background = hex(c.club.kit.primary);
    from.append(dot, c.season ? `${c.club.name} ${c.season}` : c.club.name);
    const style = c.player.playStyle && c.player.playStyle !== 'custom' ? PLAY_STYLE_NAMES[c.player.playStyle] : '';
    const top = el('span', 'rn-top');
    top.append(el('b', 'rn-ovr', String(cardRating(c.player))), el('span', 'rn-tier', TIER_NAMES[tier]));
    const stats = el('div', 'pp-stats');
    for (const key of c.player.role === 'GK' ? KEEPER : OUTFIELD) {
      const s = el('span');
      s.append(el('small', '', key.toUpperCase()), el('b', '', String(c.player.attributes[key])));
      stats.append(s);
    }
    b.append(top, portraitImg(c.club, c.player), el('b', 'rn-name', c.player.name), from, el('span', 'rn-role', `${RoleLabels[c.player.role]} · ${style}`), stats);
    // What he would light up or strengthen, in the place where he does it best.
    const now = new Map(teamColours(run.team.players, colourExtra(run)).map((x) => [`${x.kind}${x.id}`, x.bonus]));
    const gain = coloursWith(run, origin).filter((x) => x.kind !== 'complete' && x.bonus > (now.get(`${x.kind}${x.id}`) ?? 0));
    if (gain.length > 0) b.append(el('span', 'rn-link', tr(`팀컬러 ${gain.map((x) => `${x.name} +${x.bonus}`).join(', ')}`, `Team colour ${gain.map((x) => `${x.name} +${x.bonus}`).join(', ')}`)));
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
          : o.kind === 'heart' ? ['♥', tr('하트', 'Heart'), tr('회복', 'RECOVERY'), tr('하트 하나를 되찾습니다.', 'Get one heart back.')] as const
          : o.kind === 'physio' ? ['✚', tr('집중 치료', 'Treatment'), tr('컨디션', 'CONDITION'), tr(`선수 한 명의 컨디션 +${Condition.physio}. 여러 번 살 수 있습니다.`, `One player: condition +${Condition.physio}. Can be bought again.`)] as const
          : ['▲', tr('선수 강화', 'Upgrade'), tr('강화', 'UPGRADE'), tr(`선수 한 명의 주요 능력치 +${UPGRADE.points}. 한 명당 세 번까지.`, `One player: main ratings +${UPGRADE.points}. Three times each at most.`)] as const;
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
    if (shown.length === 0) line.textContent = tr('이번 경기에서는 번 코인이 없습니다.', 'That match brought no coins.');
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
      o.kind === 'card' ? [tr('누구를 내보낼까요?', 'Who leaves?'), tr(`벤치가 꽉 찼습니다. ${cardByOrigin(o.origin).player.name} 대신 한 명이 떠나고, 강화한 능력치도 함께 떠납니다.`, `The bench is full. One player leaves for ${cardByOrigin(o.origin).player.name}, and his upgrades go with him.`)]
      : o.kind === 'physio' ? [tr('누구를 치료할까요?', 'Whom to treat?'), tr(`컨디션이 ${Condition.physio} 오릅니다.`, `Condition goes up by ${Condition.physio}.`)]
      : [tr('누구를 강화할까요?', 'Whom to upgrade?'), tr(`주요 능력치가 모두 ${UPGRADE.points}씩 오릅니다. 단계가 오를수록 비싸집니다.`, `All main ratings go up by ${UPGRADE.points}. Every further step costs more.`)];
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
      el('p', '', won ? tr('여기서 끝내도 완주입니다. 더 가면 모든 상대가 보스의 특징을 달고 나옵니다.', 'You have cleared the run. Go on, and every opponent will have a boss speciality.') : tr('하트를 모두 잃었습니다. 다음 판에는 다른 선수가 나옵니다.', 'No hearts left. Next time other players will turn up.')),
      faces, colourChips(run.team.players, colourExtra(run)),
      el('p', 'ca-record', tr(`${r.runs}번 도전 · 최고 ${r.best}승 · 완주 ${r.cleared}번`, `${r.runs} runs · best ${r.best} wins · cleared ${r.cleared}`)),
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
