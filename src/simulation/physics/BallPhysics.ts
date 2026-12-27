import { PhysicsConfig } from '../../config/PhysicsConfig';
import { DRY_SURFACE, surfaceOf, type RollSurface } from '../../config/WeatherConfig';
import type { Ball } from '../../domain/entities/Ball';
import { Vec3, clamp, type ReadonlyVec3 } from '../../domain/math/Vec';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';

export type BallContactType = 'post' | 'crossbar' | 'net' | 'bounce' | 'board';

export interface BallContact {
  type: BallContactType;
  /** Normal impact speed (m/s). */
  speed: number;
  x: number;
  y: number;
  z: number;
  goalSign: 1 | -1 | 0;
}

/** Capsule segment used for posts and crossbars. */
interface FrameBar {
  readonly ax: number;
  readonly ay: number;
  readonly az: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly crossbar: boolean;
  readonly goalSign: 1 | -1;
}

/** Axis-aligned, bounded, two-sided net panel. */
interface NetPanel {
  readonly axis: 'x' | 'y' | 'z';
  readonly offset: number;
  /** Bounds on the two remaining axes, in x/y/z order skipping `axis`. */
  readonly min1: number;
  readonly max1: number;
  readonly min2: number;
  readonly max2: number;
  readonly goalSign: 1 | -1;
}

type BallPhysicsConfig = typeof PhysicsConfig;

/**
 * Lightweight analytic ball simulation: gravity, quadratic drag, Magnus curl, spin decay,
 * ground bounce and rolling resistance, plus collisions with posts, crossbars, nets and
 * the advertising boards. Fast balls are split into adaptive substeps so they cannot
 * tunnel through a 5 cm post.
 *
 * Player contact is handled by the ball-control systems, not here.
 */
export class BallPhysics {
  private readonly p = new Vec3();
  private readonly v = new Vec3();
  private readonly w = new Vec3();
  private readonly prev = new Vec3();
  private grounded = true;
  private surface: RollSurface = DRY_SURFACE;
  private readonly bars: FrameBar[] = [];
  private readonly panels: NetPanel[] = [];

  constructor(
    private readonly pitch: PitchGeometry,
    private readonly config: BallPhysicsConfig = PhysicsConfig,
  ) {
    this.buildGoalFrames();
  }

  /** Advances the ball by `dt`, appending any contacts to `contacts`. */
  step(ball: Ball, dt: number, contacts: BallContact[]): void {
    const cfg = this.config.ball;
    this.p.copy(ball.position);
    this.v.copy(ball.velocity);
    this.w.copy(ball.spin);
    this.surface = surfaceOf(ball);
    this.grounded = ball.grounded && this.p.y <= ball.radius + 1e-3 && this.v.y <= 0.05;

    const travel = this.v.length() * dt;
    const substeps = clamp(Math.ceil(travel / cfg.maxSubstepTravel), 1, cfg.maxSubsteps);
    const h = dt / substeps;
    for (let i = 0; i < substeps; i++) this.substep(ball.radius, h, contacts);

    ball.commitPhysicsStep(this.p, this.v, this.w, this.grounded);
  }

  private substep(r: number, h: number, contacts: BallContact[]): void {
    const cfg = this.config.ball;
    const p = this.p;
    const v = this.v;
    const w = this.w;
    this.prev.copy(p);

    if (this.grounded) {
      // Rolling: constant resistance plus linear damping, no vertical motion.
      const speed = Math.hypot(v.x, v.z);
      if (speed > 0) {
        let next = speed - (this.surface.rollingDeceleration + this.surface.rollingDamping * speed) * h;
        if (next < cfg.stopSpeed) next = 0;
        const s = next / speed;
        v.x *= s;
        v.z *= s;
      }
      v.y = 0;
      p.x += v.x * h;
      p.z += v.z * h;
      p.y = r;
      // Rolling without slipping: ω × ŷ = v / r.
      w.x = v.z / r;
      w.z = -v.x / r;
      w.y *= Math.exp(-cfg.groundSpinDecay * h);
    } else {
      const speed = v.length();
      const drag = cfg.airDrag * speed;
      // Magnus acceleration: k (ω × v)
      const mx = cfg.magnus * (w.y * v.z - w.z * v.y);
      const my = cfg.magnus * (w.z * v.x - w.x * v.z);
      const mz = cfg.magnus * (w.x * v.y - w.y * v.x);
      v.x += (-drag * v.x + mx) * h;
      v.y += (-drag * v.y + my - this.config.gravity) * h;
      v.z += (-drag * v.z + mz) * h;
      p.x += v.x * h;
      p.y += v.y * h;
      p.z += v.z * h;
      const decay = Math.exp(-cfg.airSpinDecay * h);
      w.x *= decay;
      w.y *= decay;
      w.z *= decay;

      if (p.y <= r) {
        p.y = r;
        const impact = -v.y;
        if (impact > cfg.settleSpeed) {
          v.y = impact * this.surface.bounceRestitution;
          v.x *= 1 - this.surface.bounceFriction;
          v.z *= 1 - this.surface.bounceFriction;
          contacts.push({ type: 'bounce', speed: impact, x: p.x, y: p.y, z: p.z, goalSign: 0 });
        } else {
          v.y = 0;
          this.grounded = true;
        }
      }
    }

    this.collideFrames(r, contacts);
    this.collideNets(r, contacts);
    this.collideBoards(r, contacts);
  }

