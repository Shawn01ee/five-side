import type { ReadonlyVec2 } from '../domain/math/Vec';
import type { AttackDirection } from '../domain/models/Types';

/** A point in the goal mouth: metres across (pitch z) and up. */
export interface GoalSpot {
  readonly z: number;
  readonly y: number;
}

/** How a penalty is played, by whoever takes or faces it. */
export const PenaltyTuning = {
  /** He starts this far behind the ball, runs up, and strikes it from here (metres). */
  runUp: 1.7,
  strikeFrom: 0.55,
  /** The user's power fills in this long (seconds): slower than in play, so it can be judged. */
  chargeTime: 1,
  /** The user's aim: metres a second across and up, and how close to the woodwork it goes. */
  aimSpeedAcross: 2.6,
  aimSpeedUp: 1.9,
  aimMargin: 0.16,
  /** Where the user's aim starts. */
  startHeight: 0.7,
  /** The harder it is struck the further it may stray (degrees), and a soft one rolls slowly enough to be seen. */
  spread: 1.2,
  spreadHard: 4.5,
  /** Lifting it is harder to control: this much more (as a fraction) for a ball under the bar. */
  spreadHigh: 0.9,
  hardFrom: 0.6,
  softPace: 0.72,
  /**
   * A dive: how far across, and how high the hands start. The user's then follow the ball (a share a
   * second), and his keeper stops pushing this far short of it.
   */
  diveAcross: 1.9,
  diveHeight: 0.8,
  handsFollow: 12,
  diveShort: 0.6,
  /** The CPU taker: seconds before he starts his run-up (and up to this much more). This close to the ball his body gives him away. */
  tellFrom: 1.35,
  wait: 1.2,
  waitSpread: 1.1,
  /** How often what his body says is a lie, and how often he picks the middle. */
  bluff: 0.15,
  middle: 0.1,
  /** How often he sees a keeper who has gone too early (this many seconds before), and puts it on the other side. */
  punish: 0.8,
  punishSeen: 0.16,
  /**
   * The CPU keeper: how often he picks a side as the leg swings instead of waiting to see, how far across
   * he goes, up to how long after the swing (seconds), and how often high.
   */
  guess: 0.76,
  guessAcross: 1.3,
  guessLate: 0.24,
  guessHigh: 0.42,
  /** Seconds the penalty view stays after the strike, after a goal, after a catch, and after a save that is not held. */
  viewAfterStrike: 1.5,
  viewAfterGoal: 0.8,
  viewAfterCatch: 0.9,
  viewAfterSave: 0.45,
} as const;

/** How far a penalty of this power, struck at this height, may stray, in degrees (on top of the taker's own error). */
export const penaltySpread = (power: number, height: number, goalHeight: number): number => {
  const t = PenaltyTuning;
  const hard = Math.max(0, (power - t.hardFrom) / (1 - t.hardFrom)) ** 1.5;
  return (t.spread + t.spreadHard * hard) * (1 + t.spreadHigh * Math.min(1, height / goalHeight));
};

/** What the user sees and does in a penalty, for the camera and the HUD. */
export interface PenaltyView {
  readonly role: 'taker' | 'keeper';
  /** Which goal: the sign of its x. */
  readonly goalSign: AttackDirection;
  readonly ballX: number;
  /** The taker's aim; null for the keeper. */
  readonly spot: GoalSpot | null;
  readonly charge: number;
  readonly struck: boolean;
}

/**
 * Right on the screen, as pitch z: the taker looks at the goal, the keeper looks away from it.
 * (`goalSign`: the goal the penalty is taken at.)
 */
export const acrossSign = (role: 'taker' | 'keeper', goalSign: AttackDirection): 1 | -1 => (role === 'taker' ? goalSign : (-goalSign as 1 | -1));

/** The taker is close enough to strike. */
export const atTheBall = (taker: ReadonlyVec2, ball: ReadonlyVec2): boolean => Math.hypot(ball.x - taker.x, ball.z - taker.z) <= PenaltyTuning.strikeFrom;

/** A unit direction from the ball to a spot in the goal, over the ground. */
export const towards = (from: ReadonlyVec2, goalX: number, spot: GoalSpot): { x: number; z: number } => {
  const dx = goalX - from.x;
  const dz = spot.z - from.z;
  const d = Math.hypot(dx, dz) || 1;
  return { x: dx / d, z: dz / d };
};
