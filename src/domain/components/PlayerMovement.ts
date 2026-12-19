import { Vec2, approachAngle, headingOf, type ReadonlyVec2 } from '../math/Vec';

export interface MovementParams {
  readonly acceleration: number;
  readonly braking: number;
  readonly turnRate: number;
}

/**
 * Kinematic state of a player on the ground plane. Input changes the *desired*
 * velocity immediately; the actual velocity approaches it with bounded acceleration,
 * which gives weight without sluggishness.
 */
export class PlayerMovement {
  private readonly _position = new Vec2();
  private readonly _velocity = new Vec2();
  private _facing = 0;
  private readonly delta = new Vec2();

  get position(): ReadonlyVec2 {
    return this._position;
  }

  get velocity(): ReadonlyVec2 {
    return this._velocity;
  }

  get facing(): number {
    return this._facing;
  }

  get speed(): number {
    return this._velocity.length();
  }

  /**
   * Steers velocity toward `desired`. The braking limit applies to the component of
   * the change that opposes current motion, so reversing direction feels snappy.
   */
  steer(desired: ReadonlyVec2, params: MovementParams, dt: number): void {
    this.delta.copy(desired).sub(this._velocity);
    const opposing = this.delta.x * this._velocity.x + this.delta.z * this._velocity.z < 0;
    const limit = (opposing ? params.braking : params.acceleration) * dt;
    this.delta.clampLength(limit);
    this._velocity.add(this.delta);
    this._position.addScaled(this._velocity, dt);
  }

  /** Moves with an externally imposed velocity (lunges, dives, stumbles). */
  drive(velocityX: number, velocityZ: number, dt: number): void {
    this._velocity.set(velocityX, velocityZ);
    this._position.addScaled(this._velocity, dt);
  }

  /** Turns the body toward a heading at a bounded rate. */
  turnToward(heading: number, turnRate: number, dt: number): void {
    this._facing = approachAngle(this._facing, heading, turnRate * dt);
  }

  /** Faces the direction of travel when moving fast enough. */
  faceVelocity(turnRate: number, dt: number, minSpeed = 0.35): void {
    if (this._velocity.lengthSq() > minSpeed * minSpeed) {
      this.turnToward(headingOf(this._velocity.x, this._velocity.z), turnRate, dt);
    }
  }

  displace(dx: number, dz: number): void {
    this._position.x += dx;
    this._position.z += dz;
  }

  clamp(minX: number, maxX: number, minZ: number, maxZ: number): void {
    if (this._position.x < minX) {
      this._position.x = minX;
      if (this._velocity.x < 0) this._velocity.x = 0;
    } else if (this._position.x > maxX) {
      this._position.x = maxX;
      if (this._velocity.x > 0) this._velocity.x = 0;
    }
    if (this._position.z < minZ) {
      this._position.z = minZ;
      if (this._velocity.z < 0) this._velocity.z = 0;
    } else if (this._position.z > maxZ) {
      this._position.z = maxZ;
      if (this._velocity.z > 0) this._velocity.z = 0;
    }
  }

  teleport(x: number, z: number, facing: number): void {
    this._position.set(x, z);
    this._velocity.set(0, 0);
    this._facing = facing;
  }
}
