import type { IPlayerController } from '../../domain/interfaces/IPlayerController';
import type { ReadonlyVec2 } from '../../domain/math/Vec';
import type { MatchSnapshot } from '../../domain/models/MatchSnapshot';
import type { PlayerId, TeamSide } from '../../domain/models/Types';
import { findInterception } from '../physics/SpatialQueries';
import type { SimulationWorld } from '../SimulationWorld';

/**
 * Moves the single human controller between players of the user's team.
 *
 * Switching swaps strategies only (polymorphism): the previous player gets its own AI
 * controller back, the new one receives the human controller, and neither entity is
 * recreated, so position, velocity, stamina and actions are untouched.
 */
export class PlayerSwitcher {
  private _controlledId: PlayerId | null = null;

  constructor(
    private readonly world: SimulationWorld,
    private readonly human: IPlayerController,
    readonly humanSide: TeamSide | null,
  ) {}

  get controlledId(): PlayerId | null {
    return this._controlledId;
  }

  /**
   * @param allowKeeper The goalkeeper is only handed to the user while he has the ball
   *                    (in his hands, at his feet or for a restart).
   */
  switchTo(id: PlayerId, allowKeeper = false): void {
    if (this.humanSide === null || id === this._controlledId) return;
    const next = this.world.player(id);
    // A snapshot can still show a player who has just left the pitch.
    if (next.side !== this.humanSide || next.sentOff || (next.isGoalkeeper && !allowKeeper)) return;
    const from = this._controlledId;
    if (from !== null) this.world.player(from).restoreDefaultController();
    next.assignController(this.human);
    this._controlledId = id;
    this.world.events.publish('PlayerSwitched', { fromId: from, toId: id });
  }

  /** Returns every player to AI control (menus, CPU-only matches). */
  release(): void {
    if (this._controlledId !== null) this.world.player(this._controlledId).restoreDefaultController();
    this._controlledId = null;
  }

  /**
   * Best defender to take over: earliest interception, goal-side positioning and the
   * direction the user is steering — not just the nearest player.
   */
  chooseDefender(snapshot: MatchSnapshot, hint: ReadonlyVec2 | null, excludeCurrent: boolean): PlayerId | null {
    if (this.humanSide === null) return null;
    const ownGoalSign = this.world.ownGoalSign(this.humanSide);
    const current = this._controlledId !== null ? snapshot.players[this._controlledId] : undefined;
    const ball = snapshot.ball;
    let best: PlayerId | null = null;
    let bestScore = Infinity;
    for (const p of snapshot.players) {
      if (p.side !== this.humanSide || p.isGoalkeeper || p.sentOff) continue;
      if (excludeCurrent && p.id === this._controlledId) continue;
      const t = findInterception(p, ball, 6.6).time;
      const goalSide = (p.x - ball.x) * ownGoalSign > 0 ? -0.25 : 0.15;
      let steer = 0;
      if (hint && current && (hint.x !== 0 || hint.z !== 0)) {
        const dx = p.x - current.x;
        const dz = p.z - current.z;
        const d = Math.hypot(dx, dz) || 1;
        steer = -0.6 * ((dx * hint.x + dz * hint.z) / d);
      }
      const score = t + goalSide + steer;
      if (score < bestScore) {
        bestScore = score;
        best = p.id;
      }
    }
    return best;
  }

  /** Estimated time for player `id` to reach the ball. */
  reachTime(snapshot: MatchSnapshot, id: PlayerId): number {
    const p = snapshot.players[id];
    return p ? findInterception(p, snapshot.ball, 6.6).time : Infinity;
  }

  controlledReachTime(snapshot: MatchSnapshot): number {
    return this._controlledId !== null ? this.reachTime(snapshot, this._controlledId) : Infinity;
  }
}
