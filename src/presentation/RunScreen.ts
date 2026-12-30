import { Difficulty } from '../config/DifficultyConfig';
import {
  cardByOrigin, cardRating, chooseCaptain, colourExtra, coloursWith, HEARTS, newRun, opponentAt, placesFor, Relics, reroll, settle, STAGES, takeReward, tierOf, type Offer, type Run, type RunRecord,
} from '../application/Run';
import { teamColours } from '../application/TeamColour';
import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { TeamSetup } from '../domain/models/TeamSetup';
import { RoleLabels } from '../domain/models/Types';
import { PLAY_STYLE_NAMES } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { colourChips } from './ColourChips';
import { button, el, hex } from './dom';
import { LineupPicker } from './LineupPicker';
import { portraitImg } from './Portrait';
import { btn, header, kit, Screen } from './Screens';

export interface RunContext {
  readonly load: () => Run | null;
  readonly save: (run: Run | null) => void;
  readonly record: () => RunRecord;
  readonly play: (index: number) => void;
  readonly onBack: () => void;
}

const TIER_NAMES = { bronze: tr('브론즈', 'BRONZE'), silver: tr('실버', 'SILVER'), gold: tr('골드', 'GOLD') } as const;
const OUTFIELD: ReadonlyArray<keyof AttributeValues> = ['pac', 'sho', 'pas', 'dri', 'def'];
const KEEPER: ReadonlyArray<keyof AttributeValues> = ['ref', 'han', 'pos', 'pas'];

/** The roguelike run: choose an opponent, beat him, choose a reward, go on until the hearts run out. */
export class RunScreen extends Screen {
  private readonly body = el('div', 's-body');
  private lineup: LineupPicker | null = null;
  /** The card chosen, while you decide whose place he takes. */
  private placing: number | null = null;
  private quitArmed = false;

  constructor(parent: HTMLElement, private readonly ctx: RunContext) {
    super(parent, 'fe rn-screen');
    this.root.append(el('div', 'fe-shade'), header('ROGUE RUN', () => this.leave()), this.body);
  }

  override open(): void {
    super.open();
    // A match left before the end counts as lost.
    const run = this.ctx.load();
    if (run && run.playing !== null) this.ctx.save(settle(run));
    this.quitArmed = false;
    this.show();
  }

  override key(code: string): boolean {
    if (code !== 'Escape') return false;
    if (this.placing !== null) {
      this.placing = null;
      this.show();
    } else this.leave();
    return true;
  }

  private leave(): void {
    this.keepLineup();
    this.ctx.onBack();
  }

  private keepLineup(): void {
    const run = this.ctx.load();
    if (run && this.lineup && this.lineup.team !== run.team) this.ctx.save({ ...run, team: this.lineup.team });
  }

  private go(run: Run): void {
    this.placing = null;
    this.ctx.save(run);
    this.show();
  }

