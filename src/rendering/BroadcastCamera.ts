import { PerspectiveCamera, Vector3 } from 'three';
import { CameraConfig, type CameraPresetId } from '../config/CameraConfig';
import type { IScreenDirectionMapper } from '../domain/interfaces/IHumanInput';
import { clamp, dampFactor, type Vec2 } from '../domain/math/Vec';

/** One step of a critically damped spring: `x` goes to `to` in about `time` seconds, its speed `v` never jumps. */
export const follow = (x: number, v: number, to: number, time: number, dt: number): readonly [x: number, v: number] => {
  const w = 2 / time;
  const k = w * dt;
  const fade = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
  const off = x - to;
  const push = (v + w * off) * dt;
  return [to + (off + push) * fade, (v - w * push) * fade];
};

export interface CameraFocusInput {
  readonly ballX: number;
  readonly ballY: number;
  readonly ballZ: number;
  readonly ballVX: number;
  readonly ballVZ: number;
  /** Controlled (or most relevant) player, if any. */
  readonly playerX: number | null;
  readonly playerZ: number | null;
}

/**
 * Elevated sideline broadcast camera. Framing is derived from the preset's desired
 * visible pitch width, the field of view and the screen aspect, and every motion uses
 * frame-rate independent exponential damping — so it never steps or wobbles, even
 * under the pixel pipeline.
 *
 * It also defines the screen → pitch mapping for the arrow keys, which stays consistent
 * with what the user sees in every preset.
 */
export class BroadcastCamera implements IScreenDirectionMapper {
  readonly camera: PerspectiveCamera;
  private presetId: CameraPresetId = 'classic';
  private readonly focus = new Vector3();
  private readonly desired = new Vector3();
  /** Where he thinks the play is, and how fast the picture moves (m/s). */
  private readonly noticed = new Vector3();
  private vx = 0;
  private vz = 0;
  private readonly offset = new Vector3();
  private elevation: number;
  private yaw: number;
  private fov: number;
  private framing: number;
  private initialised = false;
  private overrideId: CameraPresetId | null = null;

  constructor() {
    const p = CameraConfig.presets.classic;
    this.camera = new PerspectiveCamera(p.fovDeg, 16 / 9, 0.5, 400);
    this.elevation = p.elevationDeg;
    this.yaw = p.yawDeg;
    this.fov = p.fovDeg;
    this.framing = p.framingWidth;
  }

  get preset(): CameraPresetId {
    return this.presetId;
  }

  get target(): Readonly<Vector3> {
    return this.focus;
  }

  setPreset(id: CameraPresetId): void {
    this.presetId = id;
  }

  cyclePreset(): CameraPresetId {
    const order = CameraConfig.order;
    const i = order.indexOf(this.presetId);
    this.presetId = order[(i + 1) % order.length]!;
    return this.presetId;
  }

  /** Temporarily show another preset (e.g. hold Tab for the tactical view). */
  setOverride(id: CameraPresetId | null): void {
    this.overrideId = id;
  }

  setAspect(aspect: number): void {
    if (Math.abs(this.camera.aspect - aspect) > 1e-6) {
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Jump straight to the framing (kick-offs, first frame). */
  snap(input: CameraFocusInput): void {
    this.initialised = false;
    this.update(input, 0);
  }

  update(input: CameraFocusInput, dt: number): void {
    const p = CameraConfig.presets[this.overrideId ?? this.presetId];
    const blend = this.initialised ? dampFactor(CameraConfig.presetBlendSharpness, dt) : 1;
    this.elevation += (p.elevationDeg - this.elevation) * blend;
    this.yaw += (p.yawDeg - this.yaw) * blend;
    this.fov += (p.fovDeg - this.fov) * blend;
    this.framing += (p.framingWidth - this.framing) * blend;

    // Focus: weighted ball / player with look-ahead along the ball's travel.
    const look = Math.min(CameraConfig.maxLookAhead, CameraConfig.lookAheadTime);
    let lx = input.ballVX * look;
    let lz = input.ballVZ * look;
    const ll = Math.hypot(lx, lz);
    if (ll > CameraConfig.maxLookAhead) {
      lx *= CameraConfig.maxLookAhead / ll;
      lz *= CameraConfig.maxLookAhead / ll;
    }
    const bx = input.ballX + lx;
    const bz = input.ballZ + lz;
    let fx = bx;
    let fz = bz;
    if (input.playerX !== null && input.playerZ !== null) {
      fx = bx * CameraConfig.ballWeight + input.playerX * CameraConfig.playerWeight;
      fz = bz * CameraConfig.ballWeight + input.playerZ * CameraConfig.playerWeight;
      // Keep the controlled player inside the visible width.
      const halfVisible = (this.framing / 2) * CameraConfig.playerVisibleFraction;
      if (input.playerX - fx > halfVisible) fx = input.playerX - halfVisible;
      if (fx - input.playerX > halfVisible) fx = input.playerX + halfVisible;
    }
    fx = clamp(fx, -p.focusLimitX, p.focusLimitX);
    fz = clamp(fz * 0.55 + p.focusOffsetZ, -p.focusLimitZ, p.focusLimitZ);
    this.desired.set(fx, 0, fz);

    if (!this.initialised) {
      this.focus.copy(this.desired);
      this.noticed.copy(this.desired);
      this.vx = this.vz = 0;
      this.initialised = true;
    } else {
      this.noticed.lerp(this.desired, dampFactor(CameraConfig.notice, dt));
      [this.focus.x, this.vx] = follow(this.focus.x, this.vx, this.noticed.x, CameraConfig.followX, dt);
      [this.focus.z, this.vz] = follow(this.focus.z, this.vz, this.noticed.z, CameraConfig.followZ, dt);
    }

    // Distance from the desired horizontal framing at the focus point.
    const vfov = (this.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const distance = clamp(this.framing / 2 / Math.tan(hfov / 2), CameraConfig.minDistance, CameraConfig.maxDistance);
    const e = (this.elevation * Math.PI) / 180;
    const y = (this.yaw * Math.PI) / 180;
    this.offset.set(Math.sin(y) * Math.cos(e), Math.sin(e), Math.cos(y) * Math.cos(e)).multiplyScalar(distance);

    if (Math.abs(this.camera.fov - this.fov) > 1e-4) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(this.focus).add(this.offset);
    // Never dip below the roofline of nearby structures.
    this.camera.position.y = Math.max(this.camera.position.y, 4 + CameraConfig.clearance);
    this.camera.lookAt(this.focus);
  }

  /** Screen direction (x right, y up) → pitch direction, using the current yaw. */
  toPitch(screenX: number, screenUp: number, out: Vec2): Vec2 {
    const y = (this.yaw * Math.PI) / 180;
    // Right = (cos y, 0, -sin y); screen up = away from the camera = (-sin y, 0, -cos y).
    out.x = screenX * Math.cos(y) - screenUp * Math.sin(y);
    out.z = -screenX * Math.sin(y) - screenUp * Math.cos(y);
    return out;
  }
}
