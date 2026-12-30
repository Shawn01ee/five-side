import type { ActionKind, ActionPhase, KickKind } from '../models/MatchSnapshot';
import type { ActionIntent, SkillMove } from '../models/PlayerCommand';
import type { CelebrationStyle } from '../models/Types';

export type KickIntent = Extract<ActionIntent, { kind: 'pass' } | { kind: 'shoot' }>;

export interface PhaseTimings {
  readonly windup: number;
  readonly active: number;
  readonly recover: number;
}

/** What happened during an update, so systems can react at exact animation moments. */
export type ActionEvent = 'none' | 'strike' | 'activeStart' | 'finished';

export interface ReadonlyActionState {
  readonly kind: ActionKind;
  readonly phase: ActionPhase;
  /** 0–1 progress through the current phase. */
  readonly progress: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly speed: number;
  readonly height: number;
  readonly kickKind: KickKind | null;
  readonly kickIntent: KickIntent | null;
  readonly skillMove: SkillMove | null;
  readonly celebrationStyle: CelebrationStyle | null;
  readonly isBusy: boolean;
}

/**
 * Explicit per-player action state machine: windup → active → recover.
 *
 * Kicks emit `strike` at the end of the windup (the backswing → strike moment), so the
 * ball is released exactly when the animation's foot reaches it. The renderer reads the
 * same phase/progress values, which keeps contact visually synchronised.
 */
export class ActionStateMachine implements ReadonlyActionState {
  private _kind: ActionKind = 'none';
  private _phase: ActionPhase = 'windup';
  private elapsed = 0;
  private timings: PhaseTimings = { windup: 0, active: 0, recover: 0 };
  private _dirX = 1;
  private _dirZ = 0;
  private _speed = 0;
  private _height = 0;
  private _kickKind: KickKind | null = null;
  private _kickIntent: KickIntent | null = null;
  private _skillMove: SkillMove | null = null;
  private _celebrationStyle: CelebrationStyle | null = null;

  get kind(): ActionKind {
    return this._kind;
  }
  get phase(): ActionPhase {
    return this._phase;
  }
  get progress(): number {
    const d = this.phaseDuration();
    return d <= 0 ? 1 : Math.min(1, this.elapsed / d);
  }
  get dirX(): number {
    return this._dirX;
  }
  get dirZ(): number {
    return this._dirZ;
  }
  get speed(): number {
    return this._speed;
  }
  get height(): number {
    return this._height;
  }
  get kickKind(): KickKind | null {
    return this._kickKind;
  }
  get kickIntent(): KickIntent | null {
    return this._kickIntent;
  }
  get skillMove(): SkillMove | null {
    return this._skillMove;
  }
  get celebrationStyle(): CelebrationStyle | null {
    return this._celebrationStyle;
  }
  get isBusy(): boolean {
    return this._kind !== 'none' && this._kind !== 'celebrate';
  }

  startKick(intent: KickIntent, kickKind: KickKind, dirX: number, dirZ: number, windup: number, followThrough: number, rabona = false): void {
    this.begin('kick', { windup, active: 0, recover: followThrough });
    this._kickIntent = intent;
    this._kickKind = kickKind;
    // A rabona is an ordinary pass or shot struck with the leg wrapped behind.
    this._skillMove = rabona ? 'rabona' : null;
    this.setDirection(dirX, dirZ);
  }

  startTackle(slide: boolean, dirX: number, dirZ: number, speed: number, timings: PhaseTimings): void {
    this.begin(slide ? 'slide' : 'tackle', timings);
    this.setDirection(dirX, dirZ);
    this._speed = speed;
  }

  startDive(dirX: number, dirZ: number, speed: number, height: number, timings: PhaseTimings): void {
    this.begin('dive', timings);
    this.setDirection(dirX, dirZ);
    this._speed = speed;
    this._height = height;
  }

  /** A dive under way: the hands move toward this height (by the given share of the gap); `stop` ends the push. */
  steerDive(height: number, share: number, stop: boolean): void {
    if (this._kind !== 'dive') return;
    this._height += (height - this._height) * Math.min(1, share);
    if (stop) this._speed = 0;
  }

  startSkill(move: SkillMove, dirX: number, dirZ: number, timings: PhaseTimings): void {
    this.begin('skill', timings);
    this._skillMove = move;
    this.setDirection(dirX, dirZ);
  }

  startStumble(duration: number): void {
    this.begin('stumble', { windup: 0, active: duration, recover: 0 });
    this._phase = 'active';
  }

  startCelebrate(style: CelebrationStyle, dirX: number, dirZ: number, speed: number, run: number, recover: number): void {
    this.begin('celebrate', { windup: 0, active: run, recover });
    this._phase = 'active';
    this._celebrationStyle = style;
    this.setDirection(dirX, dirZ);
    this._speed = speed;
  }

  cancel(): void {
    this._kind = 'none';
    this._phase = 'windup';
    this.elapsed = 0;
    this._kickIntent = null;
    this._kickKind = null;
    this._skillMove = null;
    this._celebrationStyle = null;
    this._speed = 0;
    this._height = 0;
  }

  update(dt: number): ActionEvent {
    if (this._kind === 'none') return 'none';
    this.elapsed += dt;
    let event: ActionEvent = 'none';
    // Advance through as many phases as this step covers (zero-length phases included).
    for (let guard = 0; guard < 4; guard++) {
      const duration = this.phaseDuration();
      if (this.elapsed < duration) break;
      this.elapsed -= duration;
      if (this._phase === 'windup') {
        this._phase = 'active';
        event = this._kind === 'kick' ? 'strike' : 'activeStart';
        if (event === 'strike') return event; // strike must be handled before follow-through
      } else if (this._phase === 'active') {
        this._phase = 'recover';
      } else {
        this.cancel();
        return 'finished';
      }
    }
    return event;
  }

  private begin(kind: ActionKind, timings: PhaseTimings): void {
    this._kind = kind;
    this._phase = 'windup';
    this.elapsed = 0;
    this.timings = timings;
    this._kickIntent = null;
    this._kickKind = null;
    this._skillMove = null;
    this._celebrationStyle = null;
    this._speed = 0;
    this._height = 0;
  }

  private setDirection(x: number, z: number): void {
    const len = Math.hypot(x, z);
    if (len > 1e-6) {
      this._dirX = x / len;
      this._dirZ = z / len;
    }
  }

  private phaseDuration(): number {
    switch (this._phase) {
      case 'windup':
        return this.timings.windup;
      case 'active':
        return this.timings.active;
      case 'recover':
        return this.timings.recover;
    }
  }
}