  private show(): void {
    this.root.scrollTop = 0;
    const run = this.ctx.load();
    this.lineup = null;
    const parts = !run ? this.start() : run.phase === 'captain' ? this.captain(run) : run.phase === 'reward' ? this.reward(run) : run.phase === 'route' ? this.route(run) : this.finish(run);
    this.body.replaceChildren(...parts);
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('button:not([tabindex])')) b.tabIndex = 0;
  }

  // ---------------------------------------------------------------------------

  private start(): HTMLElement[] {
    const panel = el('section', 'rn-start panel');
    const rules = el('ul');
    for (const [head, text] of [
      [tr('일곱 팀', 'SEVEN SIDES'), tr('매번 두 상대 중 하나를 골라 붙습니다. 갈수록 강해지고, 중간중간 보스가 나옵니다.', 'Choose one of two opponents each time. They get stronger, with a boss now and then.')],
      [tr('보상', 'REWARDS'), tr('이기면 셋 중 하나를 고릅니다. 시즌 선수, 유물, 훈련. 같은 클럽이나 나라 선수를 모으면 팀컬러가 켜집니다.', 'Win and take one of three: a player, a relic, training. Players of one club or country light up a team colour.')],
      [tr('하트 세 개', 'THREE HEARTS'), tr('지면 하나를 잃고, 다 잃으면 처음부터입니다. 경기 중간에 나가도 패배로 칩니다. 비기면 잃는 것 없이 다른 상대를 만납니다.', 'A defeat costs one, and without hearts it is over. Walking out counts as a defeat. A draw costs nothing: you meet somebody else.')],
    ] as const) {
      const li = el('li');
      li.append(el('b', '', head), el('span', '', text));
      rules.append(li);
    }
    const r = this.ctx.record();
    panel.append(rules, el('p', 'rn-record', r.runs > 0 ? tr(`지금까지 ${r.runs}번 도전 · 최고 ${r.best}승 · 완주 ${r.cleared}번`, `${r.runs} runs so far · best ${r.best} wins · cleared ${r.cleared}`) : tr('아직 도전한 적이 없습니다.', 'No runs yet.')));
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('도전 시작 ▶', 'START A RUN ▶'), () => this.go(newRun(Math.floor(Math.random() * 0x7fffffff))), 'btn go'));
    return [panel, acts];
  }

  /** Where you are: the seven stages, hearts and relics. */
  private status(run: Run): HTMLElement {
    const bar = el('section', 'rn-status panel');
    const path = el('ol', 'rn-path');
    STAGES.forEach((s, i) => {
      const li = el('li', `${i < run.stage ? 'done' : i === run.stage ? 'now' : ''}${s.boss ? ' boss' : ''}`, i < run.stage ? '✓' : s.boss ? '★' : String(i + 1));
      li.title = `${s.boss ? tr('보스 · ', 'Boss · ') : ''}${Difficulty[s.difficulty].name}`;
      if (i === run.stage) li.setAttribute('aria-current', 'step');
      path.append(li);
    });
    const hearts = el('span', 'rn-hearts');
    hearts.setAttribute('role', 'img');
    hearts.setAttribute('aria-label', tr(`하트 ${run.hearts}개`, `${run.hearts} hearts`));
    for (let i = 0; i < HEARTS; i++) hearts.append(el('i', i < run.hearts ? 'on' : '', '♥'));
    bar.append(path, hearts);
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

  private card(origin: string, run: Run, onPick: () => void): HTMLButtonElement {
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
    const gain = new Map<string, string>();
    for (const place of placesFor(run, origin)) for (const x of coloursWith(run, origin, place)) if (x.bonus > (now.get(`${x.kind}${x.id}`) ?? 0)) gain.set(x.name, `${x.name} +${x.bonus}`);
    if (gain.size > 0) b.append(el('span', 'rn-link', tr(`팀컬러 ${[...gain.values()].join(', ')}`, `Team colour ${[...gain.values()].join(', ')}`)));
    return b;
  }

  private captain(run: Run): HTMLElement[] {
    const list = el('div', 'rn-offers');
    run.offers.forEach((o, i) => {
      if (o.kind === 'card') list.append(this.card(o.origin, run, () => this.go(chooseCaptain(run, i))));
    });
    return [el('p', 'ca-intro', tr('주장을 고르세요. 나머지 넷은 동네 선수로 시작합니다. 주장과 같은 클럽이나 나라 선수를 모으면 팀컬러가 켜집니다.', 'Choose your captain. The other four are local players. Team-mates of his club or country will light up a team colour.')), list];
  }

  private route(run: Run): HTMLElement[] {
    const stage = STAGES[run.stage]!;
    const last = run.stage === STAGES.length - 1;
    const intro = el('p', 'ca-intro', `${run.walkedOut ? tr('중간에 나온 경기는 패배로 칩니다. ', 'The match you left counts as a defeat. ') : ''}${last ? tr('마지막 보스입니다. 이기면 완주입니다.', 'The last boss. Beat him and you have cleared the run.') : stage.boss ? tr('보스전입니다. 상대 능력치가 올라가 있고, 이기면 하트 하나를 되찾고 좋은 보상이 나옵니다.', 'A boss match: the opponent is stronger, and a win gives back a heart and better rewards.') : tr('다음 상대를 고르세요. 강한 상대를 이기면 보상이 좋아집니다.', 'Choose your next opponent. The harder one pays better.')}`);
    const list = el('div', 'rn-foes');
    run.route.forEach((_, i) => {
      const o = opponentAt(run, i);
      const c = el('section', `ca-foe panel${o.elite ? ' elite' : ''}`);
      const title = el('div', 'su-heading');
      title.append(kit(o.team), el('span', 'tname', o.season ? `${o.team.name} ${o.season}` : o.team.name), el('span', 'tag', o.boss ? tr('보스', 'BOSS') : o.elite ? tr('강적', 'ELITE') : tr('일반', 'NORMAL')));
      const faces = el('div', 'ms-faces');
      for (const p of o.team.players) {
        const f = el('div');
        f.append(portraitImg(o.team, p), el('span', '', p.nickname || p.name));
        faces.append(f);
      }
      const terms = [Difficulty[o.difficulty].name, o.session === 'day' ? tr('낮', 'Day') : tr('밤', 'Night'), o.weather === 'rain' ? tr('비', 'Rain') : tr('맑음', 'Clear'), run.stage === STAGES.length - 1 ? tr('마지막 상대', 'The last one') : o.elite ? tr('보상 좋음', 'Better rewards') : tr('보통 보상', 'Normal rewards')];
      const go = btn(tr('이 팀과 붙기 ▶', 'PLAY THEM ▶'), () => {
        this.keepLineup();
        this.ctx.play(i);
      }, 'btn go');
      c.append(title, faces, el('p', 'ca-terms', terms.join(' · ')), go);
      list.append(c);
    });
    return [this.status(run), intro, list, this.squad(run, run.team), this.quit()];
  }

  private squad(run: Run, team: TeamSetup): HTMLElement {
    this.lineup = new LineupPicker(team, colourExtra(run));
    const squad = el('section', 'su-card ca-squad panel');
    const mine = el('div', 'su-heading');
    const captain = team.players.find((p) => p.shirtNumber === run.captain);
    mine.append(kit(team), el('span', 'tname', team.name), el('span', 'tag', captain ? tr(`주장 ${captain.nickname || captain.name}`, `CAPTAIN ${captain.nickname || captain.name}`) : tr('우리 팀', 'YOU')));
    squad.append(mine, this.lineup.root);
    return squad;
  }

  private reward(run: Run): HTMLElement[] {
    if (this.placing !== null) return this.place(run, this.placing);
    const list = el('div', 'rn-offers');
    run.offers.forEach((o, i) => list.append(this.offer(run, o, i)));
    const acts = el('div', 'su-acts');
    const again = btn(tr(`다시 뽑기 (${run.rerolls})`, `REROLL (${run.rerolls})`), () => this.go(reroll(run)));
    again.disabled = run.rerolls <= 0;
    acts.append(again, btn(tr('받지 않기', 'TAKE NOTHING'), () => this.go(takeReward(run, null))));
    return [this.status(run), el('p', 'ca-intro', tr(`${run.stage}번째 승리! 보상을 하나 고르세요.`, `Win number ${run.stage}! Take one reward.`)), list, acts, colourChips(run.team.players, colourExtra(run))];
  }

  private offer(run: Run, o: Offer, i: number): HTMLElement {
    if (o.kind === 'card') {
      return this.card(o.origin, run, () => {
        this.placing = i;
        this.show();
      });
    }
    const [mark, name, text] =
      o.kind === 'relic' ? ['◆', Relics[o.id].name, Relics[o.id].text]
      : o.kind === 'heart' ? ['♥', tr('회복', 'Recovery'), tr('하트 하나를 되찾습니다.', 'Get one heart back.')]
      : ['▲', tr('특별 훈련', 'Special training'), tr('지금 있는 다섯 명 모두 주요 능력치 +3', 'Main ratings +3 for all five of your players')];
    const b = button('', () => this.go(takeReward(run, i)), `rn-card ${o.kind}`);
    b.append(el('span', 'rn-mark', mark), el('b', 'rn-name', name), el('span', 'rn-text', text));
    return b;
  }

  /** Whose place the new man takes, with what it does to the team colours. */
  private place(run: Run, offer: number): HTMLElement[] {
    const o = run.offers[offer] as Extract<Offer, { kind: 'card' }>;
    const card = cardByOrigin(o.origin);
    const list = el('div', 'rn-places');
    for (const index of placesFor(run, o.origin)) {
      const p = run.team.players[index]!;
      const b = button('', () => this.go(takeReward(run, offer, index)), 'rn-place');
      const who = el('div', 'ca-who');
      who.append(el('b', '', p.name), el('small', '', `${RoleLabels[p.role]} · ${cardRating(p)}`));
      const colours = coloursWith(run, o.origin, index).map((x) => `${x.name} +${x.bonus}`).join(' · ') || tr('팀컬러 없음', 'No team colour');
      b.append(portraitImg(run.team, p), who, el('span', 'rn-link', colours));
      list.append(b);
    }
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('다른 보상 보기', 'BACK TO REWARDS'), () => {
      this.placing = null;
      this.show();
    }));
    return [this.status(run), el('p', 'ca-intro', tr(`${card.player.name} 영입! 누가 팀을 떠날까요? 새 선수가 그 자리를 맡습니다.`, `${card.player.name} is in! Who makes way? The new man takes over that position.`)), list, acts];
  }

  private finish(run: Run): HTMLElement[] {
    const won = run.phase === 'won';
    const panel = el('section', 'ca-champion panel');
    const faces = el('div', 'ms-faces');
    for (const p of run.team.players) {
      const f = el('div');
      f.append(portraitImg(run.team, p), el('span', '', p.nickname || p.name));
      faces.append(f);
    }
    const r = this.ctx.record();
    panel.append(
      el('h2', '', won ? tr('일곱 팀 전부 격파!', 'ALL SEVEN BEATEN!') : tr(`${run.stage}승에서 멈췄습니다`, `STOPPED AFTER ${run.stage} WINS`)),
      el('p', '', won ? tr('이 팀으로 끝까지 갔습니다.', 'This team went all the way.') : tr('하트를 모두 잃었습니다. 다음 판에는 다른 카드가 나옵니다.', 'No hearts left. Next time the cards will be different.')),
      faces, colourChips(run.team.players, colourExtra(run)),
      el('p', 'ca-record', tr(`${r.runs}번 도전 · 최고 ${r.best}승 · 완주 ${r.cleared}번`, `${r.runs} runs · best ${r.best} wins · cleared ${r.cleared}`)),
    );
    const acts = el('div', 'su-acts');
    acts.append(btn(tr('새로 도전 ▶', 'NEW RUN ▶'), () => this.go(newRun(Math.floor(Math.random() * 0x7fffffff))), 'btn go'));
    return [this.status(run), panel, acts];
  }

  private quit(): HTMLElement {
    const acts = el('div', 'su-acts');
    const b = btn(tr('도전 포기', 'GIVE UP'), () => {
      if (!this.quitArmed) {
        this.quitArmed = true;
        b.textContent = tr('정말 끝낼까요?', 'END THIS RUN?');
        return;
      }
      this.quitArmed = false;
      this.lineup = null;
      this.go({ ...this.ctx.load()!, phase: 'over', hearts: 0, route: [], playing: null });
    }, 'btn warn');
    acts.append(b);
    return acts;
  }
}
