import type { PreferredFoot } from '../models/PlayerIdentity';

/**
 * Which foot strikes a ball sent in direction (dirX, dirZ) by a player facing `facing`.
 *
 * The strong foot sends the ball forward or across the body (a right-footer's inside
 * of the foot plays to the left). Only a ball that must go sharply to the strong-foot
 * side, more than `openAngle` off the facing, needs the weak foot: a right-footer
 * running down the left wing has to cut inside, as in real football.
 */
export const usesWeakFoot = (facing: number, dirX: number, dirZ: number, preferred: PreferredFoot, openAngle: number): boolean => {
  const fx = Math.cos(facing);
  const fz = Math.sin(facing);
  // Positive = to the player's right (y up: right of +x is +z).
  const rel = Math.atan2(fx * dirZ - fz * dirX, fx * dirX + fz * dirZ);
  return preferred === 'left' ? rel < -openAngle : rel > openAngle;
};

/** Error and pace factors for a weak-foot strike, from the weak-foot rating (0..1). */
export const weakFootPenalty = (weakFoot01: number): number => 1 - Math.min(1, Math.max(0, weakFoot01));
