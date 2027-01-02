import { CORE_TACTICS, type CoreTacticId } from '../domain/models/CoreTactic';
import type { PlayerRole } from '../domain/models/Types';
import type { PlayerSetup } from '../domain/models/TeamSetup';
import type { Showing } from './Growth';
import { Styles, type StyleId } from './StyleJudge';

/**
 * What a rogue run is remembered by: every match, how the goals were made, and what each player
 * did for the team, also those who have left. Only what really happened is written down.
 */

/** One player over the whole run. */
export interface PlayerLine {
  readonly name: string;
  readonly origin: string;
  readonly role: PlayerRole;
  readonly matches: number;
  readonly goals: number;
  readonly assists: number;
  readonly shots: number;
  readonly passes: number;
  readonly passesCompleted: number;
  readonly tackles: number;
  readonly saves: number;
  /** All his match ratings added up, in tenths. */
  readonly rating: number;
}

export interface MatchLine {
  /** Which side it was (`sideOf`). */
  readonly foe: string;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly boss: boolean;
  readonly elite: boolean;
  /** Left before the end. */
  readonly walkedOut: boolean;
  /** What the team was about (null: played before there were core tactics). */
  readonly tactic: CoreTacticId | null;
}

export interface RunLog {
  readonly matches: readonly MatchLine[];
  /** How the goals were made; one goal can count for several styles. */
  readonly styles: Readonly<Partial<Record<StyleId, number>>>;
  readonly players: readonly PlayerLine[];
}
export const NO_LOG: RunLog = { matches: [], styles: {}, players: [] };

/** The match as the pitch saw it: the five in the team's order, and the styles of every goal. */
export interface MatchReport {
  readonly showings: readonly Showing[];
  readonly styles: readonly StyleId[];
}
export const NO_REPORT: MatchReport = { showings: [], styles: [] };

const COUNTS = ['matches', 'goals', 'assists', 'shots', 'passes', 'passesCompleted', 'tackles', 'saves', 'rating'] as const;

const sameMan = (l: PlayerLine, p: PlayerSetup): boolean => l.name === p.name && l.origin === (p.origin ?? '');

export const logMatch = (log: RunLog, match: MatchLine, five: readonly PlayerSetup[], report: MatchReport): RunLog => {
  const styles: Partial<Record<StyleId, number>> = { ...log.styles };
  for (const id of report.styles) styles[id] = (styles[id] ?? 0) + 1;
  const players = [...log.players];
  report.showings.forEach(({ stats, rating }, i) => {
    const p = five[i];
    if (!p) return;
    const at = players.findIndex((l) => sameMan(l, p));
    const was: PlayerLine = players[at] ?? { name: p.name, origin: p.origin ?? '', role: p.role, matches: 0, goals: 0, assists: 0, shots: 0, passes: 0, passesCompleted: 0, tackles: 0, saves: 0, rating: 0 };
    const now: PlayerLine = {
      ...was, role: p.role, matches: was.matches + 1, goals: was.goals + stats.goals, assists: was.assists + stats.assists, shots: was.shots + stats.shots,
      passes: was.passes + stats.passes, passesCompleted: was.passesCompleted + stats.passesCompleted, tackles: was.tackles + stats.tackles, saves: was.saves + stats.saves,
      rating: was.rating + Math.round(rating * 10),
    };
    if (at < 0) players.push(now);
    else players[at] = now;
  });
  return { matches: [...log.matches, match], styles, players };
};

export const lineOf = (log: RunLog, p: PlayerSetup): PlayerLine | null => log.players.find((l) => sameMan(l, p)) ?? null;
/** His average match rating. */
export const averageOf = (l: PlayerLine): number => (l.matches > 0 ? l.rating / l.matches / 10 : 0);

/** Whoever played best over the run: the highest average among those with at least half of the matches. */
export const bestOf = (log: RunLog): PlayerLine | null => {
  const most = Math.max(0, ...log.players.map((l) => l.matches));
  return log.players.filter((l) => l.matches * 2 >= most && l.matches > 0).reduce<PlayerLine | null>((a, l) => (a && averageOf(a) >= averageOf(l) ? a : l), null);
};

/** The styles of the goals, the most frequent first. */
export const stylesOf = (log: RunLog): ReadonlyArray<readonly [StyleId, number]> =>
  (Object.entries(log.styles) as Array<[StyleId, number]>).sort((a, b) => b[1] - a[1]);

// ---------------------------------------------------------------------------
// The runs before this one
// ---------------------------------------------------------------------------

/** A run that is over. */
export interface PastRun {
  readonly seed: number;
  /** When it ended (ms since 1970). */
  readonly at: number;
  /** Opponents beaten. */
  readonly stage: number;
  readonly cleared: boolean;
  /** Who led them, by name. */
  readonly captain: string;
  readonly log: RunLog;
}
/** Runs kept one by one. */
export const KEPT_RUNS = 20;

/** The newest first. A run that went on after it was won is still one run. */
export const remember = (past: readonly PastRun[], run: PastRun): readonly PastRun[] => [run, ...past.filter((p) => p.seed !== run.seed)].slice(0, KEPT_RUNS);

// ---------------------------------------------------------------------------
// Reading what was stored
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max = 1e6): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 40) : '');
const ROLES: readonly PlayerRole[] = ['GK', 'FIX', 'ALA_L', 'ALA_R', 'PIV'];
const list = (v: unknown, most: number): Record<string, unknown>[] => (Array.isArray(v) ? v : []).filter(isRecord).slice(0, most);

export const readLog = (raw: unknown): RunLog => {
  if (!isRecord(raw)) return NO_LOG;
  const stored = isRecord(raw.styles) ? raw.styles : {};
  return {
    matches: list(raw.matches, 999).map((m) => ({ foe: text(m.foe), goalsFor: count(m.goalsFor, 999), goalsAgainst: count(m.goalsAgainst, 999), boss: m.boss === true, elite: m.elite === true, walkedOut: m.walkedOut === true, tactic: CORE_TACTICS.includes(m.tactic as CoreTacticId) ? (m.tactic as CoreTacticId) : null })),
    styles: Object.fromEntries((Object.keys(Styles) as StyleId[]).map((id) => [id, count(stored[id])] as const).filter(([, n]) => n > 0)),
    players: list(raw.players, 200).filter((p) => ROLES.includes(p.role as PlayerRole) && text(p.name) !== '').map((p) => ({
      name: text(p.name), origin: text(p.origin), role: p.role as PlayerRole,
      ...(Object.fromEntries(COUNTS.map((k) => [k, count(p[k])])) as Record<(typeof COUNTS)[number], number>),
    })),
  };
};

export const readPast = (raw: unknown): readonly PastRun[] =>
  list(raw, KEPT_RUNS).map((r) => ({ seed: count(r.seed, 0xffffffff), at: count(r.at, 8e15), stage: count(r.stage, 999), cleared: r.cleared === true, captain: text(r.captain), log: readLog(r.log) }));
