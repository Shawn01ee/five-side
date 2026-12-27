import { Vec3, type ReadonlyVec3 } from '../math/Vec';

/**
 * The football. It owns its physical state; nothing outside may write position or
 * velocity except through these intentional operations. The ball is never parented to
 * a player — dribbling is a sequence of physical touches.
 */
export class Ball {
  private readonly _position = new Vec3();
  private readonly _velocity = new Vec3();
  private readonly _spin = new Vec3();
  private _grounded = true;

  /** `wet`: a rain-soaked court under it (it skids on and bounces lower). */
  constructor(readonly radius: number, readonly wet = false) {
    this._position.y = radius;
  }

  get position(): ReadonlyVec3 {
    return this._position;
  }
  get velocity(): ReadonlyVec3 {
    return this._velocity;
  }
  /** Angular velocity in rad/s (world axes). */
  get spin(): ReadonlyVec3 {
    return this._spin;
  }
  get grounded(): boolean {
    return this._grounded;
  }
  get speed(): number {
    return this._velocity.length();
  }
  get horizontalSpeed(): number {
    return this._velocity.horizontalLength();
  }

  /** Places the ball at rest (kick-offs, restarts). */
  placeAt(x: number, z: number, y = this.radius): void {
    this._position.set(x, Math.max(this.radius, y), z);
    this._velocity.set(0, 0, 0);
    this._spin.set(0, 0, 0);
    this._grounded = y <= this.radius + 1e-6;
  }

  /** A strike: replaces the velocity and spin (foot contact dominates prior motion). */
  kick(velocity: ReadonlyVec3, spin?: ReadonlyVec3): void {
    this._velocity.copy(velocity);
    if (spin) this._spin.copy(spin);
    else this._spin.set(0, 0, 0);
    if (velocity.y > 0.05) this._grounded = false;
  }

  /** Adds a change in velocity (deflections, nudges). */
  applyImpulse(deltaVelocity: ReadonlyVec3): void {
    this._velocity.add(deltaVelocity);
    if (this._velocity.y > 0.05) this._grounded = false;
  }

  /** Scales horizontal velocity (first-touch cushioning, settling under the sole). */
  dampHorizontal(factor: number): void {
    this._velocity.x *= factor;
    this._velocity.z *= factor;
  }

  /** Held by a goalkeeper: the ball follows the hands with no free motion. */
  holdAt(x: number, y: number, z: number): void {
    this._position.set(x, y, z);
    this._velocity.set(0, 0, 0);
    this._spin.set(0, 0, 0);
    this._grounded = false;
  }

  /** Called only by BallPhysics after integrating a step. Rejects corrupt values. */
  commitPhysicsStep(position: ReadonlyVec3, velocity: ReadonlyVec3, spin: ReadonlyVec3, grounded: boolean): void {
    if (
      !Number.isFinite(position.x + position.y + position.z) ||
      !Number.isFinite(velocity.x + velocity.y + velocity.z)
    ) {
      this._velocity.set(0, 0, 0);
      this._spin.set(0, 0, 0);
      return;
    }
    this._position.copy(position);
    this._velocity.copy(velocity);
    this._spin.copy(spin);
    this._grounded = grounded;
  }
}
