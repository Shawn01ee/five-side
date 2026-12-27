import { PhysicsConfig } from '../../config/PhysicsConfig';
import { DRY_SURFACE, type RollSurface } from '../../config/WeatherConfig';
import { Vec3, clamp, type ReadonlyVec3 } from '../../domain/math/Vec';

/**
 * Pure trajectory maths shared by passing, shooting, AI prediction and goalkeepers.
 *
 * Rolling model (matches BallPhysics): dv/dt = -(c + k v)
 *   v(t) = (v0 + c/k) e^{-kt} - c/k
 *   s(t) = (v0 + c/k)(1 - e^{-kt}) / k - (c/k) t
 * Airborne solutions are found by short forward simulations of the same air model, so
 * passes and shots land where the physics will actually take them.
 */

const C = PhysicsConfig.ball.rollingDeceleration;
const K = PhysicsConfig.ball.rollingDamping;
const CK = C / K;

/** Time for a rolling ball starting at v0 to stop. */
export const rollingStopTime = (v0: number, on: RollSurface = DRY_SURFACE): number => {
  if (v0 <= 0) return 0;
  const ck = on.rollingDeceleration / on.rollingDamping;
  return Math.log((v0 + ck) / ck) / on.rollingDamping;
};

/** Distance rolled after time t (clamped at the stopping point). */
export const rollingDistanceAt = (v0: number, t: number, on: RollSurface = DRY_SURFACE): number => {
  if (v0 <= 0) return 0;
  const k = on.rollingDamping;
  const ck = on.rollingDeceleration / k;
  const tt = Math.min(t, rollingStopTime(v0, on));
  return ((v0 + ck) * (1 - Math.exp(-k * tt))) / k - ck * tt;
};

export const rollingSpeedAt = (v0: number, t: number): number => Math.max(0, (v0 + CK) * Math.exp(-K * t) - CK);

/** Total distance before the ball stops. */
export const rollingMaxDistance = (v0: number): number => rollingDistanceAt(v0, rollingStopTime(v0));

/** Distance travelled while slowing from v0 to va. */
const distanceBetweenSpeeds = (v0: number, va: number): number => (v0 - va) / K - (C / (K * K)) * Math.log((C + K * v0) / (C + K * va));

