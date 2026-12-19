import { clamp, dampFactor, smoothstep } from '../../domain/math/Vec';
import type { ActionKind, ActionPhase, KickKind } from '../../domain/models/MatchSnapshot';
import type { PlayerRig } from './PlayerRig';

/** Interpolated per-frame inputs (read from simulation snapshots, never written back). */
export interface AnimationInput {
  readonly speed: number;
  readonly sprinting: boolean;
  readonly action: ActionKind;
  readonly phase: ActionPhase;
  readonly progress: number;
  readonly kickKind: KickKind | null;
  readonly diveHeight: number;
  /** +1 when the action direction is to the player's right, -1 left. */
  readonly actionSide: number;
  readonly hasBall: boolean;
  readonly holdingBall: boolean;
  readonly isGoalkeeper: boolean;
  /** Metres travelled this frame (drives the gait cycle, preventing foot sliding). */
  readonly distance: number;
  /** Dribbling: seconds until the next planned touch, and since the last one. */
  readonly touchIn: number;
  readonly sinceTouch: number;
  /** The ball relative to the body: metres ahead (along facing), height of its centre, ground distance. */
  readonly ballForward: number;
  readonly ballHeight: number;
  readonly ballDistance: number;
}

/**
 * Sagittal two-bone IK: thigh and knee angles (rig convention: positive thigh swings the
 * leg forward, negative knee bends it back) that put the ankle `forward` metres ahead of
 * and `below` metres under the hip. Unreachable targets stretch the leg straight at them.
 */
export const solveLeg = (forward: number, below: number, thigh: number, shin: number, out: [number, number]): [number, number] => {
  const d = clamp(Math.hypot(forward, below), Math.abs(thigh - shin) + 1e-3, thigh + shin - 1e-6);
  const interior = Math.acos(clamp((thigh * thigh + shin * shin - d * d) / (2 * thigh * shin), -1, 1));
  const alpha = Math.acos(clamp((thigh * thigh + d * d - shin * shin) / (2 * thigh * d), -1, 1));
  out[0] = Math.atan2(forward, below) + alpha;
  out[1] = -(Math.PI - interior);
  return out;
};

/** Ball radius used to place the sole on top of the ball. */
const BALL_RADIUS = 0.11;

export type AnimationState =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'dribble'
  | 'soleHold'
  | 'kick'
  | 'tackle'
  | 'slide'
  | 'dive'
  | 'stumble'
  | 'celebrate'
  | 'gkReady'
  | 'gkHold';

interface Pose {
  lean: number;
  roll: number;
  /** Extra hip height (jumps, dives); negative lowers the body. */
  lift: number;
  /** Hip height (for a 1.8 m player) used when `heightWeight` is 1 (slides, dives). */
  height: number;
  /** 0 = hips rest on the feet, 1 = hips at `height`. */
  heightWeight: number;
  thigh: [number, number];
  knee: [number, number];
  ankle: [number, number];
  swing: [number, number];
  raise: [number, number];
  elbow: [number, number];
  head: number;
}

const STANDING_HIP = 0.93;

const zeroPose = (): Pose => ({
  lean: 0,
  roll: 0,
  lift: 0,
  height: STANDING_HIP,
  heightWeight: 0,
  thigh: [0, 0],
  knee: [0, 0],
  ankle: [0, 0],
  swing: [0, 0],
  raise: [0, 0],
  elbow: [0, 0],
  head: 0,
});

const TAU = Math.PI * 2;

/**
 * Procedural animation with an explicit state machine. Each frame it builds a target
 * pose for the current state and blends the live pose toward it with frame-rate
 * independent damping, so state changes never pop. Kicks follow
 * backswing → strike → follow-through, keyed to the simulation's action phases so the
 * foot meets the ball exactly when the ball leaves.
 *
 * Hip height is solved from leg angles so the lower foot always rests on the ground.
 */
export class PlayerAnimation {
  private readonly current = zeroPose();
  private readonly target = zeroPose();
  private gait = 0;
  private time = 0;
  private readonly ik: [number, number] = [0, 0];
  private _state: AnimationState = 'idle';
  private initialised = false;

  constructor(
    private readonly rig: PlayerRig,
    /** 1 = right foot, 0 = left foot. */
    private readonly kickingLeg: 0 | 1,
    phaseSeed: number,
  ) {
    this.gait = phaseSeed % 1;
    this.time = phaseSeed * 10;
  }

  get state(): AnimationState {
    return this._state;
  }

