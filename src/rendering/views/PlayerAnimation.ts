import { strideLength } from '../../domain/models/Gait';
import { clamp, lerp, smoothstep } from '../../domain/math/Vec';
import type { ActionKind, ActionPhase, KickKind } from '../../domain/models/MatchSnapshot';
import type { SkillMove } from '../../domain/models/PlayerCommand';
import type { CelebrationStyle } from '../../domain/models/Types';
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
  /** The ball relative to the body: metres ahead and to the right, centre height, ground distance. */
  readonly ballForward: number;
  readonly ballSide: number;
  readonly ballHeight: number;
  readonly ballDistance: number;
  /** Body turning rate (rad/s, + = turning right) and acceleration (m/s²), for leaning. */
  readonly turnRate: number;
  readonly accel: number;
  /** The skill move being performed, if any. */
  readonly skillMove: SkillMove | null;
  readonly celebrationStyle: CelebrationStyle | null;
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
/** Each hand this far from the middle of a held ball. */
const HAND_APART = 0.1;

export type AnimationState =
  | 'idle'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'dribble'
  | 'soleHold'
  | 'skill'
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
  hipPitch: number;
  legOut: [number, number];
  /** Chest turned against the hips (rad, + = toward the right shoulder). */
  twist: number;
  /** Leg swung out to the side (rad, + = away from the other leg). */
  spread: [number, number];
  /** Toes bent up at the ball of the foot (flicks, rolls under the sole). */
  toe: [number, number];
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
  /** An arm held out in front, turned outward at the shoulder (rad, negative = across the body). */
  reach: [number, number];
  elbow: [number, number];
  head: number;
}

const STANDING_HIP = 0.93;
/** Each thigh is turned out this much at rest (rad): feet about a shoe-width further apart. */
const STANCE_SPREAD = 0.045;

const zeroPose = (): Pose => ({
  lean: 0,
  roll: 0,
  hipPitch: 0,
  legOut: [0, 0],
  twist: 0,
  spread: [0, 0],
  toe: [0, 0],
  lift: 0,
  height: STANDING_HIP,
  heightWeight: 0,
  thigh: [0, 0],
  knee: [0, 0],
  ankle: [0, 0],
  swing: [0, 0],
  raise: [0, 0],
  reach: [0, 0],
  elbow: [0, 0],
  head: 0,
});

/** Pose channels, in a fixed order, for inertialization. */
const CHANNELS = 28;

const packPose = (p: Pose, out: Float64Array): void => {
  out[0] = p.lean;
  out[1] = p.roll;
  out[2] = p.lift;
  out[3] = p.height;
  out[4] = p.heightWeight;
  out[5] = p.head;
  out[18] = p.hipPitch;
  out[21] = p.twist;
  for (let i = 0; i < 2; i++) {
    out[6 + i] = p.thigh[i]!;
    out[8 + i] = p.knee[i]!;
    out[10 + i] = p.ankle[i]!;
    out[12 + i] = p.swing[i]!;
    out[14 + i] = p.raise[i]!;
    out[16 + i] = p.elbow[i]!;
    out[19 + i] = p.legOut[i]!;
    out[22 + i] = p.spread[i]!;
    out[24 + i] = p.toe[i]!;
    out[26 + i] = p.reach[i]!;
  }
};