  private collideFrames(r: number, contacts: BallContact[]): void {
    const p = this.p;
    const v = this.v;
    const minDist = r + this.config.goal.postRadius;
    for (const bar of this.bars) {
      const abx = bar.bx - bar.ax;
      const aby = bar.by - bar.ay;
      const abz = bar.bz - bar.az;
      const lenSq = abx * abx + aby * aby + abz * abz;
      const t = clamp(((p.x - bar.ax) * abx + (p.y - bar.ay) * aby + (p.z - bar.az) * abz) / lenSq, 0, 1);
      const cx = bar.ax + abx * t;
      const cy = bar.ay + aby * t;
      const cz = bar.az + abz * t;
      let nx = p.x - cx;
      let ny = p.y - cy;
      let nz = p.z - cz;
      const dist = Math.hypot(nx, ny, nz);
      if (dist >= minDist || dist < 1e-9) continue;
      nx /= dist;
      ny /= dist;
      nz /= dist;
      p.x = cx + nx * minDist;
      p.y = cy + ny * minDist;
      p.z = cz + nz * minDist;
      const vn = v.x * nx + v.y * ny + v.z * nz;
      if (vn < 0) {
        const j = (1 + this.config.goal.postRestitution) * vn;
        v.x -= j * nx;
        v.y -= j * ny;
        v.z -= j * nz;
        if (v.y > 0.3) this.grounded = false;
        if (-vn > 1.2) {
          contacts.push({ type: bar.crossbar ? 'crossbar' : 'post', speed: -vn, x: cx, y: cy, z: cz, goalSign: bar.goalSign });
        }
      }
    }
  }

  private collideNets(r: number, contacts: BallContact[]): void {
    const p = this.p;
    const v = this.v;
    const prev = this.prev;
    const cfg = this.config.goal;
    for (const panel of this.panels) {
      const axis = panel.axis;
      const d = p[axis] - panel.offset;
      if (Math.abs(d) >= r) continue;
      const c1 = axis === 'x' ? p.y : p.x;
      const c2 = axis === 'z' ? p.y : p.z;
      if (c1 < panel.min1 || c1 > panel.max1 || c2 < panel.min2 || c2 > panel.max2) continue;
      // Nets are two-sided: the side the ball came from decides the push-out direction.
      const prevD = prev[axis] - panel.offset;
      const side = prevD !== 0 ? Math.sign(prevD) : Math.sign(d) || 1;
      p[axis] = panel.offset + side * r;
      const vn = v[axis] * side;
      if (vn < 0) {
        const impact = -vn;
        v[axis] = Math.min(impact * cfg.netRestitution, cfg.netMaxRebound) * side;
        const keep = 1 - cfg.netTangentialDamping;
        if (axis !== 'x') v.x *= keep;
        if (axis !== 'y') v.y *= keep;
        if (axis !== 'z') v.z *= keep;
        if (impact > 1.5) {
          contacts.push({ type: 'net', speed: impact, x: p.x, y: p.y, z: p.z, goalSign: panel.goalSign });
        }
      }
      if (axis === 'y' && side > 0) this.grounded = false;
    }
  }

