import type { IEventSubscriber } from '../domain/events/EventBus';
import { otherSide, type TeamSide } from '../domain/models/Types';
import { PerkTuning } from '../domain/rules/Perks';
import { tr } from '../i18n/Language';

/** What makes a goal worth more. Each one multiplies its price. */
export type StyleId = 'oneTwo' | 'nonStop' | 'longShot' | 'trick' | 'counter' | 'aerial' | 'chase' | 'late';

export const Styles: Readonly<Record<StyleId, { readonly name: string; readonly times: number }>> = {
  oneTwo: { name: tr('2대1', 'One-two'), times: 2 },
  nonStop: { name: tr('논스톱', 'First time'), times: 1.5 },
  longShot: { name: tr('중거리', 'Long range'), times: 1.5 },
  trick: { name: tr('개인기', 'Trick'), times: 1.5 },
  counter: { name: tr('역습', 'Counter'), times: 1.5 },
  aerial: { name: tr('공중전', 'In the air'), times: 1.5 },
  chase: { name: tr('추격골', 'Chasing'), times: 1.5 },
  late: { name: tr('극장골', 'Late drama'), times: 1.5 },
};

export const GoalPay = { goal: 100, pass: 10, passesMost: 10, ownGoal: 50 } as const;

/** How long after it happened something still counts for a goal (s). */
const LASTS = { oneTwo: 6, trick: 4, counter: 7, aerial: 1.5, shot: 3 } as const;

/** Changes to the prices, from sponsors and the plan. */
export interface PayRules {
  /** Added to `GoalPay.goal`, after everything else: nothing multiplies it. */
  readonly perGoal: number;
  /** Added to `GoalPay.pass`. */
  readonly perPass: number;
  /** Added to a style's multiplier. */
  readonly plus: Readonly<Partial<Record<StyleId, number>>>;
  /** × everything. */
  readonly all: number;
  /** × everything again, by who scores. */
  readonly by?: Readonly<Partial<Record<number, number>>>;
}
export const PLAIN_RULES: PayRules = { perGoal: 0, perPass: 0, plus: {}, all: 1 };

export interface Tally {
  readonly base: number;
  readonly passes: number;
  readonly fromPasses: number;
  readonly styles: ReadonlyArray<{ readonly id: StyleId; readonly times: number }>;
  readonly all: number;
  /** What the main sponsor adds for any goal. */
  readonly extra: number;
  readonly total: number;
}

const tallyOf = (passes: number, styles: readonly StyleId[], rules: PayRules, scorer: number | null = null): Tally => {
  const all = rules.all * ((scorer !== null ? rules.by?.[scorer] : undefined) ?? 1);
  const counted = Math.min(passes, GoalPay.passesMost);
  const fromPasses = counted * (GoalPay.pass + rules.perPass);
  const list = styles.map((id) => ({ id, times: Styles[id].times + (rules.plus[id] ?? 0) }));
  const total = list.reduce((x, s) => x * s.times, GoalPay.goal + fromPasses) * all;
  return { base: GoalPay.goal, passes: counted, fromPasses, styles: list, all, extra: rules.perGoal, total: Math.round(total / 5) * 5 + rules.perGoal };
};

export interface JudgeClock {
  readonly score: Readonly<Record<TeamSide, number>>;
  readonly half: number;
  /** Seconds left in this half. */
  readonly left: number;
}

/**
 * Prices every goal of the user's side by how it came about: the passes before it and what was
 * special about it. The match itself does not know about it.
 */
export class StyleJudge {
  earned = 0;
  readonly tallies: Tally[] = [];
  private passes = 0;
  private readonly at = new Map<StyleId, number>();
  private lastPass: { from: number; to: number; at: number } | null = null;
  private shot: { at: number; styles: StyleId[] } | null = null;