const unpackPose = (a: Float64Array, p: Pose): void => {
  p.lean = a[0]!;
  p.roll = a[1]!;
  p.lift = a[2]!;
  p.height = a[3]!;
  p.heightWeight = a[4]!;
  p.head = a[5]!;
  p.hipPitch = a[18]!;
  p.twist = a[21]!;
  for (let i = 0; i < 2; i++) {
    p.thigh[i] = a[6 + i]!;
    p.knee[i] = a[8 + i]!;
    p.ankle[i] = a[10 + i]!;
    p.swing[i] = a[12 + i]!;
    p.raise[i] = a[14 + i]!;
    p.elbow[i] = a[16 + i]!;
    p.legOut[i] = a[19 + i]!;
    p.spread[i] = a[22 + i]!;
    p.toe[i] = a[24 + i]!;
    p.reach[i] = a[26 + i]!;
  }
};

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
  // Inertialization state (see inertialize()).
  private readonly tArr = new Float64Array(CHANNELS);
  private readonly pArr = new Float64Array(CHANNELS);
  private readonly cArr = new Float64Array(CHANNELS);
  private readonly cPrev = new Float64Array(CHANNELS);
  private readonly off = new Float64Array(CHANNELS);
  private readonly offV = new Float64Array(CHANNELS);
  private lastKey = '';
  private _state: AnimationState = 'idle';
  private initialised = false;

  constructor(
    private readonly rig: PlayerRig,
    /** 1 = right foot, 0 = left foot. */
    private kickingLeg: 0 | 1,
    phaseSeed: number,
  ) {
    this.gait = phaseSeed % 1;
    this.time = phaseSeed * 10;
  }

  /** The leg the next kick uses: the strong foot, or the other one for a weak-foot strike. */
  setKickingLeg(leg: 0 | 1): void {
    this.kickingLeg = leg;
  }

  get kickLeg(): 0 | 1 {
    return this.kickingLeg;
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
        sharpness = input.kickKind === 'sideVolley' ? 125 : 75;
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
        this.stumble(input);
        sharpness = 24;
        break;
      case 'celebrate':
        this.celebrate(input);
        sharpness = 26;
        break;
      case 'dribble':
        this.locomotion(input);
        this.dribbleTouch(input, dt);
        sharpness = 28;
        break;
      case 'skill':
        this.skill(input);
        sharpness = 30;
        break;
      case 'soleHold':
        this.soleHold(input);
        sharpness = 14;
        break;
      case 'gkHold':
        this.locomotion(input);
        // Both hands on the ball, wherever it is: a ball just caught is still on its way to the chest.
        this.keeperHands(input, true);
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
        // A ball coming in: hands go up to meet it.
        this.keeperHands(input, false);
        break;
      default:
        this.locomotion(input);
    }

    // Lean into turns and with acceleration (centripetal / effort lean).
    const s = this._state;
    if (s === 'jog' || s === 'sprint' || s === 'walk' || s === 'dribble' || s === 'idle' || (s === 'celebrate' && input.phase === 'active')) {
      t.roll += clamp(input.turnRate * input.speed * 0.03, -0.28, 0.28);
      t.lean += clamp(input.accel * 0.02, -0.1, 0.12);
    }

    this.inertialize(input, dt, (1.5 * Math.LN2) / sharpness);
    this.apply();
  }

  /**
   * Inertialization (as used by motion-matching systems): the new target pose plays at
   * full fidelity, and only the jump between the old and new poses is carried over as an
   * offset that decays with a critically damped spring. Unlike blending toward the
   * target, nothing lags the motion itself — a kick's swing stays crisp — yet state
   * changes and sudden target jumps never pop.
   */
  private inertialize(input: AnimationInput, dt: number, halflife: number): void {
    const tgt = this.tArr;
    packPose(this.target, tgt);
    const key = `${this._state}|${input.phase}|${input.skillMove ?? ''}`;
    const cur = this.cArr;
    if (!this.initialised) {
      cur.set(tgt);
      this.cPrev.set(tgt);
      this.off.fill(0);
      this.offV.fill(0);
      this.initialised = true;
    } else {
      const transition = key !== this.lastKey;
      const jump = 0.25 + 15 * dt;
      const y = (2 * Math.LN2) / (halflife + 1e-5);
      const e = Math.exp(-y * dt);
      for (let i = 0; i < CHANNELS; i++) {
        if (transition || Math.abs(tgt[i]! - this.pArr[i]!) > jump) {
          // Carry the current pose into the new motion: on a state change also half of
          // its velocity (the new motion's own velocity is unknown); on a mere target jump
          // only the position, so nothing overshoots.
          const vel = dt > 0 ? (cur[i]! - this.cPrev[i]!) / dt : 0;
          this.offV[i] = transition ? vel * 0.5 : 0;
          this.off[i] = cur[i]! - tgt[i]!;
        }
        const x = this.off[i]!;
        const v = this.offV[i]!;
        const j1 = v + x * y;
        this.off[i] = e * (x + j1 * dt);
        this.offV[i] = e * (v - j1 * y * dt);
        this.cPrev[i] = cur[i]!;
        cur[i] = tgt[i]! + this.off[i]!;
      }
    }
    this.pArr.set(tgt);
    this.lastKey = key;
    unpackPose(cur, this.current);
  }

  /**
   * Skill moves. The legs only move fore and aft, so side-to-side feints are sold with
   * the hips' roll and the arms.
   */
  private skill(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const p = input.progress;
    const side = input.actionSide >= 0 ? 1 : -1;
    switch (input.skillMove) {
      case 'stepOver': {
        // The leg sweeps up and over the ball while the hips dip to the feint side.
        const a = Math.sin(Math.PI * clamp(p, 0, 1));
        t.thigh[k] = 0.2 + 0.95 * a;
        t.knee[k] = -0.3 - 1.35 * a;
        t.ankle[k] = 0.3 * a;
        t.thigh[sup] = -0.08;
        t.knee[sup] = -0.45 * a - 0.2;
        t.roll = 0.42 * a * (k === 1 ? -1 : 1);
        t.lean = 0.12;
        t.raise[0] = t.raise[1] = 0.55 * a + 0.15;
        t.swing[sup] = 0.3 * a;
        t.elbow[0] = t.elbow[1] = 0.5;
        break;
      }
      case 'dragBack': {
        if (p < 0.45 && input.ballDistance < 1.0) {
          // Sole on the ball, rolling it back under the body.
          this.legTo(input.ballForward - 0.04, input.ballHeight + BALL_RADIUS - 0.01);
          t.thigh[k] = this.ik[0];
          t.knee[k] = this.ik[1];
          t.ankle[k] = -(this.ik[0] + this.ik[1]) - 0.08;
          t.knee[sup] = -0.3;
          t.lean = -0.12;
          t.raise[0] = t.raise[1] = 0.35;
          t.swing[0] = t.swing[1] = 0.2;
        } else {
          this.locomotion(input);
          t.roll = 0.18 * side;
          t.lean = 0.15;
        }
        break;
      }
      case 'sideStep': {
        // Outside of the foot across the body, hips leaning into the new direction.
        const a = Math.sin(Math.PI * clamp(p * 1.4, 0, 1));
        this.locomotion(input);
        t.thigh[k] = 0.35 * a + t.thigh[k]! * (1 - a);
        t.knee[k] = -0.35 * a + t.knee[k]! * (1 - a);
        t.roll = 0.3 * side * Math.min(1, p * 2);
        t.raise[0] = t.raise[1] = 0.3;
        break;
      }
      case 'fakeShot': {
        if (input.phase === 'windup') {
          // The shot's back-swing, which then never comes through.
          const e = smoothstep(0, 1, p);
          t.thigh[k] = -0.55 * e;
          t.knee[k] = -1.4 * e;
          t.ankle[k] = 0.3 * e;
          t.thigh[sup] = 0.18;
          t.knee[sup] = -0.32;
          t.raise[0] = t.raise[1] = 0.45 * e;
          t.swing[sup] = 0.55 * e;
          t.lean = 0.02;
        } else {
          this.locomotion(input);
          t.roll = 0.26 * side * (1 - p);
          t.lean = 0.18;
        }
        break;
      }
      case 'elastico': {
        // Outside of the foot pushes the ball out, then the inside whips it back across;
        // the hips follow the second touch.
        const out = clamp(p / 0.35, 0, 1);
        const back = clamp((p - 0.35) / 0.35, 0, 1);
        const away = k === 1 ? 1 : -1; // the kicking foot's outside
        const reach = Math.sin(Math.PI * Math.min(1, p * 1.15));
        t.thigh[k] = 0.4 * reach;
        t.knee[k] = -0.45 * reach;
        t.ankle[k] = 0.25 * reach;
        // First the leg goes away from the chosen side, then across to it (spread > 0 = toward the foot's own side).
        t.spread[k] = away * side * (-0.42 * out * (1 - back) + 0.3 * back);
        t.legOut[k] = 0.5 * (out - back) * away;
        t.knee[sup] = -0.4;
        t.roll = 0.32 * side * back - 0.12 * side * out * (1 - back);
        t.twist = 0.25 * side * back;
        t.lean = 0.12;
        t.raise[0] = t.raise[1] = 0.45 + 0.25 * reach;
        t.elbow[0] = t.elbow[1] = 0.5;
        break;
      }
      case 'roulette': {
        // Sole on the ball, then the other sole as he comes round; arms out for balance.
        const first = p < 0.5;
        const leg = first ? k : sup;
        const other = first ? sup : k;
        const u = Math.sin(Math.PI * ((p % 0.5) / 0.5));
        if (input.ballDistance < 0.9) {
          this.legTo(input.ballForward - 0.04, input.ballHeight + BALL_RADIUS - 0.01);
          t.thigh[leg] = this.ik[0] * u;
          t.knee[leg] = this.ik[1] * u - 0.2 * (1 - u);
          t.ankle[leg] = -(this.ik[0] + this.ik[1]) * u;
          t.toe[leg] = 0.35 * u;
        }
        t.knee[other] = -0.45;
        t.thigh[other] = -0.05;
        t.spread[leg] = 0.12 * u;
        t.raise[0] = t.raise[1] = 0.75;
        t.swing[0] = t.swing[1] = 0.15;
        t.elbow[0] = t.elbow[1] = 0.35;
        t.lean = 0.08;
        t.heightWeight = 0;
        break;
      }
      case 'bodyFeint': {
        // The shoulder drops hard to the feint side and the leg on that side steps out.
        const a = Math.sin(Math.PI * clamp(p, 0, 1));
        const feintLeg = side > 0 ? 1 : 0;
        this.locomotion(input);
        t.roll = 0.5 * side * a;
        t.twist = 0.35 * side * a;
        t.lean += 0.15 * a;
        t.spread[feintLeg] = 0.3 * a;
        t.knee[feintLeg] = t.knee[feintLeg]! - 0.35 * a;
        t.raise[0] = t.raise[1] = 0.35 + 0.3 * a;
        t.swing[feintLeg] = 0.4 * a;
        t.head = -0.1 * a;
        break;
      }
      case 'rainbow':
      case 'sombrero': {
        if (input.phase === 'windup') {
          const e = smoothstep(0, 1, p);
          if (input.skillMove === 'rainbow') {
            // Ball rolled up the back of the standing leg; the striking heel kicks up behind.
            t.thigh[k] = -0.25 * e;
            t.knee[k] = -1.9 * e;
            t.ankle[k] = -0.4 * e;
            t.thigh[sup] = 0.05;
            t.knee[sup] = -0.25;
            t.lean = 0.2 * e;
          } else {
            // The toe scoops under the ball and lifts it.
            t.thigh[k] = 0.55 * e;
            t.knee[k] = -0.25 * e;
            t.ankle[k] = 0.45 * e;
            t.toe[k] = 0.6 * e;
            t.knee[sup] = -0.35;
            t.lean = -0.08 * e;
          }
          t.raise[0] = t.raise[1] = 0.5 * e;
          t.elbow[0] = t.elbow[1] = 0.6;
        } else {
          // Off after it, arms still up from the flick for a moment.
          this.locomotion(input);
          const lift = 1 - smoothstep(0, 0.25, p);
          t.raise[0] = t.raise[1] = t.raise[0]! + 0.5 * lift;
          t.head = -0.3 * lift;
        }
        break;
      }
      case 'nutmeg': {
        // A quick poke with the outside of the foot, then the sprint round him.
        this.locomotion(input);
        const poke = 1 - smoothstep(0, 0.18, p);
        t.thigh[k] = t.thigh[k]! * (1 - poke) + 0.5 * poke;
        t.knee[k] = t.knee[k]! * (1 - poke) - 0.15 * poke;
        t.legOut[k] = 0.35 * poke * (k === 1 ? 1 : -1);
        t.lean += 0.14;
        break;
      }
      default:
        // Burst: an explosive, low sprint after the knock-on.
        this.locomotion(input);
        t.lean += 0.12;
    }
  }

  /**
   * Rabona: the striking leg swings round behind the standing leg and comes through across
   * it, the body turned away from the kick.
   */
  private rabona(input: AnimationInput, k: 0 | 1, sup: 0 | 1, power: number): void {
    const t = this.target;
    const p = input.progress;
    const inward = -1; // spread < 0 crosses the leg toward the other one
    if (input.phase === 'windup') {
      const e = smoothstep(0, 0.65, p);
      const through = smoothstep(0.65, 1, p);
      t.thigh[k] = -0.55 * e * (1 - through) + 0.45 * through;
      t.knee[k] = -1.5 * e * (1 - through) - 0.3 * through;
      t.ankle[k] = 0.3;
      t.spread[k] = inward * (0.5 * e);
      t.legOut[k] = 0.4 * e * (k === 1 ? -1 : 1);
      t.spread[sup] = 0.12;
      t.thigh[sup] = 0.15;
      t.knee[sup] = -0.4;
      t.twist = 0.35 * e * (k === 1 ? 1 : -1);
      t.roll = 0.2 * e * (k === 1 ? -1 : 1);
      t.lean = 0.06;
      t.raise[0] = t.raise[1] = 0.6 * e;
      t.elbow[0] = t.elbow[1] = 0.5;
    } else {
      const f = Math.pow(1 - p, 1.3);
      t.thigh[k] = (0.25 + 0.8 * power) * f;
      t.knee[k] = -0.2 * f - 0.1;
      t.spread[k] = inward * 0.45 * f;
      t.legOut[k] = 0.3 * f * (k === 1 ? -1 : 1);
      t.knee[sup] = -0.3 * f;
      t.twist = 0.25 * f * (k === 1 ? 1 : -1);
      t.raise[0] = t.raise[1] = 0.5 * f;
    }
  }

  private celebrate(input: AnimationInput): void {
    this.locomotion(input);
    if (input.phase !== 'active') return;

    // Only the upper body layers over the stride. Lower the arms as the runner brakes.
    const p = input.progress;
    const weight = smoothstep(0.05, 0.26, p) * (1 - smoothstep(0.73, 1, p)) *
      smoothstep(0.6, 2.1, input.speed);
    const t = this.target;
    if (input.celebrationStyle === 'fistPump') {
      const arm = this.kickingLeg;
      const pump = 0.5 + 0.5 * Math.sin(p * TAU * 2);
      t.raise[arm] = lerp(t.raise[arm], 1.65 + 0.9 * pump, weight);
      t.swing[arm] = lerp(t.swing[arm], 0.28, weight);
      t.elbow[arm] = lerp(t.elbow[arm], 0.62 + 0.5 * (1 - pump), weight);
      return;
    }

    const spread = input.celebrationStyle === 'armsSpread';
    const lift = spread ? 1.46 : 2.55;
    for (const arm of [0, 1] as const) {
      t.raise[arm] = lerp(t.raise[arm], lift, weight);
      t.swing[arm] = lerp(t.swing[arm], spread ? -0.15 : 0.2, weight);
      t.elbow[arm] = lerp(t.elbow[arm], spread ? 0.12 : 0.46, weight);
    }
    t.head -= 0.13 * weight;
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
      case 'skill':
        return 'skill';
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
    const stride = strideLength(input.speed); // metres per full gait cycle (shared with the dribble rhythm)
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
    const stride = strideLength(input.speed);
    if (input.touchIn > 0 && input.touchIn < 0.6) {
      // Phase lock: leg k swings fully forward at gait 0.25 (left) or 0.75 (right).
      const want = k === 0 ? 0.25 : 0.75;
      const predicted = this.gait + (input.speed * input.touchIn) / stride;
      let err = want - (predicted - Math.floor(predicted));
      if (err > 0.5) err -= 1;
      if (err < -0.5) err += 1;
      // Nudge the cycle gently (at most ~0.8 of a cycle per second) so the legs never jump.
      const nudge = clamp(err * Math.min(1, dt / Math.max(input.touchIn, 0.06)) * 0.6, -0.8 * dt, 0.8 * dt);
      this.gait = (this.gait + nudge + 1) % 1;
    }
    // Signed time from the touch: negative before it, positive after.
    const x = input.touchIn > 0 && input.touchIn < input.sinceTouch ? -input.touchIn : input.sinceTouch;
    // The foot arrives quickly and follows through a little longer.
    const w = Math.exp(-((x / (x < 0 ? 0.07 : 0.11)) ** 2));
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
    // Aim from the standing hip height: using last frame's hips (which are solved from
    // the legs) would feed back into itself and sink the body into a crouch.
    const hip = d.hipHeight * 0.97;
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
    if (kick === 'overhead') {
      this.overheadKick(input);
      return;
    }
    if (kick === 'sideVolley') {
      this.sideVolley(input);
      return;
    }
    if (kick === 'throw') {
      this.rollOut(input);
      return;
    }
    if (kick === 'header') {
      // The simulation releases the ball almost at once (0.05 s), so there is no time to
      // show a back-swing: the pose is the contact itself, the head arriving at the ball, then it
      // settles. A ball below the head is met by bending the knees and folding forward; a ball
      // above it, by springing up with the legs tucked.
      const p = input.progress;
      const windup = input.phase === 'windup';
      const hit = windup ? smoothstep(0, 1, p) : 1 - smoothstep(0.2, 1, p);
      const scale = this.rig.dims.hipHeight / STANDING_HIP;
      const need = clamp((input.ballHeight - 1.68 * scale) / scale, -0.5, 0.5);
      const stoop = clamp(-need / 0.4, 0, 1);
      const spring = clamp(need / 0.4, 0, 1);
      t.lean = (0.3 + 0.55 * stoop) * hit;
      t.head = 0.45 * hit;
      t.lift = 0.5 * spring * hit * scale;
      for (const leg of [0, 1] as const) {
        const trail = leg === this.kickingLeg ? 1 : 0;
        t.thigh[leg] = (0.1 + 0.6 * stoop + 0.35 * spring * trail) * hit;
        t.knee[leg] = -(0.1 + 1.0 * stoop + 0.9 * spring * (0.4 + 0.6 * trail)) * hit;
        t.ankle[leg] = 0.2 * hit;
      }
      t.raise[0] = t.raise[1] = 0.55 * hit;
      t.swing[0] = t.swing[1] = 0.25 * hit;
      t.elbow[0] = t.elbow[1] = 0.6;
      return;
    }
    const power = kick === 'shot' ? 1 : kick === 'lofted' ? 0.9 : kick === 'chip' ? 0.8 : 0.7;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    if (input.skillMove === 'rabona') {
      this.rabona(input, k, sup, power);
      return;
    }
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
    // A keeper's long kick starts in his hands: they let the ball drop on to the swinging foot.
    if (input.holdingBall && input.phase === 'windup') {
      const holding = 1 - smoothstep(0.35, 0.65, input.progress);
      this.handTo(0, input.ballForward, input.ballHeight, input.ballSide - HAND_APART, holding);
      this.handTo(1, input.ballForward, input.ballHeight, input.ballSide + HAND_APART, holding);
    }
  }

  private overheadKick(input: AnimationInput): void {
    const t = this.target;
    const p = input.phase === 'active' ? 0 : input.progress;
    const windup = input.phase === 'windup';
    const launch = windup ? smoothstep(0.12, 1, p) : 1;
    const land = windup ? 0 : smoothstep(0, 0.46, p);
    const rise = windup ? 0 : smoothstep(0.48, 1, p);
    const sup = 1 - this.kickingLeg;
    t.hipPitch = (1.34 + 0.16 * land) * launch * (1 - rise);
    t.heightWeight = 1;
    t.height = STANDING_HIP - (windup ? 0.12 * Math.sin(p * Math.PI) : 0.75 * land * (1 - rise));
    t.head = -0.25 * launch * (1 - rise);
    t.thigh[sup] = (0.85 + 0.4 * land) * launch * (1 - rise);
    t.knee[sup] = -0.8 * launch * (1 - rise);
    t.thigh[this.kickingLeg] = (1.85 - 0.65 * land) * launch * (1 - rise);
    t.knee[this.kickingLeg] = -0.25 * launch - 0.42 * land * (1 - rise);
    t.raise[0] = t.raise[1] = 0.95 * launch * (1 - rise);
    t.swing[0] = t.swing[1] = -0.38 * land * (1 - rise);
    t.elbow[0] = t.elbow[1] = 0.6 * launch * (1 - rise);

    if (windup && p > 0.5 && input.ballDistance < 1.0) {
      const d = this.rig.dims;
      const above = input.ballHeight - BALL_RADIUS - t.height * (d.hipHeight / STANDING_HIP);
      const cos = Math.cos(t.hipPitch);
      const sin = Math.sin(t.hipPitch);
      solveLeg(input.ballForward * cos + above * sin, input.ballForward * sin - above * cos, d.thigh, d.shin, this.ik);
      const contact = smoothstep(0.5, 1, p);
      t.thigh[this.kickingLeg] += (this.ik[0] - t.thigh[this.kickingLeg]) * contact;
      t.knee[this.kickingLeg] += (this.ik[1] - t.knee[this.kickingLeg]) * contact;
    }
  }

  private sideVolley(input: AnimationInput): void {
    const t = this.target;
    const p = input.phase === 'active' ? 0 : input.progress;
    const windup = input.phase === 'windup';
    const reach = windup ? smoothstep(0.25, 1, p) : 1 - smoothstep(0, 0.86, p);
    const leg = input.actionSide > 0 ? 1 : 0;
    const sup = 1 - leg;
    t.roll = -0.26 * input.actionSide * reach;
    t.heightWeight = reach;
    t.height = STANDING_HIP + 0.13 * reach;
    t.thigh[leg] = 1.48 * reach;
    t.knee[leg] = -0.24 * reach;
    t.legOut[leg] = 0.8 * input.actionSide * reach;
    t.thigh[sup] = 0.16 * reach;
    t.knee[sup] = -0.38 * reach;
    t.raise[leg] = 0.6 * reach;
    t.raise[sup] = 1.02 * reach;
    t.elbow[0] = t.elbow[1] = 0.42 * reach;

    if (windup && input.ballDistance < 1.3) {
      const d = this.rig.dims;
      const scale = d.hipHeight / STANDING_HIP;
      const above = input.ballHeight - BALL_RADIUS - t.height * scale;
      const cos = Math.cos(t.roll);
      const sin = Math.sin(t.roll);
      const across = input.ballSide * cos - above * sin - input.actionSide * 0.09 * scale;
      const down = -(above * cos + input.ballSide * sin);
      const yaw = clamp(Math.atan2(across, input.ballForward), -1.75, 1.75);
      const along = input.ballForward * Math.cos(yaw) + across * Math.sin(yaw);
      solveLeg(along, down, d.thigh, d.shin, this.ik);
      const contact = smoothstep(0, 1, p);
      t.legOut[leg] += (yaw - t.legOut[leg]!) * contact;
      t.thigh[leg] += (this.ik[0] - t.thigh[leg]!) * contact;
      t.knee[leg] += (this.ik[1] - t.knee[leg]!) * contact;
    }
  }

  /** A block tackle: down on a bent standing leg, side-on, the other foot put in at the ball. */
  private tackle(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const right = k === 1 ? 1 : -1;
    const p = input.progress;
    const reach = input.phase === 'windup' ? 0.45 * smoothstep(0, 1, p) : input.phase === 'active' ? 0.45 + 0.55 * smoothstep(0, 0.3, p) : 1 - smoothstep(0.1, 1, p);
    t.thigh[sup] = 0.5 * reach;
    t.knee[sup] = -0.15 - 1.05 * reach;
    t.ankle[sup] = 0.45 * reach;
    // The foot goes to the ball when it is in front of him and within a stride, else straight ahead.
    let thigh = 0.98;
    let knee = -0.2;
    if (input.ballDistance < 1.35 && input.ballForward > 0.25 && input.ballHeight < 0.5) {
      const hip = Math.min(this.footDrop(t), this.rig.dims.hipHeight);
      const d = this.rig.dims;
      solveLeg(clamp(input.ballForward - 0.12, 0.35, 0.85), Math.max(0.05, hip - (0.03 + d.foot)), d.thigh, d.shin, this.ik);
      thigh = this.ik[0];
      knee = this.ik[1];
      t.legOut[k] = clamp(Math.atan2(input.ballSide * right, input.ballForward), -0.3, 0.5) * reach;
    }
    t.thigh[k] = thigh * reach;
    t.knee[k] = lerp(-0.4, knee, reach);
    t.ankle[k] = -(t.thigh[k]! + t.knee[k]!) * 0.7;
    t.lean = 0.12 + 0.2 * reach;
    t.twist = -0.45 * right * reach;
    t.head = 0.1 * reach;
    t.raise[0] = t.raise[1] = 0.15 + 0.65 * reach;
    t.swing[sup] = 0.5 * reach;
    t.swing[k] = -0.45 * reach;
    t.elbow[0] = t.elbow[1] = 0.55;
  }

  /**
   * A slide: down on the hip and the thigh of the tucked leg, the other leg out along the turf at
   * the ball, a hand behind him. He sinks back as he loses pace, then comes up over the tucked leg.
   */
  private slide(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = k === 1 ? 0 : 1;
    const right = k === 1 ? 1 : -1;
    const p = input.progress;
    const going = input.phase === 'active' ? p : input.phase === 'recover' ? 1 : 0;
    const down = input.phase === 'windup' ? 0.75 * smoothstep(0, 1, p) : input.phase === 'active' ? 0.75 + 0.25 * smoothstep(0, 0.25, p) : 1 - smoothstep(0.3, 1, p);
    const up = input.phase === 'recover' ? Math.sin(smoothstep(0.3, 1, p) * Math.PI) : 0;
    t.height = lerp(STANDING_HIP, 0.17, down);
    t.heightWeight = input.phase === 'recover' ? down : 1;
    // Upright as he goes in, leaning back on his hand as he slows down.
    t.lean = lerp(-0.45, -0.85, smoothstep(0, 0.8, going)) * down + 0.5 * up;
    t.head = 0.4 * down;
    t.roll = 0.22 * right * -1 * down;
    // The tackling leg lies along the ground, a little bent once the ball is gone.
    t.thigh[k] = lerp(0, 1.5, down) + 0.4 * up;
    t.knee[k] = -(0.04 + 0.22 * smoothstep(0.5, 1, going)) * down - 1.0 * up;
    t.ankle[k] = 0.15 * down;
    // The other is folded under him: thigh forward and out, shin back along the turf.
    t.thigh[sup] = 1.25 * down + 0.5 * up;
    t.knee[sup] = -2.25 * down - 1.0 * up;
    t.legOut[sup] = 0.35 * down;
    t.ankle[sup] = -0.4 * down;
    // One hand back on the turf, the other arm up for balance.
    t.swing[sup] = -0.75 * down;
    t.raise[sup] = 0.35 * down;
    t.elbow[sup] = 0.12;
    t.swing[k] = 0.5 * down;
    t.raise[k] = 0.95 * down;
    t.elbow[k] = 0.5;
  }

  /** Knocked off balance: pitched forward and sideways, three short steps to save himself, arms flying. */
  private stumble(input: AnimationInput): void {
    const t = this.target;
    const p = input.progress;
    const side = input.actionSide >= 0 ? 1 : -1;
    const off = 1 - smoothstep(0.45, 1, p);
    const step = p * Math.PI * 3;
    t.lean = 0.2 + 0.55 * off * smoothstep(0, 0.2, p);
    t.roll = 0.22 * side * off * Math.cos(step * 0.5);
    t.head = -0.25 * off;
    for (const leg of [0, 1] as const) {
      const a = step + (leg === this.kickingLeg ? 0 : Math.PI);
      const lifted = Math.max(0, Math.sin(a));
      t.thigh[leg] = (0.75 * lifted - 0.25 * Math.max(0, -Math.sin(a))) * off + 0.05;
      t.knee[leg] = -(0.35 + 0.95 * lifted) * off - 0.12;
      t.ankle[leg] = 0.2 * off;
      // The arms go out and round, against the legs.
      t.swing[leg] = (-0.9 * Math.sin(a) + 0.2) * off;
      t.raise[leg] = (0.85 + 0.3 * Math.cos(a)) * off + 0.08;
      t.elbow[leg] = 0.45;
    }
  }

  /** Where the shoulders are for the pose being built: height above the ground, and metres ahead of the hips. */
  private shoulderOf(t: Pose): { height: number; ahead: number } {
    const scale = this.rig.dims.hipHeight / STANDING_HIP;
    const waist = t.lean * 0.45;
    const hip = lerp(Math.min(this.footDrop(t), this.rig.dims.hipHeight), t.height * scale, t.heightWeight) + t.lift;
    return {
      height: hip + scale * (0.09 + 0.2 * Math.cos(waist) + 0.2 * Math.cos(t.lean)),
      ahead: scale * (0.2 * Math.sin(waist) + 0.2 * Math.sin(t.lean)),
    };
  }

  /**
   * Arm IK: hand `i` to a point `forward` metres ahead of the hips, `height` up and `side` to the
   * right of the body's middle, mixed in by `weight`. Out of reach, the arm points straight at it.
   */
  private handTo(i: 0 | 1, forward: number, height: number, side: number, weight = 1): void {
    if (weight <= 0) return;
    const t = this.target;
    const scale = this.rig.dims.hipHeight / STANDING_HIP;
    const shoulder = this.shoulderOf(t);
    const below = shoulder.height - height;
    const ahead = forward - shoulder.ahead;
    // The arm is the leg's mirror image: its elbow bends the other way.
    solveLeg(-ahead, below, 0.29 * scale, 0.31 * scale, this.ik);
    t.swing[i] = lerp(t.swing[i]!, -this.ik[0] + t.lean, weight);
    t.elbow[i] = lerp(t.elbow[i]!, -this.ik[1], weight);
    // Sideways: turning the shoulder moves a hand held out in front, raising it one that hangs or is
    // held up. Shared by how far the hand is each way in the chest's own frame.
    const across = (i === 0 ? -1 : 1) * side - 0.245 * scale;
    const out = ahead * Math.cos(t.lean) + below * Math.sin(t.lean);
    const down = below * Math.cos(t.lean) - ahead * Math.sin(t.lean);
    const span = Math.max(0.06, out * out + down * down);
    t.reach[i] = lerp(t.reach[i]!, clamp((across * out) / span, -0.9, 0.9), weight);
    t.raise[i] = lerp(t.raise[i]!, clamp((across * down) / span, -0.9, 0.9), weight);
  }

  /**
   * A keeper's hands and legs meet a ball that is close: a low one is met right down on his
   * haunches with the hands behind it, a high one springing up. `held` is a ball he has caught:
   * the hands stay on it while it comes in to his chest.
   */
  private keeperHands(input: AnimationInput, held: boolean): void {
    const t = this.target;
    const scale = this.rig.dims.hipHeight / STANDING_HIP;
    const reach = held ? 1 : smoothstep(0, 1, clamp((2.4 - input.ballDistance) / 1.5, 0, 1)) * (input.ballHeight < 2.7 ? 1 : 0);
    if (reach <= 0.001) return;
    const low = smoothstep(0, 1, clamp((0.95 - input.ballHeight) / 0.6, 0, 1)) * reach;
    const high = clamp((input.ballHeight - 1.75) / 0.5, 0, 1) * reach;
    // Down on his haunches: one knee nearly to the turf, the other foot planted.
    t.thigh[0] = lerp(t.thigh[0]!, 1.25, low);
    t.knee[0] = lerp(lerp(t.knee[0]!, -1.9, low), -0.7, high);
    t.ankle[0] = lerp(t.ankle[0]!, 0.65, low);
    t.thigh[1] = lerp(t.thigh[1]!, 0.75, low);
    t.knee[1] = lerp(lerp(t.knee[1]!, -2.05, low), -0.7, high);
    t.ankle[1] = lerp(t.ankle[1]!, 0.5, low);
    t.lean += 1.12 * low;
    t.head -= 0.5 * low;
    t.lift += 0.3 * high * scale;
    // A hand on each side of the ball (or held out where it will arrive).
    const forward = clamp(input.ballForward, 0.12, 0.62);
    const height = clamp(input.ballHeight, 0.1, 2.4);
    const side = clamp(input.ballSide, -0.5, 0.5);
    this.handTo(0, forward, height, side - HAND_APART, reach);
    this.handTo(1, forward, height, side + HAND_APART, reach);
  }

  /** Rolled out: he steps into it, the arm swings back beside the hip and forward to the ground. */
  private rollOut(input: AnimationInput): void {
    const t = this.target;
    const k = this.kickingLeg;
    const step = k === 1 ? 0 : 1;
    const windup = input.phase === 'windup';
    const p = input.progress;
    const down = windup ? smoothstep(0.15, 0.9, p) : 1 - smoothstep(0.35, 1, p);
    // The foot opposite the throwing arm goes forward and takes the weight; the other trails.
    t.thigh[step] = 0.95 * down;
    t.knee[step] = -1.25 * down - 0.05;
    t.ankle[step] = 0.3 * down;
    t.thigh[k] = -0.35 * down;
    t.knee[k] = -1.0 * down - 0.05;
    t.lean = 0.95 * down;
    t.head = -0.45 * down;
    t.raise[step] = 0.5 * down + 0.05;
    t.swing[step] = -0.3 * down;
    t.elbow[step] = 0.35;
    if (windup) {
      const both = 1 - smoothstep(0.1, 0.35, p);
      this.handTo(k, input.ballForward, input.ballHeight, input.ballSide);
      if (both > 0) this.handTo(step, input.ballForward, input.ballHeight, input.ballSide - (k === 1 ? HAND_APART : -HAND_APART), both);
    } else {
      // The arm follows through toward where the ball has gone, then drops.
      const f = 1 - smoothstep(0.3, 1, p);
      t.swing[k] = (1.25 + 0.5 * smoothstep(0, 0.4, p)) * f + t.lean * 0.5;
      t.elbow[k] = 0.15 + 0.2 * (1 - f);
      t.raise[k] = 0.05;
    }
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
    // Past straight overhead, so the two hands come together behind the ball.
    t.raise[lead] = 3.3 * amount;
    t.raise[trail] = 3.4 * amount;
    t.swing[0] = t.swing[1] = 0.12 * amount;
    t.elbow[0] = t.elbow[1] = 0.12 * amount;
    t.thigh[lead] = 0.1;
    t.thigh[trail] = 0.35 * amount;
    t.knee[trail] = -0.5 * amount;
    t.lean = 0.1;
    if (getUp > 0 && getUp < 1) {
      // Up by way of one knee and a hand on the turf, not like a plank being raised.
      const kneel = Math.sin(getUp * Math.PI);
      t.thigh[lead] = 0.1 + 0.5 * kneel;
      t.knee[lead] = -1.9 * kneel;
      t.thigh[trail] = 0.35 * amount + 1.2 * kneel;
      t.knee[trail] = -0.5 * amount - 1.5 * kneel;
      t.lean += 0.55 * kneel;
      t.height -= 0.18 * kneel;
      // The lower hand pushes off the turf, the upper one comes down in front of him.
      const down = 1 - smoothstep(0, 0.3, getUp);
      t.raise[lead] = 3.3 * amount * down + 0.75 * kneel * (1 - down);
      t.raise[trail] = 3.4 * amount * down + 0.15 * kneel;
      t.swing[lead] = 0.35 * kneel;
      t.swing[trail] = 0.9 * kneel;
      t.elbow[trail] = 0.6 * kneel;
    }
    // He has the ball: once he is down the arms close round it, and it comes up with him.
    if (input.holdingBall) {
      const hug = airborne ? smoothstep(0.7, 1, p) : smoothstep(0, 0.4, p);
      t.raise[0] = lerp(t.raise[0]!, -0.2, hug);
      t.raise[1] = lerp(t.raise[1]!, -0.2, hug);
      t.swing[0] = t.swing[1] = lerp(t.swing[0]!, 0.75, hug);
      t.elbow[0] = t.elbow[1] = lerp(t.elbow[0]!, 1.45, hug);
    }
  }

  private resetTarget(): void {
    const t = this.target;
    t.lean = 0;
    t.roll = 0;
    t.hipPitch = 0;
    t.twist = 0;
    t.lift = 0;
    t.height = STANDING_HIP;
    t.heightWeight = 0;
    t.head = 0;
    for (let i = 0; i < 2; i++) {
      t.thigh[i] = 0;
      t.legOut[i] = 0;
      t.spread[i] = 0;
      t.toe[i] = 0;
      t.knee[i] = 0;
      t.ankle[i] = 0;
      t.swing[i] = 0;
      t.raise[i] = 0;
      t.reach[i] = 0;
      t.elbow[i] = 0;
    }
  }

  /** How far the lower foot hangs below the hips in a pose. */
  private footDrop(p: Pose): number {
    const { thigh: T, shin: S, foot: F } = this.rig.dims;
    let drop = 0;
    for (let i = 0; i < 2; i++) {
      const a = p.thigh[i]!;
      const d = (T * Math.cos(a) + S * Math.cos(a + p.knee[i]!)) * Math.cos(STANCE_SPREAD + p.spread[i]!) + F;
      if (d > drop) drop = d;
    }
    return drop;
  }

  private apply(): void {
    const c = this.current;
    const rig = this.rig;
    const { hipHeight } = rig.dims;
    for (let i = 0; i < 2; i++) {
      const outward = i === 0 ? 1 : -1;
      rig.thighs[i]!.rotation.z = c.thigh[i]!;
      rig.thighs[i]!.rotation.y = -c.legOut[i]!;
      // A slightly open athletic stance, so the two legs read apart at match distance.
      rig.thighs[i]!.rotation.x = outward * (STANCE_SPREAD + c.spread[i]!);
      rig.knees[i]!.rotation.z = c.knee[i]!;
      rig.kneeCaps[i]!.rotation.z = -c.knee[i]! * 0.5;
      rig.ankles[i]!.rotation.z = c.ankle[i]!;
      rig.toes[i]!.rotation.z = c.toe[i]!;
      const shoulder = rig.shoulders[i]!;
      shoulder.rotation.z = c.swing[i]!;
      shoulder.rotation.x = (i === 0 ? 1 : -1) * c.raise[i]!;
      shoulder.rotation.y = (i === 0 ? 1 : -1) * c.reach[i]!;
      rig.elbows[i]!.rotation.z = c.elbow[i]!;
      rig.elbowCaps[i]!.rotation.z = -c.elbow[i]! * 0.5;
      // The hand follows the forearm a little, so a bent arm ends in a soft wrist.
      rig.wrists[i]!.rotation.z = c.elbow[i]! * 0.2;
    }
    // Lean is shared between the waist and the chest joints (a curved back, not a hinge);
    // the chest carries most of the twist.
    rig.spine.rotation.z = -c.lean * 0.45;
    rig.spine.rotation.y = -c.twist * 0.3;
    rig.chest.rotation.z = -c.lean * 0.55;
    rig.chest.rotation.y = -c.twist * 0.7;
    rig.head.rotation.z = -c.head;
    rig.hips.rotation.x = c.roll;
    rig.hips.rotation.z = c.hipPitch;

    // Ground contact: the lower foot rests on the turf.
    const footHeight = Math.min(this.footDrop(c), hipHeight);
    const posed = c.height * (hipHeight / STANDING_HIP);
    rig.hips.position.y = Math.max(0.12, footHeight + (posed - footHeight) * c.heightWeight + c.lift);
  }
}
