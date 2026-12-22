import { GameplayConfig } from '../../config/GameplayConfig';
import type { MatchPhase, RestartType } from '../models/MatchSnapshot';
import { otherSide, type TeamSide } from '../models/Types';

export interface GoalRecord {
  readonly side: TeamSide;
  readonly scorerId: number | null;
  readonly scorerName: string;
  readonly ownGoal: boolean;
  readonly half: 1 | 2;
  readonly minute: number;
}

export interface RestartInfo {
  readonly type: RestartType;
  readonly side: TeamSide;
  readonly spotX: number;
  readonly spotZ: number;
  /** A free kick from the second penalty mark: no wall, only the keeper defends (accumulated fouls). */
  readonly tenMetre?: boolean;
}

export type MatchTransition = 'goalCelebrationOver' | 'halfTimeReached' | 'secondHalfStart' | 'fullTimeReached';

/** The timing values the match state machine needs (adjustable match length). */
export interface MatchTiming {
  readonly halfDurationSeconds: number;
  readonly displayMinutesPerHalf: number;
  readonly goalCelebrationTime: number;
  readonly halfTimeDuration: number;
}

const CLOCK_RUNNING_PHASES: ReadonlySet<MatchPhase> = new Set(['inPlay', 'kickIn', 'corner', 'goalClearance']);

/**
 * Match state machine: score, clock, half and phase. The clock uses simulation time
 * only, so pausing or stalling the browser never advances it.
 */
export class Match {
  private _phase: MatchPhase = 'kickOff';
  private _paused = false;
  private _half: 1 | 2 = 1;
  private clock = 0;
  private phaseTime = 0;
  private readonly _score = { home: 0, away: 0 };
  private readonly _goals: GoalRecord[] = [];
  private _restart: RestartInfo | null = null;
  private firstHalfKickOff: TeamSide;

  constructor(
    private readonly timing: MatchTiming = GameplayConfig.match,
    firstKickOff: TeamSide = 'home',
  ) {
    this.firstHalfKickOff = firstKickOff;
    this.beginKickOff(firstKickOff);
  }

  get phase(): MatchPhase {
    return this._phase;
  }
  get paused(): boolean {
    return this._paused;
  }
  get half(): 1 | 2 {
    return this._half;
  }
  get clockSeconds(): number {
    return this.clock;
  }
  get halfDuration(): number {
    return this.timing.halfDurationSeconds;
  }
  get score(): Readonly<{ home: number; away: number }> {
    return this._score;
  }
  get goals(): readonly GoalRecord[] {
    return this._goals;
  }
  get restart(): RestartInfo | null {
    return this._restart;
  }
  get goalCelebrationTime(): number {
    return this.timing.goalCelebrationTime;
  }

  get timeInPhase(): number {
    return this.phaseTime;
  }

  /** Displayed match minute, scaled from real seconds (e.g. 3 real minutes → 20 match minutes). */
  get displayMinutes(): number {
    const perHalf = this.timing.displayMinutesPerHalf;
    return (this._half - 1) * perHalf + (this.clock / this.timing.halfDurationSeconds) * perHalf;
  }

  get isClockRunning(): boolean {
    return !this._paused && CLOCK_RUNNING_PHASES.has(this._phase);
  }

  get isBallInPlay(): boolean {
    return this._phase === 'inPlay';
  }

  get isRestartPhase(): boolean {
    return this._restart !== null;
  }

  pause(): void {
    if (this._phase !== 'fullTime') this._paused = true;
  }

  resume(): void {
    this._paused = false;
  }

  beginKickOff(side: TeamSide): void {
    this._phase = 'kickOff';
    this.phaseTime = 0;
    this._restart = { type: 'kickOff', side, spotX: 0, spotZ: 0 };
  }

  /** The restart kick has been taken; the ball is live. */
  startPlay(): void {
    if (this._phase === 'fullTime' || this._phase === 'halfTime' || this._phase === 'goal') return;
    this._phase = 'inPlay';
    this.phaseTime = 0;
    this._restart = null;
  }

  /** Records a goal. Returns false (and changes nothing) unless the ball was live. */
  recordGoal(side: TeamSide, scorerId: number | null, scorerName: string, ownGoal: boolean): boolean {
    if (this._phase !== 'inPlay' || this._paused) return false;
    this._score[side] += 1;
    this._goals.push({ side, scorerId, scorerName, ownGoal, half: this._half, minute: Math.floor(this.displayMinutes) + 1 });
    this._phase = 'goal';
    this.phaseTime = 0;
    this._restart = null;
    return true;
  }

  awardRestart(type: Exclude<RestartType, 'kickOff'>, side: TeamSide, spotX: number, spotZ: number, tenMetre = false): boolean {
    if (this._phase !== 'inPlay') return false;
    this._phase = type;
    this.phaseTime = 0;
    this._restart = tenMetre ? { type, side, spotX, spotZ, tenMetre } : { type, side, spotX, spotZ };
    return true;
  }

  /** Advances clock and phase timers by simulation time. */
  tick(dt: number, waitForPenalty = false): MatchTransition | null {
    if (this._paused) return null;
    this.phaseTime += dt;
    if (CLOCK_RUNNING_PHASES.has(this._phase)) {
      this.clock = Math.min(this.timing.halfDurationSeconds, this.clock + dt);
      if (this.clock >= this.timing.halfDurationSeconds && !waitForPenalty) return this.endHalf();
    }
    if (this._phase === 'goal' && this.phaseTime >= this.timing.goalCelebrationTime) {
      return this.clock >= this.timing.halfDurationSeconds ? this.endHalf() : 'goalCelebrationOver';
    }
    if (this._phase === 'halfTime' && this.phaseTime >= this.timing.halfTimeDuration) {
      this._half = 2;
      this.clock = 0;
      this.beginKickOff(otherSide(this.firstHalfKickOff));
      return 'secondHalfStart';
    }
    return null;
  }

  private endHalf(): MatchTransition {
    this.phaseTime = 0;
    this._restart = null;
    if (this._half === 1) {
      this._phase = 'halfTime';
      return 'halfTimeReached';
    }
    this._phase = 'fullTime';
    return 'fullTimeReached';
  }

  /** Full reset for a rematch. */
  restartMatch(firstKickOff: TeamSide = this.firstHalfKickOff): void {
    this._score.home = 0;
    this._score.away = 0;
    this._goals.length = 0;
    this._half = 1;
    this.clock = 0;
    this._paused = false;
    this.firstHalfKickOff = firstKickOff;
    this.beginKickOff(firstKickOff);
  }
}