  update(input: AnimationInput, dt: number): void {
    this.time += dt;
    const t = this.target;
    this.resetTarget();
    this._state = this.chooseState(input);
    let sharpness = 16;

    switch (this._state) {
      case 'kick':
        this.kick(input);
        sharpness = 75;
        break;
      case 'tackle':
        this.tackle(input);
        sharpness = 26;
        break;
      case 'slide':
        this.slide(input);
        sharpness = 20;
        break;
      case 'dive':
        this.dive(input);
        sharpness = 18;
        break;
      case 'stumble':
        this.locomotion(input);
        t.lean = 0.55 + 0.2 * Math.sin(this.time * 18);
        t.raise[0] = t.raise[1] = 0.7;
        t.knee[0] = t.knee[1] = -0.5;
        break;
      case 'celebrate': {
        const hop = Math.max(0, Math.sin(this.time * 9));
        t.raise[0] = t.raise[1] = 2.6;
        t.swing[0] = t.swing[1] = 0.4;
        t.elbow[0] = t.elbow[1] = 0.3;
        t.knee[0] = t.knee[1] = -0.35 * (1 - hop);
        t.lift = 0.16 * hop;
        t.lean = -0.1;
        t.head = -0.25;
        break;
      }
      case 'dribble':
        this.locomotion(input);
        this.dribbleTouch(input, dt);
        sharpness = 28;
        break;
      case 'soleHold':
        this.soleHold(input);
        sharpness = 14;
        break;
      case 'gkHold':
        this.locomotion(input);
        t.swing[0] = t.swing[1] = 1.15;
        t.elbow[0] = t.elbow[1] = 1.2;
        t.raise[0] = t.raise[1] = 0.1;
        break;
      case 'gkReady':
        t.thigh[0] = t.thigh[1] = 0.38;
        t.knee[0] = t.knee[1] = -0.78;
        t.ankle[0] = t.ankle[1] = 0.4;
        t.lean = 0.32;
        t.raise[0] = t.raise[1] = 0.45;
        t.swing[0] = t.swing[1] = 0.55;
        t.elbow[0] = t.elbow[1] = 0.7;
        t.lift = 0.02 * Math.sin(this.time * 3);
        break;
      default:
        this.locomotion(input);
    }

    const k = this.initialised ? dampFactor(sharpness, dt) : 1;
    this.initialised = true;
    this.blend(k);
    this.apply();
  }

  private chooseState(input: AnimationInput): AnimationState {
    switch (input.action) {
      case 'kick':
        return 'kick';
      case 'tackle':
        return 'tackle';
      case 'slide':
        return 'slide';
      case 'dive':
        return 'dive';
      case 'stumble':
        return 'stumble';
      case 'celebrate':
        return 'celebrate';
      default:
        break;
    }
    if (input.holdingBall) return 'gkHold';
    if (input.isGoalkeeper && input.speed < 1.2) return 'gkReady';
    if (input.hasBall) return input.speed < 0.6 ? 'soleHold' : 'dribble';
    if (input.speed < 0.25) return 'idle';
    if (input.speed < 2.4) return 'walk';
    return input.sprinting || input.speed > 5.6 ? 'sprint' : 'jog';
  }

  private locomotion(input: AnimationInput): void {
    const t = this.target;
    const s01 = clamp(input.speed / 7.2, 0, 1);
    const stride = 1.15 + 1.6 * s01; // metres per full gait cycle
    this.gait = (this.gait + input.distance / stride) % 1;
    if (input.speed < 0.25) {
      // Idle: weight shift and breathing.
      const breathe = Math.sin(this.time * 2.1);
      t.thigh[0] = 0.04;
      t.thigh[1] = -0.04;
      t.knee[0] = t.knee[1] = -0.12;
      t.swing[0] = t.swing[1] = 0.05;
      t.elbow[0] = t.elbow[1] = 0.25;
      t.raise[0] = t.raise[1] = 0.08;
      t.lean = 0.04 + 0.01 * breathe;
      return;
    }
    const amp = 0.22 + 0.58 * s01;
    const kneeAmp = 0.45 + 1.05 * s01;
    for (let i = 0; i < 2; i++) {
      const a = this.gait * TAU + (i === 0 ? 0 : Math.PI);
      t.thigh[i] = amp * Math.sin(a);
      t.knee[i] = -(0.1 + kneeAmp * Math.max(0, Math.cos(a + Math.PI / 4)));
      t.ankle[i] = 0.15 * Math.max(0, -Math.sin(a));
      t.swing[i] = -amp * 0.85 * Math.sin(a);
      t.elbow[i] = 0.35 + 0.95 * s01;
      t.raise[i] = 0.08 + (input.hasBall ? 0.12 : 0);
    }
    t.lean = 0.06 + 0.22 * s01 + (input.hasBall ? 0.05 : 0);
    t.head = -0.05 * s01;
  }

