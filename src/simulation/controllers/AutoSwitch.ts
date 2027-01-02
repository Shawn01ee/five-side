import { GameplayConfig } from '../../config/GameplayConfig';
import type { ReadonlyVec2 } from '../../domain/math/Vec';
import type { BallSnapshot, MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PlayerId, TeamSide } from '../../domain/models/Types';
import { findInterception } from '../physics/SpatialQueries';

/**
 * Who the user should be while the others have the ball, or nobody has: the man who can get to where
 * the ball is going, and not the one who happened to be nearest when it was lost. It follows every
 * pass, but never takes a man off the user who is already at the ball or in a tackle, and keeps its
 * hands off for a moment after he has chosen for himself.
 */
export class AutoSwitch {
  /** Otherwise once, in the step in which the ball has changed hands. */
  everyPass = true;
  private team: TeamSide | null = null;
  private turnedAt = -9;
  private lastAt = -9;
  private ownAt = -9;
  private wanted: PlayerId | null = null;
  private since = 0;
  /** Whom the user was before the last switch. */
  private left: PlayerId | null = null;
  private leftAt = -9;

  constructor(private readonly cfg = GameplayConfig.autoSwitch) {}

  reset(): void {
    this.lastAt = this.ownAt = this.leftAt = this.turnedAt = -9;
    this.wanted = this.left = this.team = null;
  }

  /** Who has the ball (nobody: null). */
  turnover(team: TeamSide | null, time: number): void {
    if (team === this.team) return;
    this.team = team;
    this.turnedAt = time;
  }

  /** Control has gone from one man to another, for whatever reason. */
  switched(from: PlayerId | null, time: number): void {
    this.left = from;
    this.leftAt = this.lastAt = time;
  }

  /** The user has switched himself. */
  chosen(time: number): void {
    this.ownAt = time;
    this.wanted = null;
  }

  /** The player to hand over to now, or null. `steering`: where the user is running. */
  next(s: MatchSnapshot, side: TeamSide, controlledId: PlayerId | null, ownGoalSign: 1 | -1, steering: ReadonlyVec2 | null, time: number): PlayerId | null {
    const me = controlledId !== null ? s.players[controlledId] : undefined;
    const c = this.cfg;
    if (!this.everyPass && time !== this.turnedAt) return null;
    const at = this.whereTo(s, side);
    let best: PlayerSnapshot | null = null;
    let least = Infinity;
    let mine = Infinity;
    for (const p of s.players) {
      if (p.side !== side || p.isGoalkeeper || p.sentOff) continue;
      const t = this.timeTo(p, at) + ((p.x - at.x) * ownGoalSign > 0 ? 0 : c.wrongSide) - this.towards(me, p, steering) + (p.id === this.left && time - this.leftAt < c.backFor ? c.back : 0);
      if (p.id === controlledId) mine = t;
      if (t < least) {
        least = t;
        best = p;
      }
    }
    const busy = me !== undefined && !me.sentOff && (me.action !== 'none' || Math.hypot(me.x - at.x, me.z - at.z) < c.engaged);
    if (!best || best.id === controlledId || mine - least < (this.everyPass ? c.margin : c.marginOnce) || (busy && mine < Infinity)) {
      this.wanted = null;
      return null;
    }
    if (this.wanted !== best.id) {
      this.wanted = best.id;
      this.since = time;
    }
    // The old way is a single moment: there is nothing to wait for.
    const waits = this.everyPass && (time - this.since < c.settle || time - this.lastAt < c.rest);
    if (waits || time - this.ownAt < c.hands) return null;
    this.wanted = null;
    return best.id;
  }

  /** Where the ball will be dealt with: at the man it is played to, a little ahead of the man who has it, or where it rolls. */
  private whereTo(s: MatchSnapshot, side: TeamSide): BallSnapshot {
    const { possession, ball } = s;
    const id = possession.state === 'pass' ? possession.intendedReceiverId : possession.ownerId;
    const man = id !== null ? s.players[id] : undefined;
    if (!man || man.side === side) return ball;
    if (possession.state === 'pass') {
      const meet = findInterception(man, ball, 6.6);
      return { ...ball, x: meet.x, z: meet.z, vx: 0, vz: 0 };
    }
    return { ...ball, x: man.x + man.vx * 0.3, z: man.z + man.vz * 0.3, vx: 0, vz: 0 };
  }

  private timeTo(p: PlayerSnapshot, at: BallSnapshot): number {
    return findInterception(p, at, 6.6).time;
  }

  /** A man the way the user is already running is welcome sooner. */
  private towards(me: PlayerSnapshot | undefined, p: PlayerSnapshot, steering: ReadonlyVec2 | null): number {
    if (!me || !steering || p.id === me.id) return 0;
    const dx = p.x - me.x;
    const dz = p.z - me.z;
    const d = Math.hypot(dx, dz) * Math.hypot(steering.x, steering.z);
    return d < 1e-3 ? 0 : this.cfg.steer * ((dx * steering.x + dz * steering.z) / d);
  }
}
