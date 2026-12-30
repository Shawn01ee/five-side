import { PenaltyTuning } from '../Penalty';
import { GameplayConfig } from '../../config/GameplayConfig';
import type { ControllerContext, ControllerKind, IPlayerController } from '../../domain/interfaces/IPlayerController';
import type { IRandom } from '../../domain/math/SeededRandom';
import { Vec2, clamp, lerp } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { PlayerAttributes } from '../../domain/models/PlayerAttributes';
import { PlayerCommand } from '../../domain/models/PlayerCommand';
import { evaluatePassOptions } from '../actions/PassingSystem';
import { predictPlaneCrossing } from '../ai/GoalkeeperPrediction';
import { arrive } from '../movement/SteeringBehaviour';
import { findInterception } from '../physics/SpatialQueries';
import type { ITacticalBoard } from '../ai/TeamTactics';

export type KeeperTuning = { readonly [K in keyof typeof GameplayConfig.goalkeeper]: (typeof GameplayConfig.goalkeeper)[K] extends number ? number : (typeof GameplayConfig.goalkeeper)[K] };

export interface GoalkeeperControllerParams {
  readonly attributes: PlayerAttributes;
  readonly pitch: PitchGeometry;
  readonly rng: IRandom;
  /** Team instructions (the user can send the keeper out with W). */
  readonly board?: ITacticalBoard;
  readonly tuning?: KeeperTuning;
}

/** Lateral distance the keeper covers by stepping across rather than diving. */
const STANDING_REACH = 0.55;

/**
 * Goalkeeper behaviour (same Player entity, specialised controller):
 *  - narrows the angle on an arc between ball and goal centre,
 *  - rushes out for slow loose balls it can reach first,
 *  - predicts shot trajectories, reacts after a reflex-based delay, then steps or dives,
 *  - distributes after holding the ball.
 * Saves are never decided here: the dive only moves the body; the save system checks
 * physical contact.
 */
export class GoalkeeperAIController implements IPlayerController {
  readonly kind: ControllerKind = 'goalkeeper';
  private readonly cmd = new PlayerCommand();
  private readonly cfg: KeeperTuning;
  /** The side he has picked at the penalty being struck, and when he goes (never, if he waits to see it). */
  private guess: { readonly side: 1 | -1 | 0; at: number } | null = null;
  private shotSeenAt = -1;
  private crossSeenAt = -1;
  private reaction = 0.2;
  private holdingSince = -1;
  private readySince = -1;
  private lastFeintSeen = -1;
  private nextSmotherCheck = -1;

  constructor(private readonly params: GoalkeeperControllerParams) {
    this.cfg = params.tuning ?? GameplayConfig.goalkeeper;
  }

  /** Seconds this keeper needs to read a shot when set (before the small random part). */
  get shotReaction(): number {
    return lerp(this.cfg.reactionDelayMax, this.cfg.reactionDelayMin, this.params.attributes.reflexes01);
  }

  onAttach(): void {
    this.resetState();
  }

  onDetach(): void {
    this.resetState();
  }

  decide(ctx: ControllerContext): PlayerCommand {
    const cmd = this.cmd.reset();
    const { snapshot: s, self, time } = ctx;
    const pitch = this.params.pitch;
    const goalSign: 1 | -1 = s.attackDirection[self.side] === 1 ? -1 : 1;
    const goalX = goalSign * pitch.halfLength;
    const poss = s.possession;
    const hasBall = poss.ownerId === self.id;
    cmd.setFaceTarget(s.ball.x, s.ball.z);

    if (!hasBall) this.holdingSince = -1;
    else if (this.holdingSince < 0) this.holdingSince = time;
    if (!s.restart.takerReady || s.restart.takerId !== self.id) this.readySince = -1;

    if (hasBall) {
      this.distribute(s, self, time, cmd);
      return cmd;
    }
    if (s.phase !== 'inPlay') {
      if (s.phase === 'penalty' && this.guessPenalty(s, self, time, cmd)) return cmd;
      this.position(s, self, goalX, goalSign, cmd);
      return cmd;
    }
    if (this.guess && this.guessPenalty(s, self, time, cmd)) return cmd;
    if (this.handleShot(s, self, goalX, goalSign, time, cmd)) return cmd;
    this.shotSeenAt = -1;
    if (this.biteOnFakeShot(s, self, goalX, time, cmd)) return cmd;
    if (this.params.board?.assignment(self.id).kind === 'rush' && this.charge(s, self, goalX, cmd)) return cmd;
    if (this.closeDown(s, self, goalX, time, cmd)) return cmd;
    if (this.rush(s, self, goalX, goalSign, cmd)) return cmd;
    this.position(s, self, goalX, goalSign, cmd);
    return cmd;
  }