  /**
   * The dribbling foot meets the ball: the gait is nudged so the preferred foot is at
   * the front of its stride when the planned touch is due, and the leg reaches for the
   * ball around that instant.
   */
  private dribbleTouch(input: AnimationInput, dt: number): void {
    const k = this.kickingLeg;
    const s01 = clamp(input.speed / 7.2, 0, 1);
    const stride = 1.15 + 1.6 * s01;
    if (input.touchIn > 0 && input.touchIn < 0.6) {
      // Phase lock: leg k swings fully forward at gait 0.25 (left) or 0.75 (right).
      const want = k === 0 ? 0.25 : 0.75;
      const predicted = this.gait + (input.speed * input.touchIn) / stride;
      let err = want - (predicted - Math.floor(predicted));
      if (err > 0.5) err -= 1;
      if (err < -0.5) err += 1;
      this.gait = (this.gait + err * Math.min(1, dt / Math.max(input.touchIn, 0.06)) * 0.6 + 1) % 1;
    }
    // Signed time from the touch: negative before it, positive after.
    const x = input.touchIn > 0 && input.touchIn < input.sinceTouch ? -input.touchIn : input.sinceTouch;
    const w = Math.exp(-((x / 0.085) ** 2));
    if (w < 0.01) return;
    const t = this.target;
    // The instep meets the ball where it actually is (IK), or a generic reach if it is far.
    let thigh = 0.68;
    let knee = -0.22;
    let ankle = 0.18;
    if (input.ballDistance < 1.3 && input.ballHeight < 0.45) {
      this.legTo(input.ballForward - 0.16, input.ballHeight - BALL_RADIUS + 0.04);
      thigh = this.ik[0];
      knee = this.ik[1];
      ankle = 0.15 - (thigh + knee) * 0.6;
    }
    t.thigh[k] = t.thigh[k]! + (thigh - t.thigh[k]!) * w;
    t.knee[k] = t.knee[k]! + (knee - t.knee[k]!) * w;
    t.ankle[k] = t.ankle[k]! + (ankle - t.ankle[k]!) * w;
    t.lean += 0.04 * w;
  }

  /** IK for the preferred leg: ankle `forward` m ahead of the hips, sole `soleHeight` m up. */
  private legTo(forward: number, soleHeight: number): void {
    const d = this.rig.dims;
    const hip = this.rig.hips.position.y || d.hipHeight;
    solveLeg(forward, Math.max(0.05, hip - (soleHeight + d.foot)), d.thigh, d.shin, this.ik);
  }

  /** Standing on the ball: the sole of the preferred foot rests on top of it (pisada). */
  private soleHold(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const roll = 0.03 * Math.sin(this.time * 2.4);
    if (input.ballDistance < 0.8 && input.ballHeight < 0.3) {
      // IK: ankle just behind the top of the ball, sole flat on it, rolling it slightly.
      this.legTo(input.ballForward - 0.06 + roll, input.ballHeight + BALL_RADIUS - 0.01);
      t.thigh[k] = this.ik[0];
      t.knee[k] = this.ik[1];
      t.ankle[k] = -(this.ik[0] + this.ik[1]) - 0.08;
    } else {
      t.thigh[k] = 0.46 + roll;
      t.knee[k] = -0.62;
      t.ankle[k] = -0.3;
    }
    t.thigh[sup] = -0.04;
    t.knee[sup] = -0.2;
    t.swing[k] = -0.2;
    t.swing[sup] = 0.25;
    t.elbow[0] = t.elbow[1] = 0.35;
    t.raise[0] = t.raise[1] = 0.18;
    t.lean = 0.08;
    t.head = 0.12;
  }

