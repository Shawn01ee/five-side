import { smoothstep, wrapAngle } from '../math/Vec';

/**
 * How a body runs, as rules the movement system applies (all numbers live in
 * `GameplayConfig.movement`).
 *
 * What the sports-science literature supports, and what this follows:
 *  - Players run forward. Elite footballers spend only about 3-4 % of a match running
 *    backward (against roughly 1 % sprinting forward), and nobody sprints sideways or
 *    backwards: backward and side-shuffle running are slow, short and defensive.
 *  - Cuts of 45-90° are prepared: players shed speed over several steps *before* the turn
 *    (4 m and 7 m ahead of 45° and 90° cuts in one soccer study), so a sharp change of
 *    direction at speed costs speed and takes time.
 * The exact backward and sideways ratios were not available as verified figures; the
 * values in the config are engineering estimates in the commonly quoted range and are
 * meant to be tuned.
 */

export interface BodyTuning {
  /** Top speed of running sideways, as a fraction of forward. */
  readonly lateralSpeedFactor: number;
  /** Top speed of running backward, as a fraction of forward. */
  readonly backwardSpeedFactor: number;
  /** Below this speed (m/s) a player may face something other than where he runs (a defender jockeying, a keeper). */
  readonly travelFacingFrom: number;
  /** From this speed the body faces its direction of travel completely. */
  readonly travelFacingFull: number;
  /** Turning slows with speed: the turn rate loses this fraction at top sprint. */
  readonly turnSpeedLoss: number;
}

/** Fraction of forward speed allowed when the desired direction is `angle` off the facing. */
export const directionalSpeedFactor = (angle: number, body: BodyTuning): number => {
  const a = Math.abs(wrapAngle(angle));
  if (a <= 0.35) return 1; // within about 20° is simply running forward
  const quarter = Math.PI / 2;
  if (a <= quarter) return 1 + (body.lateralSpeedFactor - 1) * ((a - 0.35) / (quarter - 0.35));
  return body.lateralSpeedFactor + (body.backwardSpeedFactor - body.lateralSpeedFactor) * ((a - quarter) / (Math.PI - quarter));
};

/** Turn rate (rad/s) at a given speed: quick on the spot, slower the faster he runs. */
export const bodyTurnRate = (standingRate: number, speed: number, topSpeed: number, body: BodyTuning): number =>
  standingRate * (1 - body.turnSpeedLoss * Math.min(1, Math.max(0, speed / Math.max(topSpeed, 1e-6))));

/**
 * The heading the body should turn toward: the thing he is looking at when slow, and the
 * way he is running when fast (blended between), so nobody runs at pace facing elsewhere.
 */
export const bodyHeading = (lookHeading: number, travelHeading: number, speed: number, body: BodyTuning): number => {
  const w = smoothstep(body.travelFacingFrom, body.travelFacingFull, speed);
  if (w <= 0) return lookHeading;
  if (w >= 1) return travelHeading;
  return Math.atan2(Math.sin(lookHeading) * (1 - w) + Math.sin(travelHeading) * w, Math.cos(lookHeading) * (1 - w) + Math.cos(travelHeading) * w);
};
