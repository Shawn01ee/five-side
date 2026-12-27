import { PhysicsConfig } from '../../config/PhysicsConfig';
import { surfaceOf } from '../../config/WeatherConfig';
import type { BallSnapshot } from '../../domain/models/MatchSnapshot';

export interface PlaneCrossing {
  /** Seconds until the ball reaches the plane. */
  readonly time: number;
  readonly z: number;
  readonly y: number;
}

const DT = 1 / 120;

/**
 * Predicts where a moving ball will cross the vertical plane x = `planeX`, using the
 * same gravity, drag and bounce model as BallPhysics (spin ignored). Returns null when
 * the ball is not heading for the plane or stops first.
 */
export const predictPlaneCrossing = (ball: BallSnapshot, planeX: number, horizon = 2): PlaneCrossing | null => {
  const cfg = PhysicsConfig.ball;
  const surface = surfaceOf(ball);
  const r = cfg.radius;
  if (Math.abs(ball.vx) < 0.3 || (planeX - ball.x) * ball.vx <= 0) return null;
  let x = ball.x;
  let y = ball.y;
  let z = ball.z;
  let vx = ball.vx;
  let vy = ball.vy;
  let vz = ball.vz;
  let grounded = ball.grounded && y <= r + 1e-3 && vy <= 0.05;
  for (let t = 0; t < horizon; t += DT) {
    const px = x;
    const py = y;
    const pz = z;
    if (grounded) {
      const speed = Math.hypot(vx, vz);
      if (speed < cfg.stopSpeed) return null;
      const next = Math.max(0, speed - (surface.rollingDeceleration + surface.rollingDamping * speed) * DT);
      vx *= next / speed;
      vz *= next / speed;
      x += vx * DT;
      z += vz * DT;
    } else {
      const speed = Math.hypot(vx, vy, vz);
      const drag = cfg.airDrag * speed;
      vx -= drag * vx * DT;
      vy -= (drag * vy + PhysicsConfig.gravity) * DT;
      vz -= drag * vz * DT;
      x += vx * DT;
      y += vy * DT;
      z += vz * DT;
      if (y <= r) {
        y = r;
        const impact = -vy;
        if (impact > cfg.settleSpeed) {
          vy = impact * surface.bounceRestitution;
          vx *= 1 - surface.bounceFriction;
          vz *= 1 - surface.bounceFriction;
        } else {
          vy = 0;
          grounded = true;
        }
      }
    }
    if ((x - planeX) * (px - planeX) <= 0 && x !== px) {
      const f = (planeX - px) / (x - px);
      return { time: t + DT * f, z: pz + (z - pz) * f, y: py + (y - py) * f };
    }
  }
  return null;
};