/** Initial speed so a rolling ball still moves at `arrivalSpeed` after `distance` metres. */
export const groundSpeedForDistance = (distance: number, arrivalSpeed: number): number => {
  if (distance <= 0) return arrivalSpeed;
  let lo = arrivalSpeed;
  let hi = 60;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (distanceBetweenSpeeds(mid, arrivalSpeed) < distance) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

/** Initial speed so a rolling ball covers `distance` in exactly `time` seconds (dribble touches). */
export const groundSpeedForTime = (distance: number, time: number): number => {
  if (distance <= 0 || time <= 0) return 0;
  const e = 1 - Math.exp(-K * time);
  const v0 = ((distance + CK * time) * K) / e - CK;
  return Math.max(0, v0);
};

/** Time a rolling ball needs to cover `distance`, or Infinity if it stops first. */
export const rollingTimeToDistance = (v0: number, distance: number): number => {
  if (distance <= 0) return 0;
  if (rollingMaxDistance(v0) < distance) return Infinity;
  let lo = 0;
  let hi = rollingStopTime(v0);
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (rollingDistanceAt(v0, mid) < distance) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

// ---------------------------------------------------------------------------
// Airborne flight (drag + Magnus + gravity), no collisions.
// ---------------------------------------------------------------------------

const FLIGHT_DT = 1 / 240;

export interface FlightSample {
  /** Height when the ball crosses the requested horizontal distance (or NaN if it landed first). */
  heightAtDistance: number;
  /** Lateral offset (perpendicular to the launch heading) at that distance. */
  lateralAtDistance: number;
  timeAtDistance: number;
  /** Horizontal distance at first landing (y back to radius). */
  landingDistance: number;
  landingTime: number;
}

/**
 * Simulates a flight in a local frame where the launch heading is +X. `sideSpin` is the
 * angular velocity around +Y. Stops at `targetDistance` or on landing.
 */
export const simulateFlight = (
  horizontalSpeed: number,
  verticalSpeed: number,
  sideSpin: number,
  targetDistance: number,
  startHeight: number = PhysicsConfig.ball.radius,
): FlightSample => {
  const cfg = PhysicsConfig.ball;
  const r = cfg.radius;
  let x = 0;
  let y = startHeight;
  let z = 0;
  let vx = horizontalSpeed;
  let vy = verticalSpeed;
  let vz = 0;
  let wy = sideSpin;
  let t = 0;
  const result: FlightSample = {
    heightAtDistance: Number.NaN,
    lateralAtDistance: 0,
    timeAtDistance: Number.NaN,
    landingDistance: Number.NaN,
    landingTime: Number.NaN,
  };
  for (let i = 0; i < 2400; i++) {
    const speed = Math.hypot(vx, vy, vz);
    const drag = cfg.airDrag * speed;
    // ω = (0, wy, 0): ω × v = (wy vz, 0, -wy vx)
    const mx = cfg.magnus * wy * vz;
    const mz = -cfg.magnus * wy * vx;
    const px = x;
    const py = y;
    const pz = z;
    vx += (-drag * vx + mx) * FLIGHT_DT;
    vy += (-drag * vy - PhysicsConfig.gravity) * FLIGHT_DT;
    vz += (-drag * vz + mz) * FLIGHT_DT;
    x += vx * FLIGHT_DT;
    y += vy * FLIGHT_DT;
    z += vz * FLIGHT_DT;
    wy *= Math.exp(-cfg.airSpinDecay * FLIGHT_DT);
    t += FLIGHT_DT;
    if (Number.isNaN(result.heightAtDistance) && x >= targetDistance) {
      const f = (targetDistance - px) / Math.max(1e-9, x - px);
      result.heightAtDistance = py + (y - py) * f;
      result.lateralAtDistance = pz + (z - pz) * f;
      result.timeAtDistance = t - FLIGHT_DT * (1 - f);
    }
    if (y <= r && vy < 0) {
      result.landingDistance = x;
      result.landingTime = t;
      break;
    }
    if (!Number.isNaN(result.heightAtDistance) && x > targetDistance + 2) break;
  }
  if (Number.isNaN(result.landingDistance)) {
    result.landingDistance = x;
    result.landingTime = t;
  }
  return result;
};

/**
 * Lofted pass: launch at `launchDeg`, solve the speed so the first bounce lands at
 * `distance`. Returns horizontal and vertical launch speeds.
 */
export const solveLofted = (distance: number, launchDeg: number): { horizontal: number; vertical: number } => {
  const a = (launchDeg * Math.PI) / 180;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  // Vacuum estimate, then correct for drag with a few secant iterations.
  let speed = Math.sqrt((distance * PhysicsConfig.gravity) / Math.max(0.1, Math.sin(2 * a)));
  for (let i = 0; i < 6; i++) {
    const landing = simulateFlight(speed * ca, speed * sa, 0, distance * 3).landingDistance;
    if (!Number.isFinite(landing) || landing <= 0) break;
    speed *= clamp(Math.sqrt(distance / landing), 0.7, 1.4);
  }
  speed = clamp(speed, 4, 30);
  return { horizontal: speed * ca, vertical: speed * sa };
};

/**
 * Aims a struck ball from `from` so that it passes through `target` with the given
 * launch speed and side spin, compensating for drag, gravity and curl. Writes the
 * resulting world-space velocity into `out`.
 */
export const solveStrike = (from: ReadonlyVec3, target: ReadonlyVec3, speed: number, sideSpin: number, out: Vec3): Vec3 => {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const distance = Math.max(0.5, Math.hypot(dx, dz));
  const baseHeading = Math.atan2(dz, dx);
  let yaw = 0;
  let pitch = Math.atan2(target.y - from.y, distance) + 0.04;
  for (let i = 0; i < 6; i++) {
    const sample = simulateFlight(speed * Math.cos(pitch), speed * Math.sin(pitch), sideSpin, distance, from.y);
    if (Number.isNaN(sample.heightAtDistance)) {
      pitch += 0.05; // landed short: aim higher
      continue;
    }
    const heightError = target.y - sample.heightAtDistance;
    pitch = clamp(pitch + Math.atan2(heightError, distance) * 0.95, -0.2, 1.2);
    // Spin drift is measured relative to the launch heading, so the yaw offset that
    // cancels it is absolute (not accumulated).
    yaw = clamp(Math.atan2(-sample.lateralAtDistance, distance), -0.6, 0.6);
    if (Math.abs(heightError) < 0.02) break;
  }
  const heading = baseHeading + yaw;
  const horizontal = speed * Math.cos(pitch);
  // Local frame: +X_local = heading, +Z_local = heading rotated +90° (toward +Z when heading = +X).
  out.set(Math.cos(heading) * horizontal, speed * Math.sin(pitch), Math.sin(heading) * horizontal);
  return out;
};