  private kick(input: AnimationInput): void {
    const t = this.target;
    const kick = input.kickKind ?? 'pass';
    if (kick === 'throw') {
      // Goalkeeper distribution: arms back overhead, then sweep forward.
      const p = input.progress;
      const back = input.phase === 'windup' ? smoothstep(0, 1, p) : 1 - smoothstep(0, 1, p);
      t.swing[0] = t.swing[1] = input.phase === 'windup' ? -2.4 * back + 0.5 : 1.6 * (1 - p);
      t.elbow[0] = t.elbow[1] = 0.4;
      t.lean = input.phase === 'windup' ? -0.15 * back : 0.3 * (1 - p);
      t.knee[0] = t.knee[1] = -0.2;
      return;
    }
    const power = kick === 'shot' ? 1 : kick === 'lofted' ? 0.9 : kick === 'chip' ? 0.8 : 0.7;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    if (input.phase === 'windup') {
      // Back-swing over the first 60 %, then the leg whips through so the foot arrives
      // at the ball exactly when the simulation releases it (the end of the windup).
      const p = input.progress;
      const e = smoothstep(0, 0.6, p);
      const through = smoothstep(0.6, 1, p);
      t.thigh[k] = -0.6 * power * e;
      t.knee[k] = -1.45 * e;
      t.ankle[k] = 0.3 * e;
      if (through > 0) {
        if (input.ballDistance < 1.4) {
          this.legTo(input.ballForward - 0.14, Math.max(0, input.ballHeight - BALL_RADIUS));
        } else {
          this.ik[0] = 0.55;
          this.ik[1] = -0.35;
        }
        t.thigh[k] = t.thigh[k]! + (this.ik[0] - t.thigh[k]!) * through;
        t.knee[k] = t.knee[k]! + (this.ik[1] - t.knee[k]!) * through;
        t.ankle[k] = t.ankle[k]! * (1 - through) + 0.25 * through;
      }
      t.thigh[sup] = 0.18;
      t.knee[sup] = -0.32;
      t.lean = 0.04 - 0.1 * e * (kick === 'lofted' || kick === 'chip' ? 1.6 : 1);
      t.raise[0] = t.raise[1] = 0.45 * e;
      t.swing[sup] = 0.55 * e;
      t.swing[k] = -0.35 * e;
    } else {
      // Strike happened at the end of the windup; this is the follow-through.
      const p = input.progress;
      const f = Math.pow(1 - p, 1.3);
      t.thigh[k] = (0.25 + 1.0 * power) * f;
      t.knee[k] = -0.12 * f - 0.1;
      t.ankle[k] = -0.2 * f;
      // The first instant of the follow-through is the contact: put the foot on the ball.
      const contact = 1 - smoothstep(0, 0.22, p);
      if (contact > 0 && input.ballDistance < 1.4) {
        this.legTo(input.ballForward - 0.14, Math.max(0, input.ballHeight - BALL_RADIUS));
        t.thigh[k] = t.thigh[k]! + (this.ik[0] - t.thigh[k]!) * contact;
        t.knee[k] = t.knee[k]! + (this.ik[1] - t.knee[k]!) * contact;
      }
      t.thigh[sup] = 0.1 * f;
      t.knee[sup] = -0.28;
      t.lean = 0.12 * f - (kick === 'lofted' || kick === 'chip' ? 0.12 * f : 0);
      t.raise[0] = t.raise[1] = 0.4 * f;
      t.swing[sup] = -0.4 * f;
      t.swing[k] = 0.4 * f;
    }
    t.elbow[0] = t.elbow[1] = 0.4;
  }

  private tackle(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const p = input.progress;
    const reach = input.phase === 'windup' ? 0.3 * p : input.phase === 'active' ? 1 : 1 - smoothstep(0, 1, p);
    t.thigh[k] = 1.05 * reach;
    t.knee[k] = -0.12 - 0.3 * (1 - reach);
    t.thigh[sup] = -0.25 * reach;
    t.knee[sup] = -0.65 * reach - 0.15;
    t.lean = 0.15 + 0.25 * reach;
    t.raise[0] = t.raise[1] = 0.5 * reach;
    t.swing[sup] = 0.4 * reach;
    t.elbow[0] = t.elbow[1] = 0.4;
  }

  private slide(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const p = input.progress;
    const down = input.phase === 'windup' ? smoothstep(0, 1, p) : input.phase === 'active' ? 1 : 1 - smoothstep(0.3, 1, p);
    t.height = STANDING_HIP - 0.68 * down;
    t.heightWeight = 1;
    t.lean = -1.05 * down;
    t.thigh[k] = 1.45 * down;
    t.knee[k] = -0.05;
    t.thigh[sup] = 0.75 * down;
    t.knee[sup] = -1.5 * down;
    t.swing[0] = t.swing[1] = -0.7 * down;
    t.raise[0] = t.raise[1] = 0.6 * down;
    t.elbow[0] = t.elbow[1] = 0.3;
  }