  /**
   * At a penalty he often makes up his mind as the leg swings, before he can see where it goes,
   * and goes then or a moment later.
   */
  private guessPenalty(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand): boolean {
    const t = PenaltyTuning;
    const { rng } = this.params;
    if (s.phase === 'penalty') {
      const taker = s.restart.takerId === null ? undefined : s.players[s.restart.takerId];
      if (!taker || taker.side === self.side || taker.action !== 'kick') this.guess = null;
      else if (!this.guess) this.guess = rng.chance(t.guess) ? { side: rng.chance(0.5) ? 1 : -1, at: time + t.guessLate * rng.next() } : { side: 0, at: Infinity };
    } else if (s.possession.state !== 'shot') this.guess = null;
    const g = this.guess;
    if (!g || time < g.at) return false;
    g.at = Infinity;
    if (self.action !== 'none') return false;
    cmd.action = { kind: 'dive', target: new Vec2(self.x, self.z + g.side * t.guessAcross), height: rng.chance(t.guessHigh) ? 1.2 + 0.5 * rng.next() : 0.25 + 0.4 * rng.next() };
    return true;
  }

  private handleShot(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, goalSign: 1 | -1, time: number, cmd: PlayerCommand): boolean {
    const ball = s.ball;
    const poss = s.possession;
    const towardGoal = ball.vx * goalSign;
    const threatening =
      (poss.state === 'shot' && poss.lastTouchSide !== self.side) || (poss.state === 'free' && towardGoal > 8) || (poss.state === 'pass' && poss.lastTouchSide !== self.side && towardGoal > 9);
    if (!threatening || towardGoal <= 1) return false;

    const planeX = goalSign * Math.min(Math.abs(self.x), this.params.pitch.halfLength - 0.05);
    const crossing = predictPlaneCrossing(ball, planeX, 1.8);
    const gw = this.params.pitch.goalHalfWidth;
    if (!crossing || Math.abs(crossing.z) > gw + 1.0 || crossing.y > this.params.pitch.goalHeight + 0.5) return false;
    // A ball heading outside the post is left alone (keepers read the line, not the
    // spin) — so a curler that bends back in has to be read again, late.
    if (Math.abs(crossing.z) > gw + this.cfg.leaveMargin) {
      this.shotSeenAt = -1;
      this.position(s, self, goalX, goalSign, cmd);
      return true;
    }

    if (this.shotSeenAt < 0) {
      this.shotSeenAt = time;
      // A keeper caught moving (not set) reacts later.
      const unset = clamp(self.speed / 4, 0, 1) * this.cfg.unsetReactionPenalty;
      this.reaction = this.shotReaction + unset + this.params.rng.next() * 0.04;
    }
    if (time - this.shotSeenAt < this.reaction) return true; // still reading the shot

    const lateral = crossing.z - self.z;
    const diveTime = this.cfg.diveWindup + this.cfg.diveActive;
    const needsDive = Math.abs(lateral) > STANDING_REACH || crossing.y > 1.75;
    if (needsDive && self.action === 'none' && crossing.time < diveTime + 0.12) {
      cmd.action = {
        kind: 'dive',
        target: new Vec2(self.x, clamp(crossing.z, -gw - 0.4, gw + 0.4)),
        height: clamp(crossing.y, 0.2, 2.1),
      };
      return true;
    }
    arrive(self.x, self.z, goalX - goalSign * 0.5, crossing.z, cmd, { urgent: true, stopRadius: 0.05, slowRadius: 0.6, sprintDistance: 0.8 });
    return true;
  }

