import { PhysicsConfig } from '../../config/PhysicsConfig';
import { surfaceOf } from '../../config/WeatherConfig';
import { Vec2, clamp, pointSegmentDistance, wrapAngle, type ReadonlyVec2 } from '../../domain/math/Vec';
import type { BallSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import type { TeamSide } from '../../domain/models/Types';
import { rollingDistanceAt } from './TrajectorySolver';

/**
 * Stateless spatial reasoning used by AI, passing, switching and goalkeepers.
 * Everything here reads snapshots only, so it is trivially testable.
 */

const G = PhysicsConfig.gravity;
const R = PhysicsConfig.ball.radius;

const isRolling = (ball: BallSnapshot): boolean => ball.grounded || (ball.y < R + 0.03 && Math.abs(ball.vy) < 0.4);

/** Time until an airborne ball first lands (0 if rolling). */
export const ballLandingTime = (ball: BallSnapshot): number => {
  if (isRolling(ball)) return 0;
  const h = Math.max(0, ball.y - R);
  return (ball.vy + Math.sqrt(ball.vy * ball.vy + 2 * G * h)) / G;
};

/** Predicted ground-plane ball position after `t` seconds (drag-approximated). */
export const predictBallPosition = (ball: BallSnapshot, t: number, out: Vec2): Vec2 => {
  const hs = Math.hypot(ball.vx, ball.vz);
  if (hs < 1e-6) return out.set(ball.x, ball.z);
  const dx = ball.vx / hs;
  const dz = ball.vz / hs;
  if (isRolling(ball)) {
    const d = rollingDistanceAt(hs, t, surfaceOf(ball));
    return out.set(ball.x + dx * d, ball.z + dz * d);
  }
  const land = ballLandingTime(ball);
  const airFactor = 0.92; // drag over a typical flight
  if (t <= land) return out.set(ball.x + ball.vx * t * airFactor, ball.z + ball.vz * t * airFactor);
  const airDist = hs * land * airFactor;
  const rollDist = rollingDistanceAt(hs * 0.7, t - land, surfaceOf(ball));
  return out.set(ball.x + dx * (airDist + rollDist), ball.z + dz * (airDist + rollDist));
};

/** Predicted ball height after `t` seconds (ignores bounces after the first landing). */
export const predictBallHeight = (ball: BallSnapshot, t: number): number => {
  if (isRolling(ball)) return R;
  return Math.max(R, ball.y + ball.vy * t - 0.5 * G * t * t);
};

/** Typical player acceleration (m/s²) for team-level estimates (attributes refine individual play). */
export const NOMINAL_ACCEL = 13;
/** Seconds before a player reacts and starts moving toward a new target. */
export const REACTION_TIME = 0.1;

/** Distance covered in `t` seconds from speed `v0`, accelerating at `accel` up to `vmax`. */
export const reachDistance = (t: number, v0: number, vmax: number, accel: number = NOMINAL_ACCEL): number => {
  if (t <= 0) return 0;
  const v = clamp(v0, 0, vmax);
  const tAcc = (vmax - v) / accel;
  if (t <= tAcc) return v * t + 0.5 * accel * t * t;
  return v * tAcc + 0.5 * accel * tAcc * tAcc + vmax * (t - tAcc);
};

/** Time to cover `dist` from speed `v0` under the same acceleration-limited model. */
export const runTime = (dist: number, v0: number, vmax: number, accel: number = NOMINAL_ACCEL): number => {
  if (dist <= 0) return 0;
  const v = clamp(v0, 0, vmax);
  const tAcc = (vmax - v) / accel;
  const dAcc = v * tAcc + 0.5 * accel * tAcc * tAcc;
  if (dist <= dAcc) return (-v + Math.sqrt(v * v + 2 * accel * dist)) / accel;
  return tAcc + (dist - dAcc) / vmax;
};

/**
 * When a player can arrive at a point: reaction, then an accelerating run that starts
 * from his current velocity toward it (running the other way costs the time to stop),
 * plus a small turning penalty. Better than distance / top speed for short distances,
 * where a standing player never reaches top speed and a runner already has it.
 */
export const arrivalTime = (player: PlayerSnapshot, x: number, z: number, maxSpeed: number, accel: number = NOMINAL_ACCEL): number => {
  const dx = x - player.x;
  const dz = z - player.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return 0;
  const along = (player.vx * dx + player.vz * dz) / dist;
  const turn = Math.abs(wrapAngle(Math.atan2(dz, dx) - player.facing)) / Math.PI;
  const stop = along < 0 ? -along / accel : 0;
  return REACTION_TIME + stop + runTime(dist, Math.max(0, along), maxSpeed, accel) + turn * 0.15;
};

/** Rough time for a player to reach a point: run time + reaction + turning penalty. */
export const timeToReach = (player: PlayerSnapshot, x: number, z: number, maxSpeed: number, reaction = 0.12): number => {
  const dx = x - player.x;
  const dz = z - player.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.05) return 0;
  const turn = Math.abs(wrapAngle(Math.atan2(dz, dx) - player.facing)) / Math.PI;
  // Current velocity toward the target gives a head start.
  const along = (player.vx * dx + player.vz * dz) / dist;
  const accelBonus = clamp(along / maxSpeed, -0.5, 1) * 0.18;
  return dist / maxSpeed + reaction + turn * 0.22 - accelBonus;
};

