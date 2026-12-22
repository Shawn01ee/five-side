import type { PlayerRole } from '../models/Types';

/** What one player did in a match (recorded from domain events by MatchStats). */
export interface PlayerMatchStats {
  goals: number;
  ownGoals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  passes: number;
  passesCompleted: number;
  tackles: number;
  saves: number;
  fouls: number;
  yellow: number;
  red: boolean;
}

export const emptyPlayerStats = (): PlayerMatchStats => ({
  goals: 0,
  ownGoals: 0,
  assists: 0,
  shots: 0,
  shotsOnTarget: 0,
  passes: 0,
  passesCompleted: 0,
  tackles: 0,
  saves: 0,
  fouls: 0,
  yellow: 0,
  red: false,
});

export interface RatingContext {
  readonly role: PlayerRole;
  /** Goals his team scored and conceded, whole match. */
  readonly goalsFor: number;
  readonly goalsAgainst: number;
}

/** Weights of the rating, one place so the screen can explain it. */
export const RatingWeights = {
  base: 6,
  goal: 1.1,
  assist: 0.7,
  ownGoal: -1,
  shotOnTarget: 0.2,
  shotOffTarget: -0.05,
  /** Pass completion: ±0.04 per pass above/below 60 %, only counted from 4 passes, capped. */
  passPar: 0.6,
  passPer: 0.04,
  passCap: 0.6,
  tackle: 0.25,
  tackleCap: 0.75,
  save: 0.3,
  saveCap: 1.5,
  foul: -0.2,
  yellow: -0.5,
  red: -2,
  win: 0.3,
  loss: -0.2,
  /** Goalkeeper and fixo: for each goal conceded after the first. */
  concededGk: -0.3,
  concededFix: -0.15,
  min: 3,
  max: 10,
} as const;

/** A match rating from 3.0 to 10.0 (6.0 is an average showing), one decimal. */
export const ratePlayer = (s: PlayerMatchStats, c: RatingContext): number => {
  const w = RatingWeights;
  let r = w.base;
  r += s.goals * w.goal + s.assists * w.assist + s.ownGoals * w.ownGoal;
  r += s.shotsOnTarget * w.shotOnTarget + (s.shots - s.shotsOnTarget) * w.shotOffTarget;
  if (s.passes >= 4) {
    r += Math.max(-w.passCap, Math.min(w.passCap, (s.passesCompleted - w.passPar * s.passes) * w.passPer));
  }
  r += Math.min(w.tackleCap, s.tackles * w.tackle);
  r += Math.min(w.saveCap, s.saves * w.save);
  r += s.fouls * w.foul + s.yellow * w.yellow + (s.red ? w.red : 0);
  r += c.goalsFor > c.goalsAgainst ? w.win : c.goalsFor < c.goalsAgainst ? w.loss : 0;
  const extra = Math.max(0, c.goalsAgainst - 1);
  if (c.role === 'GK') r += extra * w.concededGk;
  else if (c.role === 'FIX') r += extra * w.concededFix;
  return Math.round(Math.max(w.min, Math.min(w.max, r)) * 10) / 10;
};
