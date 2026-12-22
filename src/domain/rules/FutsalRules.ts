import type { BallRuleContext, IMatchRules, RuleDecision, TackleRestart } from '../interfaces/IMatchRules';
import { clamp, type ReadonlyVec2 } from '../math/Vec';
import type { PitchGeometry } from '../models/PitchGeometry';
import { otherSide, type AttackDirection, type TeamSide } from '../models/Types';

/**
 * Futsal-inspired rules for a 40 × 20 m pitch.
 *
 * Simplifications (documented in DEVELOPMENT.md): no offside; no substitutions; the goalkeeper restarts with a throw for goal clearances.
 *
 * Boundary decisions use the swept ball path between two simulation steps, so a fast
 * ball can never skip over a line between frames.
 */
export class FutsalRules implements IMatchRules {
  constructor(private readonly pitch: PitchGeometry) {}

  evaluateTackleFoul(offenderSide: TeamSide, ownGoalSign: AttackDirection, spot: ReadonlyVec2, accumulated = false): TackleRestart {
    const side = otherSide(offenderSide);
    const at = this.pitch.clampToPlayable(spot.x, spot.z, 0);
    if (this.pitch.isInPenaltyArea(at, ownGoalSign)) {
      return { type: 'penalty', side, spotX: ownGoalSign * (this.pitch.halfLength - this.pitch.penaltyMarkDistance), spotZ: 0 };
    }
    if (accumulated) {
      // From the 6th foul: a direct kick from the second penalty mark, or from the spot of the
      // foul when that is nearer the goal. Only the keeper may defend it.
      const mark = this.pitch.halfLength - this.pitch.secondPenaltyMarkDistance;
      if (at.x * ownGoalSign < mark) return { type: 'freeKick', side, spotX: ownGoalSign * mark, spotZ: 0, tenMetre: true };
      return { type: 'freeKick', side, spotX: at.x, spotZ: at.z, tenMetre: true };
    }
    return { type: 'freeKick', side, spotX: at.x, spotZ: at.z };
  }

  evaluateBall(ctx: BallRuleContext): RuleDecision | null {
    const { previous: p, current: c, ballRadius: r } = ctx;
    const pitch = this.pitch;

    // Goal lines first: the whole ball must cross the line.
    for (const sign of [1, -1] as const) {
      const lineX = sign * (pitch.halfLength + r);
      const wasBeyond = (p.x - lineX) * sign > 0;
      const isBeyond = (c.x - lineX) * sign > 0;
      if (wasBeyond || !isBeyond) continue;

      const t = (lineX - p.x) / (c.x - p.x);
      const y = p.y + (c.y - p.y) * t;
      const z = p.z + (c.z - p.z) * t;
      const defending: TeamSide = ctx.attackDirection.home === sign ? 'away' : 'home';

      if (Math.abs(z) < pitch.goalHalfWidth && y < pitch.goalHeight) {
        return { type: 'goal', goalSign: sign, scoringSide: otherSide(defending) };
      }
      if (ctx.lastTouchSide === defending) {
        return {
          type: 'outOfPlay',
          restart: 'corner',
          side: otherSide(defending),
          spotX: sign * pitch.halfLength,
          spotZ: (z >= 0 ? 1 : -1) * pitch.halfWidth,
        };
      }
      return {
        type: 'outOfPlay',
        restart: 'goalClearance',
        side: defending,
        spotX: sign * (pitch.halfLength - 1.2),
        spotZ: clamp(z, -2.5, 2.5),
      };
    }

    // Touchlines.
    const lineZ = pitch.halfWidth + r;
    if (Math.abs(p.z) <= lineZ && Math.abs(c.z) > lineZ) {
      const side = c.z > 0 ? 1 : -1;
      const t = (side * lineZ - p.z) / (c.z - p.z);
      const x = p.x + (c.x - p.x) * t;
      return {
        type: 'outOfPlay',
        restart: 'kickIn',
        side: ctx.lastTouchSide ? otherSide(ctx.lastTouchSide) : 'home',
        spotX: clamp(x, -pitch.halfLength + 0.6, pitch.halfLength - 0.6),
        spotZ: side * pitch.halfWidth,
      };
    }
    return null;
  }
}
