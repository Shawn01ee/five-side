import { GameplayConfig } from '../../config/GameplayConfig';
import { clamp, pointSegmentDistance } from '../../domain/math/Vec';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { PlayerAttributes } from '../../domain/models/PlayerAttributes';
import type { PassStyle } from '../../domain/models/PlayerCommand';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { AttackDirection, PlayerId } from '../../domain/models/Types';
import { evaluatePassOptions, type PassPlan, type PassingTuning } from '../actions/PassingSystem';
import { nearestOpponentDistance } from '../physics/SpatialQueries';
import type { PatternPass } from './AttackPatterns';

/**
 * Normalised utility scores for the ball carrier's options. Pure functions of the
 * snapshot, so decisions are reproducible and testable. Scores are roughly 0–1.5; the
 * controller adds commitment and cooldowns on top to keep behaviour stable.
 */

export interface ShotOption {
  readonly utility: number;
  readonly distance: number;
}

export interface PassOption {
  readonly utility: number;
  readonly style: PassStyle;
  readonly plan: PassPlan;
  readonly targetId?: PlayerId;
}

export interface DribbleOption {
  readonly utility: number;
  readonly dirX: number;
  readonly dirZ: number;
  /** Free metres ahead along the chosen direction. */
  readonly space: number;
}

const opponentsOf = (s: MatchSnapshot, self: PlayerSnapshot): PlayerSnapshot[] => s.players.filter((p) => p.side !== self.side && !p.sentOff);

/** Pressure 0–1 from the closest opponent. */
export const carrierPressure = (s: MatchSnapshot, self: PlayerSnapshot): number => {
  const d = nearestOpponentDistance(opponentsOf(s, self), self.x, self.z, self.side === 'home' ? 'away' : 'home');
  return 1 - clamp((d - 0.8) / 2.4, 0, 1);
};

export const evaluateShot = (
  s: MatchSnapshot,
  self: PlayerSnapshot,
  dir: AttackDirection,
  pitch: PitchGeometry,
  attributes: PlayerAttributes,
  range: number = GameplayConfig.ai.shootRange,
): ShotOption => {
  const goalX = dir * pitch.halfLength;
  const dx = Math.abs(goalX - self.x);
  const distance = Math.hypot(goalX - self.x, self.z);
  if (distance > range || (self.x - goalX) * dir > 0) return { utility: -1, distance };

  // Angular width of the goal mouth as seen from the ball.
  const gw = pitch.goalHalfWidth;
  const width = Math.abs(Math.atan2(gw - self.z, dx) - Math.atan2(-gw - self.z, dx));
  const angle = clamp(width / 0.45, 0, 1);

  // Bodies in the shooting lane (the keeper is beaten by placement, not counted as a block).
  let blocks = 0;
  const from = { x: self.x, z: self.z };
  const to = { x: goalX, z: 0 };
  for (const o of opponentsOf(s, self)) {
    if (o.isGoalkeeper) continue;
    const { distance: d, t } = pointSegmentDistance(o, from, to);
    if (t > 0.05 && t < 0.95 && d < 0.9) blocks += 1 - d / 0.9;
  }
  const utility = 0.9 * (1 - distance / range) + 0.8 * angle + 0.3 * attributes.shooting01 - 0.55 * blocks + (distance < 7 ? 0.25 : 0);
  return { utility, distance };
};

export const evaluatePasses = (
  s: MatchSnapshot,
  self: PlayerSnapshot,
  dir: AttackDirection,
  pitch: PitchGeometry,
  pattern?: PatternPass | null,
  /** What the next pass of a combination is worth on top. */
  comboBonus: number = GameplayConfig.ai.comboBonus,
  tuning: PassingTuning = GameplayConfig.passing,
): PassOption | null => {
  let best: PassOption | null = null;
  for (const style of ['ground', 'through', 'lofted'] as const) {
    const plan = evaluatePassOptions({
      snapshot: s,
      passer: self,
      aim: null,
      style,
      attackDirection: dir,
      halfLength: pitch.halfLength,
      halfWidth: pitch.halfWidth,
    }, tuning);
    if (!plan) continue;
    // Lofted passes are a last resort (four in five are lost), and a through ball has to be worth it (every other one is).
    const styleBias = style === 'lofted' ? -0.85 : style === 'through' ? -0.22 : 0;
    const utility = clamp((plan.utility - 1.0) / 2.6, -1, 1.4) + styleBias;
    if (!best || utility > best.utility) best = { utility, style, plan };
  }
  if (pattern) {
    const plan = evaluatePassOptions({
      snapshot: s,
      passer: self,
      aim: null,
      style: pattern.style,
      attackDirection: dir,
      halfLength: pitch.halfLength,
      halfWidth: pitch.halfWidth,
      onlyId: pattern.receiverId,
    });
    if (plan && plan.risk < 0.52) {
      // Give the combination a chance while still letting a clear shot or dribble win.
      const utility = clamp((plan.utility - 1.0) / 2.6, -1, 1.4) + comboBonus;
      if (!best || utility > best.utility) return { utility, style: pattern.style, plan, targetId: pattern.receiverId };
    }
  }
  return best;
};

const DRIBBLE_ANGLES = [-1.3, -0.85, -0.45, 0, 0.45, 0.85, 1.3];

export const evaluateDribble = (
  s: MatchSnapshot,
  self: PlayerSnapshot,
  dir: AttackDirection,
  pitch: PitchGeometry,
  attributes: PlayerAttributes,
  /** What it is worth to take the ball away from the middle, toward the touchline. */
  outside = 0,
): DribbleOption => {
  const opponents = opponentsOf(s, self);
  const oppSide = self.side === 'home' ? 'away' : 'home';
  const goalX = dir * pitch.halfLength;
  const base = Math.atan2(-self.z, goalX - self.x);
  // Down the wing until the ball is level with the area; from there on, inside.
  const wing = (self.x * dir < pitch.halfLength - 6 ? 1 : 0) * Math.sign(self.z || 1);
  let best: DribbleOption = { utility: -Infinity, dirX: dir, dirZ: 0, space: 0 };
  for (const offset of DRIBBLE_ANGLES) {
    const a = base + offset;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    // Free space along the ray: sample points ahead.
    let space = 5;
    for (let step = 1; step <= 5; step++) {
      const px = self.x + dx * step;
      const pz = self.z + dz * step;
      if (Math.abs(pz) > pitch.halfWidth - 0.5 || Math.abs(px) > pitch.halfLength - 0.3) {
        space = Math.min(space, step - 1);
        break;
      }
      if (nearestOpponentDistance(opponents, px, pz, oppSide) < 1.1 + step * 0.15) {
        space = Math.min(space, step - 1);
        break;
      }
    }
    const progress = dx * dir;
    const utility = 0.18 * space + 0.35 * progress + 0.25 * attributes.dribbling01 - 0.1 * Math.abs(offset) + outside * wing * dz;
    if (utility > best.utility) best = { utility, dirX: dx, dirZ: dz, space };
  }
  return best;
};