  private rush(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, goalSign: 1 | -1, cmd: PlayerCommand): boolean {
    const poss = s.possession;
    const ball = s.ball;
    const loose = poss.state === 'free' || (poss.state === 'pass' && poss.lastTouchSide !== self.side);
    if (!loose || Math.hypot(ball.vx, ball.vz) > 9) return false;
    if (Math.hypot(ball.x - goalX, ball.z) > this.cfg.rushRadius) return false;
    const mine = findInterception(self, ball, 6, 0.75);
    let theirs = Infinity;
    for (const o of s.players) if (o.side !== self.side) theirs = Math.min(theirs, findInterception(o, ball, 6.6).time);
    if (mine.time > theirs - 0.05) return false;
    if (!this.params.pitch.isInPenaltyArea({ x: mine.x, z: mine.z }, goalSign, 0.5)) return false;
    arrive(self.x, self.z, mine.x, mine.z, cmd, { urgent: true, stopRadius: 0.05, sprintDistance: 1.5 });
    return true;
  }

  /**
   * One against one: with nobody goal-side to help, come off the line onto the goal–ball
   * line to narrow the angle, and dive at the carrier's feet when a touch runs loose.
   */
  private closeDown(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, time: number, cmd: PlayerCommand): boolean {
    const cfg = this.cfg;
    const poss = s.possession;
    const carrier = poss.state === 'controlled' && poss.ownerId !== null ? s.players[poss.ownerId] : undefined;
    if (!carrier || carrier.side === self.side) return false;
    const toX = carrier.x - goalX;
    const toZ = carrier.z;
    const dGoal = Math.hypot(toX, toZ);
    if (dGoal > cfg.closeDownRange || Math.abs(carrier.z) > cfg.closeDownWidth || dGoal < 0.5) return false;
    // A teammate standing in the lane between ball and goal is dealing with it.
    for (const m of s.players) {
      if (m.side !== self.side || m.isGoalkeeper) continue;
      const t = ((m.x - goalX) * toX + m.z * toZ) / (dGoal * dGoal);
      if (t <= 0.15 || t >= 0.95) continue;
      if (Math.hypot(m.x - (goalX + toX * t), m.z - toZ * t) < 1.1) return false;
    }
    const ball = s.ball;
    if (self.action === 'none' && time >= this.nextSmotherCheck && ball.y < 0.5) {
      const toBall = Math.hypot(ball.x - self.x, ball.z - self.z);
      const loose = Math.hypot(ball.x - carrier.x, ball.z - carrier.z) > cfg.smotherLooseGap;
      if (toBall < cfg.smotherReach && (loose || toBall < 0.8)) {
        this.nextSmotherCheck = time + cfg.smotherInterval;
        if (this.params.rng.chance(0.3 + 0.35 * this.params.attributes.positioning01)) {
          cmd.action = { kind: 'dive', target: new Vec2(ball.x + ball.vx * 0.12, ball.z + ball.vz * 0.12), height: 0.2 };
          return true;
        }
      }
    }
    const stand = clamp(dGoal - cfg.closeDownStandOff, cfg.lineOffsetMin, cfg.closeDownMaxOut);
    arrive(self.x, self.z, goalX + (toX / dGoal) * stand, (toZ / dGoal) * stand, cmd, { urgent: true, stopRadius: 0.1, sprintDistance: 1 });
    cmd.setFaceTarget(carrier.x, carrier.z);
    return true;
  }

  /** Ordered off the line (W): close the ball down, within reason of the goal. */
  private charge(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, cmd: PlayerCommand): boolean {
    const carrier = s.possession.ownerId !== null ? s.players[s.possession.ownerId] : undefined;
    const target = carrier ? { x: carrier.x, z: carrier.z } : findInterception(self, s.ball, 6.2);
    if (Math.hypot(target.x - goalX, target.z) > 12) return false;
    arrive(self.x, self.z, target.x, target.z, cmd, { urgent: true, stopRadius: 0.3, sprintDistance: 1.5 });
    return true;
  }

  /** A fake shot near goal can send the keeper the wrong way (better reflexes resist). */
  private biteOnFakeShot(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, time: number, cmd: PlayerCommand): boolean {
    const carrier = s.possession.ownerId !== null ? s.players[s.possession.ownerId] : undefined;
    if (!carrier || carrier.side === self.side || carrier.action !== 'skill' || carrier.skillMove !== 'fakeShot') return false;
    if (carrier.actionPhase !== 'windup' || time - this.lastFeintSeen < 1.5) return false;
    if (Math.hypot(carrier.x - goalX, carrier.z) > 13 || self.action !== 'none') return false;
    this.lastFeintSeen = time;
    if (!this.params.rng.chance(0.55 - 0.35 * this.params.attributes.reflexes01)) return false;
    const gw = this.params.pitch.goalHalfWidth;
    const side = carrier.z > self.z ? 1 : -1;
    cmd.action = { kind: 'dive', target: new Vec2(self.x, self.z + side * gw * 0.9), height: 0.5 };
    return true;
  }

