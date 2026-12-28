import { GameplayConfig } from '../../config/GameplayConfig';
import type { IEventPublisher } from '../../domain/events/EventBus';
import type { PossessionStateId } from '../../domain/models/MatchSnapshot';
import type { PlayerId, TeamSide } from '../../domain/models/Types';

export type ReleaseKind = 'pass' | 'shot' | 'loose';

/**
 * The single authority over ball ownership.
 *
 * Every system that wants to give, take or release the ball goes through here, so
 * there is never more than one owner and ownership transitions are rate-limited to
 * prevent oscillation between nearby players.
 */
export class PossessionManager {
  private _state: PossessionStateId = 'free';
  private _ownerId: PlayerId | null = null;
  private _ownerSide: TeamSide | null = null;
  private _lastTouchId: PlayerId | null = null;
  private _lastTouchSide: TeamSide | null = null;
  private _releaserId: PlayerId | null = null;
  private _releaserSide: TeamSide | null = null;
  private _intendedReceiverId: PlayerId | null = null;
  private _passInto: { readonly x: number; readonly z: number } | null = null;
  private immunityUntil = 0;
  private readonly ignoreUntil: Float64Array;

  constructor(
    private readonly events: IEventPublisher,
    playerCount: number,
    private readonly config = GameplayConfig.reception,
  ) {
    this.ignoreUntil = new Float64Array(playerCount);
  }

  get state(): PossessionStateId {
    return this._state;
  }
  get ownerId(): PlayerId | null {
    return this._ownerId;
  }
  get ownerSide(): TeamSide | null {
    return this._ownerSide;
  }
  get lastTouchId(): PlayerId | null {
    return this._lastTouchId;
  }
  get lastTouchSide(): TeamSide | null {
    return this._lastTouchSide;
  }
  get intendedReceiverId(): PlayerId | null {
    return this._intendedReceiverId;
  }
  /** The space the pass in flight was played into, while it has a receiver. */
  get passInto(): { readonly x: number; readonly z: number } | null {
    return this._state === 'pass' && this._intendedReceiverId !== null ? this._passInto : null;
  }
  get releaserId(): PlayerId | null {
    return this._releaserId;
  }

  /** Team with the ball, including a pass or shot still in flight. */
  get teamInPossession(): TeamSide | null {
    switch (this._state) {
      case 'controlled':
      case 'gkHeld':
      case 'dead':
        return this._ownerSide;
      case 'pass':
      case 'shot':
        return this._releaserSide;
      case 'free':
        return null;
    }
  }

  isOwner(id: PlayerId): boolean {
    return this._ownerId === id && (this._state === 'controlled' || this._state === 'gkHeld' || this._state === 'dead');
  }

  /** Whether the player may interact with the ball (kickers briefly ignore their own kick). */
  canTouch(id: PlayerId, time: number): boolean {
    return time >= (this.ignoreUntil[id] ?? 0);
  }

  /** The current owner is protected from proximity steals for a short window after gaining the ball. */
  isOwnerImmune(time: number): boolean {
    return time < this.immunityUntil;
  }

  ignorePlayer(id: PlayerId, until: number): void {
    if (id >= 0 && id < this.ignoreUntil.length) this.ignoreUntil[id] = Math.max(this.ignoreUntil[id] ?? 0, until);
  }

  gainControl(id: PlayerId, side: TeamSide, time: number): void {
    if (this.isOwner(id) && this._state === 'controlled') return;
    const completedPass =
      this._state === 'pass' && this._releaserId !== null && this._releaserId !== id && this._releaserSide === side;
    const from = this._releaserId;
    this.setOwner('controlled', id, side);
    this.immunityUntil = time + this.config.possessionImmunity;
    if (completedPass && from !== null) this.events.publish('PassCompleted', { fromId: from, toId: id });
    this.announce();
  }

  holdByGoalkeeper(id: PlayerId, side: TeamSide, time: number): void {
    this.setOwner('gkHeld', id, side);
    this.immunityUntil = time + 10;
    this.announce();
  }

  /** Restart: the taker owns a dead ball until the restart kick. */
  setDeadBall(takerId: PlayerId, side: TeamSide): void {
    this.setOwner('dead', takerId, side);
    this.announce();
  }

  /** The owner (or a kicker) sends the ball away. */
  release(kind: ReleaseKind, id: PlayerId, side: TeamSide, time: number, receiverId: PlayerId | null = null, into: { readonly x: number; readonly z: number } | null = null): void {
    this._state = kind === 'pass' ? 'pass' : kind === 'shot' ? 'shot' : 'free';
    this._ownerId = null;
    this._ownerSide = null;
    this._lastTouchId = id;
    this._lastTouchSide = side;
    this._releaserId = id;
    this._releaserSide = side;
    this._intendedReceiverId = kind === 'pass' ? receiverId : null;
    this._passInto = into;
    this.ignorePlayer(id, time + this.config.kickerIgnoreTime);
    this.announce();
  }

  /** A touch without control (deflection, block, failed trap). */
  recordTouch(id: PlayerId, side: TeamSide): void {
    this._lastTouchId = id;
    this._lastTouchSide = side;
    if (this._state === 'controlled' && this._ownerId !== id) this.loseControl();
    else if (this._state === 'pass' || this._state === 'shot') {
      if (this._releaserId !== id) {
        this._state = 'free';
        this._intendedReceiverId = null;
        this.announce();
      }
    }
  }

  /** The owner let the ball get away from them. */
  loseControl(): void {
    if (this._state === 'free') return;
    this._state = 'free';
    this._ownerId = null;
    this._ownerSide = null;
    this._intendedReceiverId = null;
    this.announce();
  }

  reset(): void {
    this._state = 'free';
    this._ownerId = null;
    this._ownerSide = null;
    this._lastTouchId = null;
    this._lastTouchSide = null;
    this._releaserId = null;
    this._releaserSide = null;
    this._intendedReceiverId = null;
    this.immunityUntil = 0;
    this.ignoreUntil.fill(0);
  }

  private setOwner(state: PossessionStateId, id: PlayerId, side: TeamSide): void {
    this._state = state;
    this._ownerId = id;
    this._ownerSide = side;
    this._lastTouchId = id;
    this._lastTouchSide = side;
    this._intendedReceiverId = null;
  }

  private announce(): void {
    this.events.publish('PossessionChanged', { ownerId: this._ownerId, side: this._ownerSide, state: this._state });
  }
}