export interface Interception {
  time: number;
  x: number;
  z: number;
}

const scratch = new Vec2();

/** Earliest point where the player can meet the ball (feet height), or the ball's resting point. */
export const findInterception = (
  player: PlayerSnapshot,
  ball: BallSnapshot,
  maxSpeed: number,
  reach = 0.6,
  horizon = 3,
): Interception => {
  for (let t = 0; t <= horizon; t += 0.05) {
    predictBallPosition(ball, t, scratch);
    if (predictBallHeight(ball, t) > 1.0) continue;
    const dx = scratch.x - player.x;
    const dz = scratch.z - player.z;
    const dist = Math.hypot(dx, dz);
    const along = dist > 1e-6 ? (player.vx * dx + player.vz * dz) / dist : 0;
    // Running the other way first costs the time to stop.
    const go = t - REACTION_TIME - (along < 0 ? -along / NOMINAL_ACCEL : 0);
    if (dist - reach <= reachDistance(go, Math.max(0, along), maxSpeed)) return { time: t, x: scratch.x, z: scratch.z };
  }
  predictBallPosition(ball, horizon, scratch);
  return { time: horizon + Math.hypot(scratch.x - player.x, scratch.z - player.z) / maxSpeed, x: scratch.x, z: scratch.z };
};

export const nearestPlayerTo = (
  players: readonly PlayerSnapshot[],
  x: number,
  z: number,
  filter: (p: PlayerSnapshot) => boolean,
): { player: PlayerSnapshot | null; distance: number } => {
  let best: PlayerSnapshot | null = null;
  let bestD = Infinity;
  for (const p of players) {
    if (!filter(p)) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return { player: best, distance: bestD };
};

/** Distance from (x, z) to the nearest player of `side` (Infinity if none). */
export const nearestOpponentDistance = (players: readonly PlayerSnapshot[], x: number, z: number, side: TeamSide): number =>
  nearestPlayerTo(players, x, z, (p) => p.side === side).distance;

/** Somebody this close to the line of a pass (m) has a leg in it, and then it gets through about one time in ten. */
const LEGS = 0.95;
const BLOCKED = 0.9;

/**
 * Probability-like risk (0–1) that an opponent intercepts a pass travelling from
 * `from` to `to`. Compares when the ball reaches each point of the lane with how
 * quickly the nearest opponents can get there. Lofted passes are only vulnerable
 * near the landing zone.
 */
export const passLaneRisk = (
  from: ReadonlyVec2,
  to: ReadonlyVec2,
  averageBallSpeed: number,
  opponents: readonly PlayerSnapshot[],
  lofted: boolean,
): number => {
  const length = Math.hypot(to.x - from.x, to.z - from.z);
  if (length < 1e-3) return 0;
  let risk = 0;
  for (const o of opponents) {
    const { distance, t } = pointSegmentDistance(o, from, to);
    if (t < 0.04) continue;
    if (lofted && t < 0.8) continue;
    const tBall = (t * length) / Math.max(3, averageBallSpeed);
    const reach = o.isGoalkeeper ? 1.1 : 0.75;
    const tOpp = Math.max(0, distance - reach) / 6.2 + 0.12;
    const margin = tBall - tOpp;
    // A man standing in the way is in the way, however little time the ball leaves him: it hits him.
    const blocked = lofted ? 0 : BLOCKED * clamp((LEGS - distance) / 0.3, 0, 1);
    const r = Math.max(blocked, 1 / (1 + Math.exp(-margin * 7)));
    if (r > risk) risk = r;
  }
  return risk;
};
