import { GameplayConfig } from '../../config/GameplayConfig';
import type { MatchPhase, RestartType } from '../models/MatchSnapshot';
import { otherSide, type TeamSide } from '../models/Types';

export interface GoalRecord {
  readonly side: TeamSide;
  readonly scorerId: number | null;
  readonly scorerName: string;
  readonly ownGoal: boolean;
  readonly half: 1 | 2 | 3 | 4;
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

export type MatchTransition =
  | 'goalCelebrationOver'
  | 'halfTimeReached'
  | 'secondHalfStart'
  /** Regulation ended level and the match has extra time: a short break before it. */
  | 'extraTimeReached'
  /** An extra-time half begins (the third or fourth half). */
  | 'extraHalfStart'
  | 'fullTimeReached';

/** The timing values the match state machine needs (adjustable match length). */
export interface MatchTiming {
  readonly halfDurationSeconds: number;
  readonly displayMinutesPerHalf: number;
  readonly goalCelebrationTime: number;
  readonly halfTimeDuration: number;
  /** Seconds in each extra-time half; 0 or omitted: a level match simply ends level. */
  readonly extraHalfDurationSeconds?: number;
  readonly displayMinutesPerExtraHalf?: number;
}

const CLOCK_RUNNING_PHASES: ReadonlySet<MatchPhase> = new Set(['inPlay', 'kickIn', 'corner', 'goalClearance']);

/**
 * Match state machine: score, clock, half and phase. The clock uses simulation time
 * only, so pausing or stalling the browser never advances it.
 */
export class Match {
  private _phase: MatchPhase = 'kickOff';
  private _overTime = false;
  private _paused = false;
  private _half: 1 | 2 | 3 | 4 = 1;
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
  get half(): 1 | 2 | 3 | 4 {
    return this._half;
  }
  /** Whether this match goes to extra time when it is level after the second half. */
  get hasExtraTime(): boolean {
    return (this.timing.extraHalfDurationSeconds ?? 0) > 0;
  }
  /** Seconds in the half being played (an extra-time half is shorter). */
  get currentHalfDuration(): number {
    return this._half > 2 ? (this.timing.extraHalfDurationSeconds ?? 0) : this.timing.halfDurationSeconds;
  }
  get clockSeconds(): number {
    return this.clock;
  }
  /** The time is up, and play goes on for a last attack or a shot. */
  get overTime(): boolean {
    return this._overTime;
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
    if (this._half <= 2) return (this._half - 1) * perHalf + (this.clock / this.timing.halfDurationSeconds) * perHalf;
    const perExtra = this.timing.displayMinutesPerExtraHalf ?? 5;
    const extra = this.currentHalfDuration || 1;
    return 2 * perHalf + (this._half - 3) * perExtra + (this.clock / extra) * perExtra;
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

  /** Scenario setup (tutorial, training): play goes on at once, also in the middle of a goal celebration. */
  stagePlay(): void {
    if (this._phase === 'goal') this._phase = 'inPlay';
    this.startPlay();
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

  /** Advances clock and phase timers by simulation time. `playOn`: the half is not ended yet although its time is up. */
  tick(dt: number, playOn = false): MatchTransition | null {
    if (this._paused) return null;
    this.phaseTime += dt;
    if (CLOCK_RUNNING_PHASES.has(this._phase)) {
      const length = this.currentHalfDuration;
      this.clock = Math.min(length, this.clock + dt);
      this._overTime = this.clock >= length;
      if (this._overTime && !playOn) return this.endHalf();
    }
    if (this._phase === 'goal' && this.phaseTime >= this.timing.goalCelebrationTime) {
      return this.clock >= this.currentHalfDuration ? this.endHalf() : 'goalCelebrationOver';
    }
    if (this._phase === 'halfTime' && this.phaseTime >= this.timing.halfTimeDuration) {
      this.clock = 0;
      if (this._half === 1) {
        this._half = 2;
        this.beginKickOff(otherSide(this.firstHalfKickOff));
        return 'secondHalfStart';
      }
      // Extra time: the first half kicks off as the match did, the second as the second half did.
      this._half = this._half === 2 ? 3 : 4;
      this.beginKickOff(this._half === 3 ? this.firstHalfKickOff : otherSide(this.firstHalfKickOff));
      return 'extraHalfStart';
    }
    return null;
  }

  private endHalf(): MatchTransition {
    this._overTime = false;
    this.phaseTime = 0;
    this._restart = null;
    if (this._half === 1 || this._half === 3) {
      this._phase = 'halfTime';
      return 'halfTimeReached';
    }
    if (this._half === 2 && this.hasExtraTime && this._score.home === this._score.away) {
      this._phase = 'halfTime';
      return 'extraTimeReached';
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
    this._overTime = false;
    this._paused = false;
    this.firstHalfKickOff = firstKickOff;
    this.beginKickOff(firstKickOff);
  }
}