  private dive(input: AnimationInput): void {
    const t = this.target;
    const side = input.actionSide >= 0 ? 1 : -1;
    const p = input.progress;
    const height = clamp(input.diveHeight, 0.2, 2.0);
    if (input.phase === 'windup') {
      t.knee[0] = t.knee[1] = -0.75 * p;
      t.thigh[0] = t.thigh[1] = 0.35 * p;
      t.lean = 0.25 * p;
      t.raise[0] = t.raise[1] = 0.6;
      return;
    }
    const airborne = input.phase === 'active';
    const lying = airborne ? smoothstep(0, 0.45, p) : 1;
    const getUp = airborne ? 0 : smoothstep(0.45, 1, p);
    const amount = lying * (1 - getUp);
    t.roll = side * 1.4 * amount;
    const flightHeight = airborne ? Math.max(0.3, height * 0.75) * Math.sin(Math.min(1, p * 1.4) * Math.PI) : 0;
    t.height = STANDING_HIP * (1 - amount) + amount * (0.22 + flightHeight);
    t.heightWeight = 1;
    // Arms stretch toward the ball, over the head on the diving side.
    const lead = side === 1 ? 1 : 0;
    const trail = 1 - lead;
    t.raise[lead] = 2.9 * amount;
    t.raise[trail] = 2.4 * amount;
    t.swing[0] = t.swing[1] = 0.3 * amount;
    t.thigh[lead] = 0.1;
    t.thigh[trail] = 0.35 * amount;
    t.knee[trail] = -0.5 * amount;
    t.lean = 0.1;
  }

  private resetTarget(): void {
    const t = this.target;
    t.lean = 0;
    t.roll = 0;
    t.lift = 0;
    t.height = STANDING_HIP;
    t.heightWeight = 0;
    t.head = 0;
    for (let i = 0; i < 2; i++) {
      t.thigh[i] = 0;
      t.knee[i] = 0;
      t.ankle[i] = 0;
      t.swing[i] = 0;
      t.raise[i] = 0;
      t.elbow[i] = 0;
    }
  }

  private blend(k: number): void {
    const c = this.current;
    const t = this.target;
    c.lean += (t.lean - c.lean) * k;
    c.roll += (t.roll - c.roll) * k;
    c.lift += (t.lift - c.lift) * k;
    c.height += (t.height - c.height) * k;
    c.heightWeight += (t.heightWeight - c.heightWeight) * k;
    c.head += (t.head - c.head) * k;
    for (let i = 0; i < 2; i++) {
      c.thigh[i]! += (t.thigh[i]! - c.thigh[i]!) * k;
      c.knee[i]! += (t.knee[i]! - c.knee[i]!) * k;
      c.ankle[i]! += (t.ankle[i]! - c.ankle[i]!) * k;
      c.swing[i]! += (t.swing[i]! - c.swing[i]!) * k;
      c.raise[i]! += (t.raise[i]! - c.raise[i]!) * k;
      c.elbow[i]! += (t.elbow[i]! - c.elbow[i]!) * k;
    }
  }

  private apply(): void {
    const c = this.current;
    const rig = this.rig;
    const { thigh: T, shin: S, foot: F, hipHeight } = rig.dims;
    for (let i = 0; i < 2; i++) {
      rig.thighs[i]!.rotation.z = c.thigh[i]!;
      rig.knees[i]!.rotation.z = c.knee[i]!;
      rig.ankles[i]!.rotation.z = c.ankle[i]!;
      const shoulder = rig.shoulders[i]!;
      shoulder.rotation.z = c.swing[i]!;
      shoulder.rotation.x = (i === 0 ? 1 : -1) * c.raise[i]!;
      rig.elbows[i]!.rotation.z = c.elbow[i]!;
    }
    rig.spine.rotation.z = -c.lean;
    rig.head.rotation.z = -c.head;
    rig.hips.rotation.x = c.roll;

    // Ground contact: the lower foot rests on the turf.
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const a = c.thigh[i]!;
      const d = T * Math.cos(a) + S * Math.cos(a + c.knee[i]!) + F;
      if (d > drop) drop = d;
    }
    const footHeight = Math.min(drop, hipHeight);
    const posed = c.height * (hipHeight / STANDING_HIP);
    rig.hips.position.y = Math.max(0.12, footHeight + (posed - footHeight) * c.heightWeight + c.lift);
  }
}
