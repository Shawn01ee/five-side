import type { AttributeValues } from '../domain/models/PlayerAttributes';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import type { PlayerMatchStats } from '../domain/rules/PlayerRating';
import { ATTRIBUTE_KEYS, OUTFIELD_ATTRIBUTE_KEYS } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';

export type AttributeKey = keyof AttributeValues;
export type Gains = Readonly<Partial<Record<AttributeKey, number>>>;

export type FocusId = 'shooting' | 'passing' | 'dribbling' | 'defending' | 'fitness' | 'keeping';

/** What a player works on between matches: half of what he gains goes here. */
export const Focuses: Readonly<Record<FocusId, { readonly name: string; readonly keys: readonly AttributeKey[] }>> = {
  shooting: { name: tr('슈팅', 'Shooting'), keys: ['sho', 'cmp', 'wkf'] },
  passing: { name: tr('패스', 'Passing'), keys: ['pas', 'ftc', 'cmp'] },
  dribbling: { name: tr('드리블', 'Dribbling'), keys: ['dri', 'agi', 'ftc'] },
  defending: { name: tr('수비', 'Defending'), keys: ['def', 'rea', 'sta'] },
  fitness: { name: tr('스피드·체력', 'Fitness'), keys: ['pac', 'sta', 'agi'] },
  keeping: { name: tr('골키핑', 'Goalkeeping'), keys: ['ref', 'han', 'pos'] },
};
export const FOCUS_ORDER: readonly FocusId[] = ['shooting', 'passing', 'dribbling', 'defending', 'fitness', 'keeping'];

/** The kinds of training that make sense for him (only a keeper trains goalkeeping). */
export const focusesFor = (p: PlayerSetup): readonly FocusId[] => (p.role === 'GK' ? ['keeping', 'passing', 'defending', 'fitness'] : FOCUS_ORDER.filter((f) => f !== 'keeping'));

const USUAL: Readonly<Record<string, FocusId>> = { finisher: 'shooting', playmaker: 'passing', dribbler: 'dribbling', defender: 'defending', speedster: 'fitness', balanced: 'passing' };

/** What he trains until told otherwise: what he is good at. */
export const usualFocus = (p: PlayerSetup): FocusId => (p.role === 'GK' ? 'keeping' : (USUAL[p.playStyle ?? ''] ?? (p.role === 'FIX' ? 'defending' : p.role === 'PIV' ? 'shooting' : 'passing')));

/** One player's development since he joined. */
export interface PlayerGrowth {
  readonly focus: FocusId;
  /** Parts of a point not yet earned in full, by rating. */
  readonly carry: Gains;
  /** Points gained since he joined, by rating. */
  readonly gained: Gains;
}

export const newGrowth = (p: PlayerSetup): PlayerGrowth => ({ focus: usualFocus(p), carry: {}, gained: {} });

export interface Showing {
  /** His match rating, 3 to 10. */
  readonly rating: number;
  readonly stats: Readonly<PlayerMatchStats>;
}

export const GrowthTuning = {
  /** Rating points an average showing is worth before `room` takes its share. */
  base: 14,
  /** Share that goes to the chosen training; the rest follows what he did in the match. */
  focusShare: 0.5,
  /** A rating this far below 99 grows at full speed; closer to the top it slows down. */
  room: 20,
  max: 99,
} as const;

/** How much each rating was used in the match. Everybody gets a little of everything he needs. */
const used = (p: PlayerSetup, s: Readonly<PlayerMatchStats>): Partial<Record<AttributeKey, number>> => {
  const w: Partial<Record<AttributeKey, number>> = {};
  for (const k of OUTFIELD_ATTRIBUTE_KEYS) w[k] = 0.5;
  const add = (k: AttributeKey, v: number): void => {
    w[k] = (w[k] ?? 0) + v;
  };
  add('sho', s.goals * 1.5 + s.shotsOnTarget * 0.6 + s.shots * 0.2);
  add('cmp', s.goals * 0.8 + s.passesCompleted * 0.04);
  add('pas', s.assists * 1.5 + s.passesCompleted * 0.12);
  add('ftc', s.passesCompleted * 0.05);
  add('def', s.tackles * 0.8);
  add('rea', s.tackles * 0.4 + s.saves * 0.3);
  if (p.role === 'GK') for (const k of ['ref', 'han', 'pos'] as const) add(k, 1 + s.saves * 0.5);
  return w;
};

export interface Grown {
  readonly player: PlayerSetup;
  readonly growth: PlayerGrowth;
  /** Whole points gained from this match. */
  readonly gains: Gains;
}

/** One match later. The lower a rating is, the faster it grows; nothing ever goes down. */
export const grow = (player: PlayerSetup, growth: PlayerGrowth, showing: Showing): Grown => {
  const t = GrowthTuning;
  // 6.0 is an average showing; 9.0 is worth twice as much, 3.0 almost nothing.
  const worth = t.base * Math.max(0.15, 1 + (showing.rating - 6) / 3);
  const points: Partial<Record<AttributeKey, number>> = {};
  const add = (k: AttributeKey, v: number): void => {
    points[k] = (points[k] ?? 0) + v;
  };
  const focus = focusesFor(player).includes(growth.focus) ? growth.focus : usualFocus(player);
  const keys = Focuses[focus].keys;
  for (const k of keys) add(k, (worth * t.focusShare) / keys.length);
  const weights = used(player, showing.stats);
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  for (const [k, w] of Object.entries(weights)) add(k as AttributeKey, (worth * (1 - t.focusShare) * w) / total);

  const attributes = { ...player.attributes } as Record<AttributeKey, number>;
  const carry: Partial<Record<AttributeKey, number>> = { ...growth.carry };
  const gained: Partial<Record<AttributeKey, number>> = { ...growth.gained };
  const gains: Partial<Record<AttributeKey, number>> = {};
  for (const k of ATTRIBUTE_KEYS) {
    if (!points[k]) continue;
    const room = Math.max(0, Math.min(1, (t.max - attributes[k]) / t.room));
    const sum = (carry[k] ?? 0) + points[k]! * room;
    const whole = Math.min(Math.floor(sum), t.max - attributes[k]);
    carry[k] = attributes[k] + whole >= t.max ? 0 : Math.round((sum - whole) * 1000) / 1000;
    if (whole <= 0) continue;
    attributes[k] += whole;
    gains[k] = whole;
    gained[k] = (gained[k] ?? 0) + whole;
  }
  return { player: { ...player, attributes }, growth: { focus, carry, gained }, gains };
};

export const sumOf = (gains: Gains): number => Object.values(gains).reduce((a, b) => a + b, 0);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const readGains = (raw: unknown, max: number, whole: boolean): Gains => {
  const out: Partial<Record<AttributeKey, number>> = {};
  if (isRecord(raw)) {
    for (const k of ATTRIBUTE_KEYS) {
      const v = raw[k];
      if (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= max && (!whole || Number.isInteger(v))) out[k] = v;
    }
  }
  return out;
};

export const readGrowth = (raw: unknown, p: PlayerSetup): PlayerGrowth => {
  if (!isRecord(raw)) return newGrowth(p);
  const focus = FOCUS_ORDER.includes(raw.focus as FocusId) ? (raw.focus as FocusId) : usualFocus(p);
  return { focus, carry: readGains(raw.carry, 1, false), gained: readGains(raw.gained, 98, true) };
};