  /** Boards and an outer stand limit stop a ball that is already out of play. */
  private collideBoards(r: number, contacts: BallContact[]): void {
    const p = this.p;
    const v = this.v;
    const e = this.config.boards.restitution;
    const boardHeight = 0.95;
    if (p.y < boardHeight + r) {
      const bx = this.pitch.boardsHalfLength - r;
      const bz = this.pitch.boardsHalfWidth - r;
      if (Math.abs(p.x) > bx && Math.abs(this.prev.x) <= bx + 1e-6) {
        const s = Math.sign(p.x);
        p.x = s * bx;
        if (v.x * s > 0) {
          contacts.push({ type: 'board', speed: Math.abs(v.x), x: p.x, y: p.y, z: p.z, goalSign: 0 });
          v.x = -v.x * e;
          v.z *= 0.6;
        }
      }
      if (Math.abs(p.z) > bz && Math.abs(this.prev.z) <= bz + 1e-6) {
        const s = Math.sign(p.z);
        p.z = s * bz;
        if (v.z * s > 0) {
          contacts.push({ type: 'board', speed: Math.abs(v.z), x: p.x, y: p.y, z: p.z, goalSign: 0 });
          v.z = -v.z * e;
          v.x *= 0.6;
        }
      }
    }
    const limitX = this.pitch.boardsHalfLength + 6;
    const limitZ = this.pitch.boardsHalfWidth + 6;
    if (Math.abs(p.x) > limitX) {
      p.x = Math.sign(p.x) * limitX;
      v.x = 0;
    }
    if (Math.abs(p.z) > limitZ) {
      p.z = Math.sign(p.z) * limitZ;
      v.z = 0;
    }
  }

  private buildGoalFrames(): void {
    const { halfLength: L, goalHalfWidth: gw, goalHeight: gh, goalDepth: depth } = this.pitch;
    const postR = this.config.goal.postRadius;
    for (const sign of [1, -1] as const) {
      // Posts sit just behind the goal line so their front face is on the line.
      const x = sign * (L + postR);
      this.bars.push({ ax: x, ay: 0, az: -gw - postR, bx: x, by: gh, bz: -gw - postR, crossbar: false, goalSign: sign });
      this.bars.push({ ax: x, ay: 0, az: gw + postR, bx: x, by: gh, bz: gw + postR, crossbar: false, goalSign: sign });
      this.bars.push({ ax: x, ay: gh + postR, az: -gw - postR, bx: x, by: gh + postR, bz: gw + postR, crossbar: true, goalSign: sign });

      const front = sign * L;
      const back = sign * (L + depth);
      const xMin = Math.min(front, back);
      const xMax = Math.max(front, back);
      this.panels.push({ axis: 'x', offset: back, min1: 0, max1: gh, min2: -gw, max2: gw, goalSign: sign });
      this.panels.push({ axis: 'z', offset: -gw, min1: xMin, max1: xMax, min2: 0, max2: gh, goalSign: sign });
      this.panels.push({ axis: 'z', offset: gw, min1: xMin, max1: xMax, min2: 0, max2: gh, goalSign: sign });
      this.panels.push({ axis: 'y', offset: gh, min1: xMin, max1: xMax, min2: -gw, max2: gw, goalSign: sign });
    }
  }
}

/**
 * Where a ball in flight first touches the ground, integrating the same air model as
 * `BallPhysics` (gravity, quadratic drag, Magnus lift and curl, spin decay) without
 * collisions. Returns false if it is not airborne or stays up beyond `horizon` seconds.
 */
export const predictLanding = (
  position: ReadonlyVec3,
  velocity: ReadonlyVec3,
  spin: ReadonlyVec3,
  out: { x: number; z: number; t: number },
  config: BallPhysicsConfig = PhysicsConfig,
  horizon = 4,
): boolean => {
  const cfg = config.ball;
  const r = cfg.radius;
  let px = position.x;
  let py = position.y;
  let pz = position.z;
  let vx = velocity.x;
  let vy = velocity.y;
  let vz = velocity.z;
  let wx = spin.x;
  let wy = spin.y;
  let wz = spin.z;
  if (py <= r + 1e-3 && vy <= 0.05) return false;
  const h = 1 / 240;
  const decay = Math.exp(-cfg.airSpinDecay * h);
  for (let t = 0; t < horizon; t += h) {
    const drag = cfg.airDrag * Math.hypot(vx, vy, vz);
    const mx = cfg.magnus * (wy * vz - wz * vy);
    const my = cfg.magnus * (wz * vx - wx * vz);
    const mz = cfg.magnus * (wx * vy - wy * vx);
    vx += (-drag * vx + mx) * h;
    vy += (-drag * vy + my - config.gravity) * h;
    vz += (-drag * vz + mz) * h;
    px += vx * h;
    py += vy * h;
    pz += vz * h;
    wx *= decay;
    wy *= decay;
    wz *= decay;
    if (py <= r) {
      out.x = px;
      out.z = pz;
      out.t = t + h;
      return true;
    }
  }
  return false;
};

