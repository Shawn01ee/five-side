import type { ReadonlyVec2, ReadonlyVec3 } from '../math/Vec';
import type { AttackDirection, TeamSide } from '../models/Types';

export type RuleDecision =
  | { readonly type: 'goal'; readonly goalSign: 1 | -1; readonly scoringSide: TeamSide }
  | {
      readonly type: 'outOfPlay';
      readonly restart: 'kickIn' | 'corner' | 'goalClearance';
      readonly side: TeamSide;
      readonly spotX: number;
      readonly spotZ: number;
    };

export interface TackleRestart {
  readonly type: 'freeKick' | 'penalty';
  readonly side: TeamSide;
  readonly spotX: number;
  readonly spotZ: number;
}

export interface BallRuleContext {
  readonly previous: ReadonlyVec3;
  readonly current: ReadonlyVec3;
  readonly ballRadius: number;
  readonly lastTouchSide: TeamSide | null;
  readonly attackDirection: { readonly home: AttackDirection; readonly away: AttackDirection };
}

/** Football rules as a replaceable policy (futsal-style now, other rule sets later). */
export interface IMatchRules {
  evaluateBall(context: BallRuleContext): RuleDecision | null;
  evaluateTackleFoul(offenderSide: TeamSide, ownGoalSign: AttackDirection, spot: ReadonlyVec2): TackleRestart;
}