  constructor(
    events: IEventSubscriber,
    private readonly side: TeamSide,
    private readonly sideOf: (id: number) => TeamSide,
    private readonly now: () => number,
    private readonly clock: () => JudgeClock,
    private readonly rules: PayRules = PLAIN_RULES,
    private readonly onTally: (t: Tally) => void = () => undefined,
  ) {
    const mine = (id: number): boolean => this.sideOf(id) === this.side;
    events.on('PassCompleted', (e) => {
      if (!mine(e.fromId)) return;
      this.passes++;
      const back = this.lastPass;
      if (back && back.from === e.toId && back.to === e.fromId && this.now() - back.at < PerkTuning.oneTwoWindow) this.at.set('oneTwo', this.now());
      this.lastPass = { from: e.fromId, to: e.toId, at: this.now() };
    });
    events.on('PossessionChanged', (e) => {
      // Theirs now: whatever was built up is gone.
      if (e.side === otherSide(this.side) && (e.state === 'controlled' || e.state === 'gkHeld')) this.clear();
    });
    events.on('BallOutOfPlay', () => this.clear());
    events.on('TackleWon', (e) => {
      if (mine(e.tacklerId)) this.at.set('counter', this.now());
    });
    events.on('ShotSaved', (e) => {
      if (mine(e.goalkeeperId)) this.at.set('counter', this.now());
    });
    events.on('TechniqueUsed', (e) => {
      if (!mine(e.playerId)) return;
      if (e.technique === 'volley' || e.technique === 'header' || e.technique === 'sideVolley' || e.technique === 'overhead') this.at.set('aerial', this.now());
      else if (TRICKS.has(e.technique)) this.at.set('trick', this.now());
    });
    events.on('BallKicked', (e) => {
      if (!e.shot || !mine(e.playerId)) return;
      const styles: StyleId[] = [];
      if (e.shot.firstTime) styles.push('nonStop');
      if (e.shot.distance > PerkTuning.longShotFrom) styles.push('longShot');
      // What counted when he struck it counts for the goal.
      this.shot = { at: this.now(), styles: [...this.running(), ...styles] };
    });
    events.on('GoalScored', (e) => {
      if (e.scoringSide === this.side) {
        const before = e.score[this.side] - 1;
        const styles = new Set<StyleId>(this.shot && this.now() - this.shot.at < LASTS.shot ? this.shot.styles : this.running());
        if (before < e.score[otherSide(this.side)]) styles.add('chase');
        if (this.late()) styles.add('late');
        const t: Tally = e.ownGoal
          ? { base: GoalPay.ownGoal, passes: 0, fromPasses: 0, styles: [], all: 1, extra: 0, total: GoalPay.ownGoal }
          : tallyOf(this.passes, (Object.keys(Styles) as StyleId[]).filter((id) => styles.has(id)), this.rules, e.scorerId);
        this.tallies.push(t);
        this.earned += t.total;
        this.onTally(t);
      }
      this.clear();
    });
  }

  /** What a goal would pay right now, or null when there is nothing to show for it yet. */
  get prospect(): Tally | null {
    const styles = this.running();
    if (this.passes < 2 && styles.length === 0) return null;
    return tallyOf(this.passes, styles, this.rules);
  }

  private late(): boolean {
    const c = this.clock();
    return c.half > 2 || (c.half === 2 && c.left < PerkTuning.lateHeroSeconds);
  }

  private running(): StyleId[] {
    const on = (id: 'oneTwo' | 'trick' | 'counter' | 'aerial'): boolean => this.now() - (this.at.get(id) ?? -99) < LASTS[id];
    return (['oneTwo', 'trick', 'counter', 'aerial'] as const).filter(on);
  }

  private clear(): void {
    this.passes = 0;
    this.at.clear();
    this.lastPass = null;
    this.shot = null;
  }
}

const TRICKS: ReadonlySet<string> = new Set(['stepOver', 'dragBack', 'sideStep', 'burst', 'fakeShot', 'elastico', 'roulette', 'bodyFeint', 'rainbow', 'sombrero', 'nutmeg', 'rabona']);