  /** Angle-narrowing position on the line between goal centre and ball. */
  private position(s: MatchSnapshot, self: PlayerSnapshot, goalX: number, goalSign: 1 | -1, cmd: PlayerCommand): void {
    const pitch = this.params.pitch;
    // Their cross in the air: he sets himself for where it comes down, not for where it is now.
    const inFlight = s.phase === 'inPlay' && s.landing.active && s.possession.state === 'pass' && s.possession.lastTouchSide !== self.side;
    if (!inFlight) this.crossSeenAt = -1;
    else if (this.crossSeenAt < 0) this.crossSeenAt = s.time;
    const cross = inFlight && s.time - this.crossSeenAt >= this.shotReaction + this.cfg.crossRead;
    const bx = s.phase !== 'inPlay' ? 0 : cross ? s.landing.x : s.ball.x;
    const bz = s.phase !== 'inPlay' ? 0 : cross ? s.landing.z : s.ball.z;
    const dx = bx - goalX;
    const dz = bz;
    const d = Math.hypot(dx, dz);
    const positioning = this.params.attributes.positioning01;
    const t = clamp((d - 4) / 16, 0, 1);
    const offset = lerp(this.cfg.lineOffsetMax, this.cfg.lineOffsetMin, t) * (0.75 + 0.25 * positioning);
    let tx = goalX - goalSign * this.cfg.lineOffsetMin;
    let tz = 0;
    if (d > 0.5) {
      tx = goalX + (dx / d) * offset;
      tz = (dz / d) * offset;
    }
    tz = clamp(tz, -pitch.goalHalfWidth * 0.9, pitch.goalHalfWidth * 0.9);
    if ((tx - goalX) * goalSign > -0.4) tx = goalX - goalSign * 0.4;
    arrive(self.x, self.z, tx, tz, cmd, { urgent: Math.hypot(tx - self.x, tz - self.z) > 2, stopRadius: 0.08, slowRadius: 1.0 });
  }

  private distribute(s: MatchSnapshot, self: PlayerSnapshot, time: number, cmd: PlayerCommand): void {
    const poss = s.possession;
    const restart = s.restart.takerId === self.id && s.phase !== 'inPlay';
    let wait: number;
    if (restart) {
      if (!s.restart.takerReady) return;
      if (this.readySince < 0) this.readySince = time;
      wait = GameplayConfig.match.setPieceAIDelay - (time - this.readySince);
    } else {
      wait = (poss.state === 'gkHeld' ? this.cfg.holdTime : 0.35) - (time - this.holdingSince);
    }
    const dir = s.attackDirection[self.side];
    const plan = evaluatePassOptions({
      snapshot: s,
      passer: self,
      aim: null,
      style: 'ground',
      attackDirection: dir,
      halfLength: this.params.pitch.halfLength,
      halfWidth: this.params.pitch.halfWidth,
    });
    if (plan) cmd.setFaceTarget(plan.targetX, plan.targetZ);
    if (wait > 0) return;

    if (plan && plan.risk < 0.55) {
      const dx = plan.targetX - self.x;
      const dz = plan.targetZ - self.z;
      const len = Math.hypot(dx, dz) || 1;
      cmd.action = { kind: 'pass', style: 'ground', aim: new Vec2(dx / len, dz / len), targetId: null };
    } else {
      // Clear long toward the emptier wing.
      let left = 0;
      for (const o of s.players) if (o.side !== self.side && !o.sentOff) left += o.z * dir < 0 ? 1 : -1;
      const wing = left > 0 ? 1 : -1;
      const aim = new Vec2(dir * 0.85, wing * dir * 0.5).normalize();
      cmd.action = { kind: 'pass', style: 'lofted', aim, targetId: null };
    }
  }

  private resetState(): void {
    this.shotSeenAt = -1;
    this.crossSeenAt = -1;
    this.holdingSince = -1;
    this.readySince = -1;
    this.lastFeintSeen = -1;
    this.nextSmotherCheck = -1;
  }
}
