import { strideLength } from '../../domain/models/Gait';
import { OwnStride, PLAIN, type Manner } from '../../domain/models/Manner';
import { clamp, lerp, smoothstep } from '../../domain/math/Vec';
import type { ActionKind, ActionPhase, KickKind } from '../../domain/models/MatchSnapshot';
import type { SkillMove } from '../../domain/models/PlayerCommand';
import type { CelebrationStyle } from '../../domain/models/Types';
import { ElasticoPath, RunArms, RunForms, Shots, StepOverPath, Strikes, WalkArms, type BallPath, type RunForm, type Strike } from '../motion/clips';
import { Footwork, type FootworkInput } from '../motion/Footwork';
import { footOf, reachAnkle, solveLeg, type FootPlace } from '../motion/LegIK';
import { BUILD, CHANNELS, packPose, resetPose, STANCE_SPREAD, STANDING_HIP, unpackPose, zeroPose, type Pose } from '../motion/Pose';
import type { PlayerRig } from './PlayerRig';

export { solveLeg };

/** Interpolated per-frame inputs (read from simulation snapshots, never written back). */
export interface AnimationInput {
  /** A pass for him that will come by at full stretch: where (his frame, m), and in how many seconds. */
  readonly catchIn?: { readonly f: number; readonly s: number; readonly time: number } | undefined;
  readonly speed: number;
  readonly sprinting: boolean;
  readonly action: ActionKind;
  readonly phase: ActionPhase;
  readonly progress: number;
  readonly kickKind: KickKind | null;
  /** Which way the last kick goes, off the way he faces (rad, + = to his right). */
  readonly kickTurn: number;
  /** How hard a shot was hit, 0 to 1, once it is hit. */
  readonly kickPower: number;
  readonly diveHeight: number;
  /** +1 when the action direction is to the player's right, -1 left. */
  readonly actionSide: number;
  readonly hasBall: boolean;
  readonly holdingBall: boolean;
  readonly isGoalkeeper: boolean;
  /** Where he is on the pitch and which way he faces: his feet are planted there. */
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  /** Velocity in his own frame (m/s): ahead, and to the right. */
  readonly ahead: number;
  readonly aside: number;
  /** Metres travelled this frame. */
  readonly distance: number;
  /** He was put somewhere else (a restart): the feet start afresh. */
  readonly teleported: boolean;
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

const TAU = Math.PI * 2;
/** No ball in sight (nothing was passed in). */
const NO_BALL = 9;

/**
 * A player's movement. The feet come first (`Footwork`): on the ground they stay where they
 * are, and the legs, hips and trunk follow from them by IK. Over that lie drawn key frames
 * (`clips`) for the arms, the strikes and the tricks, and the foot or the hands are put exactly
 * on the ball. Moves that leave the ground (slides, dives, overhead kicks) pose the whole body
 * themselves, and the feet take over again from wherever they end up.
 *
 * Each frame builds a target pose; only the jump when one movement takes over from another is
 * blended away (inertialization), so a strike keeps its snap and nothing pops. Kicks are keyed to
 * the simulation's phases: the foot meets the ball exactly when the ball leaves.
 */
export class PlayerAnimation {
  private readonly current = zeroPose();
  private readonly target = zeroPose();
  private readonly footwork: Footwork;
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
  /** The feet were in charge last frame. */
  private onFeet = false;
  /** How far he is down in a ready stance (eased), and how far through the action he was last frame. */
  private low = 0;
  private stretching: 0 | 1 | null = null;
  private lastProgress = 0;
  private look = 0;
  /** How a header is met: the lean to it, and how far up or down he has to go (m, for a 1.8 m player). */
  private readonly heading = { lean: 0, roll: 0, rise: 0 };
  /** How far up the thigh was as the foot met the ball. */
  private raised = 0;
  /** The striking leg of a side volley as it met the ball. */
  private readonly volley = { thigh: 1, knee: -0.3, legOut: 0, spread: 0 };
  /** How high the ball of a volley was: 0 at the knee and below, 1 at the chest. */
  private high = 0;
  /** Where the foot met the ball, off the drawn swing (thigh, knee, spread). */
  private readonly met: [number, number, number] = [0, 0, 0];
  /** A strike on its way through: it swings out into the next stride, longer than the kick itself lasts. */
  private through: { readonly strike: Strike; readonly leg: 0 | 1; readonly lasts: number; readonly soft: number; at: number } | null = null;
  private readonly place: FootPlace = { f: 0, s: 0, h: 0, heel: 0 };
  /** His own way of running, and of hitting a shot. */
  private readonly form: RunForm;
  private readonly shot: Strike;

  constructor(
    private readonly rig: PlayerRig,
    /** 1 = right foot, 0 = left foot. */
    private kickingLeg: 0 | 1,
    phaseSeed: number,
    manner: Manner = PLAIN,
  ) {
    this.form = RunForms[manner.run];
    this.shot = Shots[manner.shot];
    this.footwork = new Footwork(rig.dims, { stride: OwnStride[manner.run], knee: this.form.knee });
    this.footwork.gait = phaseSeed % 1;
    this.time = phaseSeed * 10;
  }

  /** The leg the next kick uses: the strong foot, or the other one for a weak-foot strike. */
  setKickingLeg(leg: 0 | 1): void {
    this.kickingLeg = leg;
  }

  get kickLeg(): 0 | 1 {
    return this.kickingLeg;
  }

  /** The foot that came down in this frame, walking or running (0 left, 1 right). */
  get landed(): 0 | 1 | null {
    return this.onFeet ? this.footwork.landed : null;
  }

  get state(): AnimationState {
    return this._state;
  }

  update(input: AnimationInput, dt: number): void {
    this.time += dt;
    resetPose(this.target);
    this._state = this.chooseState(input);
    const airborne = this.wholeBody(input);
    if (airborne === null) this.stepping(input, dt);
    this.onFeet = airborne === null;
    this.lastProgress = input.progress;
    this.inertialize(input, dt, (1.5 * Math.LN2) / (airborne ?? this.sharpness(input)));
    this.apply();
  }

  /** How quickly the last movement gives way to this one. */
  private sharpness(input: AnimationInput): number {
    switch (this._state) {
      case 'kick':
        return input.kickKind === 'sideVolley' ? 125 : 75;
      case 'skill':
        return 34;
      case 'dribble':
        return 34;
      case 'celebrate':
        return 26;
      default:
        return 30;
    }
  }

  /** The movements that pose the whole body, feet and all; returns how sharply, or null if the feet are in charge. */
  private wholeBody(input: AnimationInput): number | null {
    switch (this._state) {
      case 'tackle':
        this.tackle(input);
        return 26;
      case 'slide':
        this.slide(input);
        return 20;
      case 'dive':
        this.dive(input);
        return 18;
      case 'stumble':
        this.stumble(input);
        return 24;
      case 'kick': {
        const kind = input.kickKind;
        if (kind === 'overhead') this.overheadKick(input);
        else if (kind === 'sideVolley') this.sideVolley(input);
        else if (kind === 'throw') this.rollOut(input);
        else if (input.skillMove === 'rabona') this.rabona(input, this.kickingLeg, (1 - this.kickingLeg) as 0 | 1, 0.8);
        else return null;
        return kind === 'sideVolley' ? 125 : 75;
      }
      default:
        return null;
    }
  }

  // ---------------------------------------------------------------------------
  // On his feet
  // ---------------------------------------------------------------------------

  /** Everything done standing or running: the feet first, then the trunk over them, then what the free limbs do. */
  private stepping(input: AnimationInput, dt: number): void {
    const t = this.target;
    const feet = this.footwork;
    const state = this._state;
    const k = this.kickingLeg;
    const sup = (1 - k) as 0 | 1;
    this.low += (this.readiness(input) - this.low) * (1 - Math.exp(-dt * 14));
    const at: FootworkInput = { x: input.x, z: input.z, facing: input.facing, ahead: input.ahead, aside: input.aside, distance: input.distance, hasBall: input.hasBall, low: this.low };
    if (input.teleported) feet.forget();
    else if (!this.onFeet && this.initialised) feet.adopt(this.current, this.rig.hips.position.y, at);

    const strike = state === 'kick' && input.kickKind !== 'header' ? this.strikeFor(input.kickKind) : null;
    const through = this.followThrough(input, strike, dt);
    if (strike && input.phase === 'windup') {
      const pace = Math.max(3, (input.progress - this.lastProgress) / Math.max(dt, 1e-3));
      const right = k === 1 ? 1 : -1;
      const near = input.ballDistance < 1.3 && input.ballHeight < 0.5;
      feet.brace(sup, (1 - input.progress) / pace, input.speed, near ? { f: clamp(input.ballForward - 0.12, -0.1, 0.5), s: clamp(input.ballSide - right * 0.24, -0.4, 0.4) } : null, dt);
    }
    if (state === 'dribble') this.meetTheTouch(input, dt);
    feet.update(at, dt);
    const lunge = state === 'dribble' || state === 'soleHold' || input.catchIn !== undefined ? this.stretch(input) : 0;
    if (state === 'dribble' && lunge === 0) this.dribbleTouch(input);

    feet.carry(t);
    this.trunk(input);
    let drop = 0.16 * lunge + 0.12 * this.low + this.form.sit * (feet.standing ? 0 : feet.pace);
    let free: 0 | 1 | null = null;
    switch (state) {
      case 'kick':
        if (!strike) drop = this.header(input);
        else if (!through) {
          free = k;
          strike.bodyBefore.over(t, input.progress, k, 1);
          this.openTo(input.kickTurn, smoothstep(0, 0.8, input.progress));
          // The higher the ball, the further back and away from it he leans, to get his leg up there.
          this.high = near(input) ? smoothstep(0.45, 1.15, input.ballHeight) : 0;
          this.leanAway(k, smoothstep(0.1, 0.9, input.progress));
          // He has picked his man out before he hits it.
          t.look = clamp(input.kickTurn * 0.7, -1.05, 1.05) * smoothstep(0, 0.35, input.progress) * (1 - smoothstep(0.55, 0.95, input.progress));
        }
        break;
      case 'skill':
        free = this.trick(input);
        break;
      case 'soleHold':
        this.soleHold(input);
        free = k;
        break;
      case 'gkHold':
        drop += this.crouchFor(input, true);
        break;
      case 'gkReady':
        drop += this.crouchFor(input, false);
        break;
      case 'celebrate':
        this.celebrate(input);
        break;
      default:
        break;
    }
    if (through) {
      if (this.hold(through.at) > 0.5) free = through.leg;
      const hold = 1 - smoothstep(0.45, 1, through.at);
      through.strike.bodyAfter.over(t, through.at, through.leg, hold);
      // Only a hard shot takes the whole body with it.
      Shots.snap.bodyAfter.over(t, through.at, through.leg, hold * through.soft);
      this.openTo(input.kickTurn, hold);
      this.leanAway(through.leg, hold);
    }
    feet.legs(t, drop, free, dt);
    // Up in the air the legs hang a little bent, the heels behind him.
    if (t.lift > 0 && state === 'kick' && !strike) for (const i of [0, 1] as const) {
      const up = Math.min(1, t.lift / 0.3);
      t.thigh[i] = lerp(t.thigh[i], i === k ? -0.18 : 0.12, 0.7 * up);
      t.knee[i] = lerp(t.knee[i], i === k ? -0.85 : -0.5, 0.7 * up);
    }
    if (through) this.strikingLeg(input, through.strike, through.leg, through.at, false);
    else if (strike) this.strikingLeg(input, strike, k, input.progress, true);
    else if (state === 'skill' && input.phase === 'windup') this.trickLeg(input, k);
    if (state === 'gkHold' || state === 'gkReady') this.keeperHands(input, state === 'gkHold');
    this.gaze(input, dt);
  }

  /** How far down in a ready stance he should be: keepers, defenders shuffling, anyone waiting near the ball. */
  private readiness(input: AnimationInput): number {
    switch (this._state) {
      case 'gkReady':
        return 1;
      case 'soleHold':
        return 0.25;
      case 'dribble':
      case 'gkHold':
      case 'celebrate':
      case 'kick':
        return 0;
      default: {
        const across = input.speed > 0.6 ? clamp((Math.abs(Math.atan2(input.aside, input.ahead)) - 0.6) / 0.7, 0, 1) : 0;
        const near = input.ballDistance >= NO_BALL ? 0 : 1 - smoothstep(2.5, 7, input.ballDistance);
        // On his way he runs tall. Only shuffling, or waiting on the spot near the ball, does he sit down a little.
        return Math.max(0.45 * across, 0.12 * near * (1 - smoothstep(0.3, 1.1, input.speed)));
      }
    }
  }

  /** Back, shoulders and arms of a man standing or running. */
  private trunk(input: AnimationInput): void {
    const t = this.target;
    const feet = this.footwork;
    const run = feet.standing ? 0 : feet.pace;
    const s01 = clamp(input.speed / 7.2, 0, 1);
    const way = feet.heading;
    const breathe = Math.sin(this.time * 2.1);
    const { low } = this;

    // Into the run and into the turn: forward as he pushes off, back on his heels as he brakes.
    const push = clamp(input.accel * 0.022, -0.12, 0.16);
    t.lean = 0.05 + (0.22 * s01 + 0.16 * feet.speeding) * Math.max(0, way.f) + push * way.f + 0.24 * low + (input.hasBall ? 0.05 : 0) + (feet.standing ? 0.012 * breathe : 0);
    const { form } = this;
    const own = run * lerp(0.55, 1, feet.speeding) * Math.max(0, way.f);
    t.lean += form.lean * own;
    t.roll += push * way.s * 0.6 + clamp(input.turnRate * input.speed * 0.028, -0.26, 0.26) * (this._state === 'skill' ? 0.35 : 1);
    // The shoulders answer the hips and stay square to where he looks.
    const swing = feet.standing ? 0 : feet.swingOfHips;
    // A firm trunk: only the hips and the arms work, the chest hardly turns.
    t.twist = -(0.4 + 0.4 * run) * swing + 0.12 * feet.turned - t.yaw;

    const wide = Math.max(low, input.hasBall ? 0.25 * (1 - 0.6 * s01) : 0, 0.6 * Math.abs(way.s) * run);
    for (const i of [0, 1] as const) {
      const at = feet.gait + (i === 0 ? 0 : 0.5);
      const walk = feet.standing ? 0 : smoothstep(0.35, 1.2, input.speed);
      // An arm hangs from a leaning chest: it swings about the vertical, not about the back.
      t.swing[i] = t.lean + lerp(0.03 * walk + WalkArms.swing.at(at) * walk, RunArms.swing.at(at) * lerp(0.78, 1, feet.speeding) * lerp(1, form.pump, own), run);
      t.elbow[i] = lerp(lerp(0.28, WalkArms.elbow.at(at), walk), RunArms.elbow.at(at) + form.fold * own, run);
      t.raise[i] = lerp(lerp(0.15, WalkArms.raise.at(at), walk), RunArms.raise.at(at) + form.wide * own, run);
      t.reach[i] = lerp(WalkArms.reach.at(at) * walk, RunArms.reach.at(at), run);
      // Ready, or with the ball: arms out and bent for balance.
      t.swing[i] = lerp(t.swing[i], t.lean + 0.15 + 0.35 * (t.swing[i] - t.lean), wide);
      t.raise[i] = lerp(t.raise[i], 0.5 + 0.02 * breathe, wide);
      t.elbow[i] = lerp(t.elbow[i], 0.95, wide);
    }
  }

  /** The head stays up while the back leans, and turns to the ball. */
  private gaze(input: AnimationInput, dt: number): void {
    const t = this.target;
    const seen = input.ballDistance !== NO_BALL;
    const to = Math.atan2(input.ballSide, input.ballForward);
    const chest = t.yaw + t.twist;
    // A ball behind him is not worth breaking his neck for.
    const want = seen && Math.abs(to) < 2.3 ? clamp(to - chest, -1.05, 1.05) : 0;
    this.look += (want - this.look) * (1 - Math.exp(-dt * 8));
    t.look = this.look;
    const s = this._state;
    if (s === 'kick' || s === 'celebrate') return;
    const down = seen ? clamp(Math.atan2(1.6 - input.ballHeight, Math.max(1.2, input.ballDistance)), -0.6, 0.62) : 0;
    t.head = -0.75 * t.lean + (s === 'gkHold' ? 0 : 0.55 * down);
  }

  // ---------------------------------------------------------------------------
  // The ball at his feet
  // ---------------------------------------------------------------------------

  /** The cycle is nudged so that the preferred foot swings forward as the planned touch falls due. */
  private meetTheTouch(input: AnimationInput, dt: number): void {
    if (input.touchIn <= 0 || input.touchIn >= 0.6) return;
    const want = this.kickingLeg === 0 ? 0.25 : 0.75;
    const predicted = this.footwork.gait + (input.speed * input.touchIn) / strideLength(input.speed);
    let err = want - (predicted - Math.floor(predicted));
    if (err > 0.5) err -= 1;
    if (err < -0.5) err += 1;
    // Gently (at most ~0.8 of a cycle per second), so the legs never jump.
    this.footwork.hurry(clamp(err * Math.min(1, dt / Math.max(input.touchIn, 0.06)) * 0.6, -0.8 * dt, 0.8 * dt));
  }

  /** A pass caught at full stretch: the leg on that side goes out to the ball and comes back in with it. Returns how far out (0-1). */
  private stretch(input: AnimationInput): number {
    const coming = input.catchIn;
    let { ballForward: f, ballSide: s } = input;
    let out = 0;
    if (coming) {
      // On its way: the leg is out there when the ball is.
      ({ f, s } = coming);
      out = 1 - smoothstep(0.05, 0.22, coming.time);
    } else if (input.sinceTouch < 0.3 && input.ballHeight < 0.45 && input.ballDistance < 1.1) {
      out = smoothstep(0.58, 0.74, input.ballDistance) * (1 - smoothstep(0.2, 0.3, input.sinceTouch));
    }
    if (out <= 0) {
      this.stretching = null;
      return 0;
    }
    // The leg that went out is the one that brings it in, however he turns meanwhile.
    this.stretching ??= s > 0 ? 1 : 0;
    // The side of the foot against the ball.
    const far = Math.hypot(f, s);
    const k = (far - 0.06) / far;
    this.footwork.bend(this.stretching, f * k, s * k, 0.03, 0.1, out);
    return out;
  }

  /** Around the touch the swinging foot goes to the ball, wherever it is, then on to its landing. */
  private dribbleTouch(input: AnimationInput): void {
    if (input.ballDistance > 1.25 || input.ballHeight > 0.45) return;
    // Signed time from the touch: negative before it, positive after.
    const x = input.touchIn > 0 && input.touchIn < input.sinceTouch ? -input.touchIn : input.sinceTouch;
    const w = Math.exp(-((x / (x < 0 ? 0.075 : 0.11)) ** 2));
    if (w < 0.02) return;
    // The ball of the foot just behind the ball, heel up: pushed with the laces.
    this.footwork.touch(this.kickingLeg, clamp(input.ballForward - 0.2, -0.1, 0.66), clamp(input.ballSide, -0.42, 0.42), Math.max(0.03, input.ballHeight - BALL_RADIUS + 0.03), 0.42, w);
  }

  /** Standing on the ball: the sole of the preferred foot rests on top of it (pisada). */
  private soleHold(input: AnimationInput): void {
    const roll = 0.03 * Math.sin(this.time * 2.4);
    if (input.ballDistance < 0.85 && input.ballHeight < 0.3) {
      this.footwork.bend(this.kickingLeg, input.ballForward + 0.02 + roll, input.ballSide, input.ballHeight + BALL_RADIUS - 0.01, -0.12, 1);
    }
  }

  /** Follows a drawn way round the ball with one foot. */
  private round(input: AnimationInput, path: BallPath, p: number, leg: 0 | 1, mirror = 1): void {
    const w = path.weight.at(p);
    if (w <= 0 || input.ballDistance > 1.3) return;
    const right = leg === 1 ? 1 : -1;
    this.footwork.bend(leg, clamp(input.ballForward + path.f.at(p), -0.35, 0.75), clamp(input.ballSide + right * mirror * path.out.at(p), -0.6, 0.6), path.h.at(p), path.heel.at(p), w);
  }

  /** Skill moves: what the trunk sells and what the free foot does. Returns the leg that is off the ground for it. */
  private trick(input: AnimationInput): 0 | 1 | null {
    const t = this.target;
    const k = this.kickingLeg;
    const sup = (1 - k) as 0 | 1;
    const right = k === 1 ? 1 : -1;
    const p = clamp(input.progress, 0, 1);
    const side = input.actionSide >= 0 ? 1 : -1;
    const near = input.ballDistance < 1.1;
    const hump = Math.sin(Math.PI * p);
    const arms = (raise: number, elbow: number): void => {
      for (const i of [0, 1] as const) {
        t.raise[i] = Math.max(t.raise[i], raise);
        t.elbow[i] = lerp(t.elbow[i], elbow, Math.min(1, raise * 1.6));
      }
    };
    switch (input.skillMove) {
      case 'stepOver': {
        this.round(input, StepOverPath, p, k);
        // The shoulders go the way of the foot, then come back.
        t.roll += 0.2 * right * hump;
        t.yaw += 0.3 * right * hump;
        t.twist += 0.12 * right * hump;
        t.lean += 0.08;
        arms(0.35 + 0.35 * hump, 0.75);
        return k;
      }
      case 'elastico': {
        // Outside of the foot pushes the ball out, then the inside whips it back across.
        this.round(input, ElasticoPath, p, k, -side * right);
        const back = smoothstep(0.35, 0.7, p);
        t.roll += 0.26 * side * back - 0.16 * side * (1 - back) * smoothstep(0, 0.2, p);
        t.twist += 0.25 * side * back;
        t.lean += 0.08;
        arms(0.45 + 0.25 * hump, 0.7);
        return k;
      }
      case 'dragBack': {
        if (p < 0.5 && near) {
          // Sole on the ball, rolling it back under the body.
          this.footwork.bend(k, input.ballForward + 0.02, input.ballSide, input.ballHeight + BALL_RADIUS - 0.01, -0.1, smoothstep(0, 0.08, p) * (1 - smoothstep(0.38, 0.5, p)));
          t.lean -= 0.14 * (1 - smoothstep(0.3, 0.5, p));
          arms(0.45, 0.8);
          return k;
        }
        t.roll += 0.14 * side;
        return null;
      }
      case 'roulette': {
        // Sole on the ball, then the other sole as he comes round; arms out for balance.
        const leg = p < 0.5 ? k : sup;
        const u = Math.sin(Math.PI * ((p % 0.5) / 0.5));
        if (near) this.footwork.bend(leg, input.ballForward + 0.02, input.ballSide, input.ballHeight + BALL_RADIUS - 0.01, 0.12, smoothstep(0, 0.35, u));
        t.lean += 0.04;
        arms(0.85, 0.45);
        return leg;
      }
      case 'fakeShot': {
        if (input.phase === 'windup') {
          // The shot's back-swing, which then never comes through.
          const strike = this.shot;
          strike.bodyBefore.over(t, p * 0.5, k, 1);
          return k;
        }
        t.roll += 0.12 * side * (1 - p);
        t.lean += 0.08;
        return null;
      }
      case 'sideStep': {
        // Outside of the foot across the body, hips leaning into the new direction.
        const push = 1 - smoothstep(0.25, 0.55, p);
        if (near) this.footwork.bend(k, clamp(input.ballForward - 0.14, -0.1, 0.6), clamp(input.ballSide - side * 0.1, -0.5, 0.5), 0.04, 0.3, push * smoothstep(0, 0.12, p));
        t.roll += 0.2 * side * Math.min(1, p * 2);
        arms(0.45, 0.8);
        return push > 0.05 ? k : null;
      }
      case 'bodyFeint': {
        // The shoulder drops hard to the feint side and the leg on that side steps out.
        const leg = side > 0 ? 1 : 0;
        const a = smoothstep(0, 0.45, p) * (1 - smoothstep(0.62, 1, p));
        this.footwork.bend(leg, 0.12, 0.42 * side, 0.1 * Math.sin(Math.PI * Math.min(1, p / 0.45)), 0, a);
        t.roll += 0.3 * side * a;
        t.twist += 0.42 * side * a;
        t.lean += 0.12 * a;
        arms(0.4 + 0.3 * a, 0.7);
        return null;
      }
      case 'rainbow':
      case 'sombrero': {
        if (input.phase === 'windup') {
          const e = smoothstep(0, 1, p);
          t.lean += (input.skillMove === 'rainbow' ? 0.2 : -0.12) * e;
          arms(0.6 * e, 0.7);
          // The toe scoops under the ball and lifts it (the rainbow's heel is posed after the legs).
          if (input.skillMove === 'sombrero' && near) this.footwork.bend(k, clamp(input.ballForward - 0.1, -0.1, 0.7), input.ballSide, 0.02 + 0.22 * smoothstep(0.55, 1, p), -0.25 * e, smoothstep(0, 0.3, p));
          return k;
        }
        // Off after it, arms still up from the flick for a moment.
        arms(0.1 + 0.6 * (1 - smoothstep(0, 0.25, p)), 0.8);
        return null;
      }
      case 'nutmeg': {
        // A quick poke with the outside of the foot, then the sprint round him.
        const poke = 1 - smoothstep(0.04, 0.16, p);
        if (near) this.footwork.bend(k, clamp(input.ballForward - 0.16, -0.1, 0.75), input.ballSide, 0.03, 0.3, poke);
        t.lean += 0.12;
        return poke > 0.05 ? k : null;
      }
      default:
        // Burst: an explosive, low sprint after the knock-on.
        t.lean += 0.12;
        return null;
    }
  }

  /** Tricks whose free leg is drawn rather than put on the ball. */
  private trickLeg(input: AnimationInput, k: 0 | 1): void {
    const t = this.target;
    const p = input.progress;
    if (input.skillMove === 'fakeShot') this.shot.legBefore.over(t, p * 0.5, k, smoothstep(0, 0.2, p));
    else if (input.skillMove === 'rainbow') {
      // The ball is rolled up the back of the standing leg: the heel kicks up behind.
      const e = smoothstep(0, 1, p);
      t.thigh[k] = lerp(t.thigh[k], -0.25, e);
      t.knee[k] = lerp(t.knee[k], -1.9, e);
      t.ankle[k] = lerp(t.ankle[k], -0.4, e);
    }
  }

  // ---------------------------------------------------------------------------
  // Strikes
  // ---------------------------------------------------------------------------

  /**
   * Once the ball is struck the leg swings on by its own clock, into the next stride: the game is done
   * with a kick in a fifth of a second, a leg is not. Any other movement takes over at once.
   */
  private followThrough(input: AnimationInput, strike: Strike | null, dt: number): typeof this.through {
    if (strike) {
      if (input.phase === 'windup') this.through = null;
      else this.through ??= { strike, leg: this.kickingLeg, lasts: strike.lasts ?? THROUGH[strikeOf(input.kickKind)], soft: input.kickKind === 'shot' ? SOFTLY * (1 - input.kickPower) : 0, at: 0 };
    } else if (!RUNS_ON.has(this._state)) this.through = null;
    if (this.through && (this.through.at += dt / this.through.lasts) >= 1) this.through = null;
    return this.through;
  }

  /** A shot is his own; passes and lofted balls are everybody's. */
  private strikeFor(kind: KickKind | null): Strike {
    return kind === 'shot' ? this.shot : Strikes[strikeOf(kind)];
  }

  /** How much of the striking leg is still the strike's: all of it on the way up, none once it comes down as his next step. */
  private hold(at: number): number {
    return 1 - smoothstep(0.42, 0.84, at);
  }

  /** Away from the striking leg and back, as far as the height of the ball asks for. */
  private leanAway(leg: 0 | 1, weight: number): void {
    const t = this.target;
    const w = this.high * weight;
    t.lean -= 0.42 * w;
    t.roll -= (leg === 1 ? 1 : -1) * 0.26 * w;
    t.head += 0.25 * w;
  }

  /** The chest opens further toward a pass to the side than the hips do. */
  private openTo(turn: number, weight: number): void {
    this.target.twist += clamp(turn, -1.5, 1.5) * 0.24 * weight;
  }

  /**
   * The leg that strikes: drawn swing, with the foot put on the ball for the contact. It swings the way
   * the ball goes, whichever way he faces: across the body off the inside of the foot, out to his own
   * side off the outside of it, or back off the heel.
   */
  private strikingLeg(input: AnimationInput, strike: Strike, k: 0 | 1, p: number, windup: boolean): void {
    const t = this.target;
    const right = k === 1 ? 1 : -1;
    const weight = windup ? 1 : this.hold(p);
    const thigh = t.thigh[k];
    const knee = t.knee[k];
    const ankle = t.ankle[k];
    const spread = t.spread[k];
    // The drawn leg hangs from hips that lean and turn; it is drawn upright, so the hips' tilt is taken out.
    t.thigh[k] = t.knee[k] = t.ankle[k] = t.spread[k] = t.toe[k] = 0;
    (windup ? strike.legBefore : strike.legAfter).over(t, p, k, 1);
    if (!windup && this.through) Shots.snap.legAfter.over(t, p, k, this.through.soft);
    const most = strike.open > 0 ? Math.PI : 1.1;
    const turn = clamp(input.kickTurn, -most, most);
    const [ahead, aside] = [Math.cos(turn), Math.sin(turn)];
    const swing = t.thigh[k];
    t.thigh[k] = swing * ahead;
    t.spread[k] = t.spread[k] * ahead + swing * aside * right * 0.8;
    if (!windup && ahead < 0) t.knee[k] += ahead * 0.7 * smoothstep(0, 0.25, p); // the heel comes up behind him
    // Up at his hip the foot cannot be turned out as it is on the turf: a high ball goes off the instep.
    const open = strike.open > 0 ? footOpen(turn * right, strike.open) * (1 - 0.9 * this.high) : 0;
    if (strike.open > 0) t.legOut[k] *= open / strike.open;
    const drawn = [t.thigh[k], t.knee[k], t.spread[k]] as const;
    const contact = windup ? smoothstep(0.7, 1, p) : 0;
    if (contact > 0 && input.ballDistance < 1.45) {
      const k1 = this.rig.dims.hipHeight / STANDING_HIP;
      t.legOut[k] = open * right;
      const beside = right * (strike.open > 0 ? 0.02 : 0.03) * Math.abs(ahead);
      reachAnkle(t, k, input.ballForward - strike.behind * k1 * ahead, Math.max(0.09, input.ballHeight + strike.above), input.ballSide - strike.behind * k1 * aside - beside, this.footwork.hipsUp, this.rig.dims);
      t.thigh[k] = lerp(drawn[0], t.thigh[k], contact);
      t.knee[k] = lerp(drawn[1], t.knee[k], contact);
      t.spread[k] = lerp(drawn[2], t.spread[k], contact);
    }
    // The ball was met beside the drawn swing: the swing goes on from there, not back to where it was drawn.
    const met = this.met;
    if (windup) {
      met[0] = t.thigh[k] - drawn[0];
      met[1] = t.knee[k] - drawn[1];
      met[2] = t.spread[k] - drawn[2];
      this.raised = t.thigh[k];
    } else {
      const still = 1 - smoothstep(0.1, 0.7, p);
      // Up there already, the leg does not fly up as far again: it comes down from where it met the ball.
      t.thigh[k] += met[0] * still;
      if (this.high > 0) t.thigh[k] = Math.min(t.thigh[k], Math.max(1.16, lerp(this.raised + 0.1, 0.6, smoothstep(0.15, 0.8, p))));
      t.knee[k] = Math.min(-0.04, t.knee[k] + met[1] * still);
      t.spread[k] += met[2] * still;
    }
    t.thigh[k] = lerp(thigh, t.thigh[k], weight);
    t.knee[k] = lerp(knee, t.knee[k], weight);
    t.ankle[k] = lerp(ankle, t.ankle[k], weight);
    t.spread[k] = lerp(spread, t.spread[k], weight);
    t.legOut[k] *= weight;
    // A keeper's long kick starts in his hands: they let the ball drop on to the swinging foot.
    if (input.holdingBall && windup) {
      const holding = 1 - smoothstep(0.35, 0.65, p);
      this.handTo(0, input.ballForward, input.ballHeight, input.ballSide - HAND_APART, holding);
      this.handTo(1, input.ballForward, input.ballHeight, input.ballSide + HAND_APART, holding);
    }
  }

  /**
   * A header. The forehead goes to the ball, wherever it is: he leans to it, forward, back or to a side,
   * goes up for a high one and down on his knees for a low one, and nods through it the way it is to go.
   * Returns how far he is down on his knees.
   */
  private header(input: AnimationInput): number {
    const t = this.target;
    const p = input.progress;
    const windup = input.phase === 'windup';
    const scale = this.rig.dims.hipHeight / STANDING_HIP;
    const turn = clamp(input.kickTurn, -2, 2);
    const at = this.heading;
    if (windup) {
      // Behind the ball, seen from where it is to go; no further than a man can lean without falling over.
      let f = (input.ballForward - FOREHEAD * Math.cos(turn)) / scale;
      let s = (input.ballSide - FOREHEAD * Math.sin(turn)) / scale;
      const far = Math.hypot(f, s);
      const most = f < 0 ? 0.24 : 0.42;
      if (far > most) [f, s] = [(f / far) * most, (s / far) * most];
      at.lean = f / 0.47;
      at.roll = Math.asin(clamp(s / 0.63, -0.6, 0.6));
      const tall = Math.cos(at.roll) * (BUILD.waist + BUILD.ribs * Math.cos(0.45 * at.lean) + 0.395 * Math.cos(at.lean));
      at.rise = clamp(input.ballHeight / scale - 0.02 - tall - 0.965, -0.45, 0.5);
    }
    const hit = windup ? smoothstep(0, 1, p) : 1 - smoothstep(0.2, 1, p);
    const nod = windup ? 0 : Math.sin(Math.PI * Math.min(1, p * 1.6));
    // Back a little before it, and through it after: the strength comes from the trunk, not from the neck.
    const cock = windup ? -0.16 * Math.sin(Math.PI * p) : 0.2 * nod;
    t.lean = lerp(t.lean, at.lean + cock * Math.cos(turn), hit);
    t.roll = lerp(t.roll, at.roll + cock * Math.sin(turn), hit);
    t.twist += clamp(turn, -1.1, 1.1) * 0.45 * hit;
    t.look = clamp(turn * 0.5, -0.8, 0.8) * hit;
    t.head = (-0.55 * Math.max(0, at.lean) + 0.1 + 0.4 * nod) * hit;
    t.lift = Math.max(0, at.rise) * hit * scale;
    for (const i of [0, 1] as const) {
      // Arms out for balance, the one on the side he leans to lower.
      const near = (i === 1 ? 1 : -1) * Math.sign(at.roll) * Math.min(1, Math.abs(at.roll) * 2);
      t.raise[i] = lerp(t.raise[i], 0.72 - 0.25 * near, hit);
      t.swing[i] = lerp(t.swing[i], 0.1 + t.lean - 0.35 * nod, hit);
      t.elbow[i] = lerp(t.elbow[i], 0.95, hit);
    }
    return Math.max(0, -at.rise) * hit;
  }

  // ---------------------------------------------------------------------------
  // The rest of the repertoire
  // ---------------------------------------------------------------------------

  /** Only the upper body celebrates; the legs run on. The arms come down as the runner brakes. */
  private celebrate(input: AnimationInput): void {
    if (input.phase !== 'active') return;
    const p = input.progress;
    const weight = smoothstep(0.05, 0.26, p) * (1 - smoothstep(0.73, 1, p)) * smoothstep(0.6, 2.1, input.speed);
    const t = this.target;
    if (input.celebrationStyle === 'fistPump') {
      const arm = this.kickingLeg;
      const pump = 0.5 + 0.5 * Math.sin(p * TAU * 2);
      t.raise[arm] = lerp(t.raise[arm], 1.65 + 0.9 * pump, weight);
      t.swing[arm] = lerp(t.swing[arm], 0.28, weight);
      t.elbow[arm] = lerp(t.elbow[arm], 0.62 + 0.5 * (1 - pump), weight);
      t.reach[arm] *= 1 - weight;
      return;
    }
    const spread = input.celebrationStyle === 'armsSpread';
    const lift = spread ? 1.46 : 2.55;
    for (const arm of [0, 1] as const) {
      t.raise[arm] = lerp(t.raise[arm], lift, weight);
      t.swing[arm] = lerp(t.swing[arm], spread ? -0.15 : 0.2, weight);
      t.elbow[arm] = lerp(t.elbow[arm], spread ? 0.12 : 0.46, weight);
      t.reach[arm] *= 1 - weight;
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
    const key = this.through ? 'through' : `${this._state}|${input.phase}|${input.skillMove ?? ''}`;
    const cur = this.cArr;
    if (!this.initialised) {
      cur.set(tgt);
      this.cPrev.set(tgt);
      this.off.fill(0);
      this.offV.fill(0);
      this.initialised = true;
    } else {
      const transition = key !== this.lastKey;
      // A sprinter's knee turns at up to about 25 rad/s; a strike is meant to whip through faster still.
      const jump = this._state === 'kick' || this.through !== null ? Infinity : 0.25 + 26 * dt;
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

  /**
   * A side volley: his shoulder points at the goal, the far leg comes up sideways and round on to the ball,
   * the trunk falls away over the standing leg, and the swing takes his hips round after it.
   */
  private sideVolley(input: AnimationInput): void {
    const t = this.target;
    const p = input.phase === 'active' ? 0 : input.progress;
    const windup = input.phase === 'windup';
    const k = this.kickingLeg;
    const sup = (1 - k) as 0 | 1;
    const goal = k === 1 ? -1 : 1; // the side the ball goes to: across him
    const reach = windup ? smoothstep(0, 0.9, p) : 1 - smoothstep(0.25, 1, p);
    const round = windup ? 0.55 * smoothstep(0.2, 1, p) : 0.55 + 0.45 * smoothstep(0, 0.4, p);
    const d = this.rig.dims;
    const scale = d.hipHeight / STANDING_HIP;
    if (windup) this.high = smoothstep(0.5, 1.3, input.ballHeight);
    t.yaw = goal * 0.95 * round * (windup ? 1 : 1 - smoothstep(0.5, 1, p));
    t.roll = goal * (0.24 + 0.26 * this.high) * reach;
    t.lean = (0.02 - 0.2 * this.high) * reach + 0.1 * (1 - reach);
    t.twist = -goal * 0.3 * (windup ? Math.sin(Math.PI * p) : -0.6 * reach);
    t.head = 0.12 * reach;
    t.look = -goal * 0.35 * (windup ? p : reach);
    t.heightWeight = 1;
    t.height = STANDING_HIP - 0.03 + 0.05 * this.high * reach;
    t.thigh[sup] = 0.1 * reach;
    t.knee[sup] = -0.2 * reach - 0.06;
    t.spread[sup] = 0.16 * reach;
    t.raise[sup] = 1.15 * reach + 0.1;
    t.raise[k] = 0.75 * reach + 0.1;
    t.swing[sup] = -0.3 * reach;
    t.swing[k] = (windup ? -0.5 : 0.35) * reach;
    t.elbow[0] = t.elbow[1] = 0.45;

    const met = this.volley;
    // Out to the side and folded before it comes round; straight through the ball and on across him after it.
    const out = k === 1 ? 1 : -1;
    const drawn = windup
      ? { thigh: lerp(0.2, 1, smoothstep(0.1, 0.8, p)), knee: -lerp(0.3, 1.25, Math.sin(Math.PI * Math.min(1, p * 1.1))), legOut: out * 0.9 * smoothstep(0, 0.5, p), spread: 0.25 * smoothstep(0, 0.6, p) }
      : { thigh: met.thigh * (1 - smoothstep(0.1, 0.85, p)), knee: lerp(met.knee, -0.55, Math.sin(Math.PI * p)), legOut: lerp(met.legOut, -out * 0.35, smoothstep(0, 0.4, p)) * (1 - smoothstep(0.5, 1, p)), spread: met.spread * (1 - smoothstep(0, 0.6, p)) };
    t.thigh[k] = drawn.thigh;
    t.knee[k] = drawn.knee;
    t.legOut[k] = drawn.legOut;
    t.spread[k] = drawn.spread;
    t.ankle[k] = -0.45 * reach;
    if (!windup) return;
    if (input.ballDistance < 1.45) {
      const way = clamp(input.kickTurn, -2, 2);
      const contact = smoothstep(0.45, 1, p);
      const from = [t.thigh[k], t.knee[k], t.legOut[k], t.spread[k]] as const;
      // The leg lies flat: turned out so that the laces meet the ball.
      t.legOut[k] = 0;
      reachAnkle(t, k, input.ballForward - 0.15 * scale * Math.cos(way), Math.max(0.2, input.ballHeight - 0.02), input.ballSide - 0.15 * scale * Math.sin(way), t.height * scale, d);
      t.thigh[k] = lerp(from[0], t.thigh[k], contact);
      t.knee[k] = lerp(from[1], t.knee[k], contact);
      t.legOut[k] = lerp(from[2], t.legOut[k], contact);
      t.spread[k] = lerp(from[3], t.spread[k], contact);
    }
    met.thigh = t.thigh[k];
    met.knee = t.knee[k];
    met.legOut = t.legOut[k];
    met.spread = t.spread[k];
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
    const [windup, active] = [input.phase === 'windup', input.phase === 'active'];
    const going = active ? p : windup ? 0 : 1;
    // The leg goes first, the hips follow it down; he comes up over the folded leg while he still slides.
    const reach = windup ? 0.8 * smoothstep(0, 1, p) : active ? 0.8 + 0.2 * smoothstep(0, 0.3, p) : 1 - smoothstep(0.15, 0.7, p);
    const down = windup ? 0.34 * smoothstep(0.1, 1, p) : active ? lerp(0.34, 1, smoothstep(0, 0.5, p)) : 1 - smoothstep(0.12, 0.72, p);
    const up = windup || active ? 0 : Math.sin(Math.PI * smoothstep(0.12, 0.95, p));
    t.height = lerp(STANDING_HIP, 0.22, down);
    // Carried by his standing leg until he sits, and by the other one as soon as it is under him.
    t.heightWeight = windup ? 0 : active ? smoothstep(0.05, 0.45, p) : smoothstep(0.3, 0.9, down);
    // Sitting back as he goes in, on to his hand as he slows down, then forward over his foot to get up.
    t.lean = -lerp(0.3, 0.72, smoothstep(0, 0.7, going)) * Math.max(down, 0.5 * reach) + 0.62 * up;
    t.head = 0.42 * down - 0.25 * up;
    t.roll = -0.24 * right * down;
    // The tackling leg skims the turf, toes up, a little bent once the ball is gone; then it is the one he stands up on.
    t.thigh[k] = 1.47 * reach + 0.85 * up;
    t.knee[k] = -(0.06 + 0.16 * smoothstep(0.5, 1, going)) * reach - 1.35 * up;
    t.ankle[k] = 0.25 * reach;
    // The other pushes off, and is folded under him: thigh forward and out, shin back along the turf.
    const push = windup ? Math.sin(Math.PI * p) : 0;
    t.thigh[sup] = 1.38 * down - 0.35 * push + 0.1 * up;
    t.knee[sup] = -2.6 * down - 0.35 * push - 0.9 * up;
    t.legOut[sup] = 0.4 * down * -right;
    t.ankle[sup] = -0.4 * Math.max(down, up);
    // One hand back on the turf, the other arm out for balance; both drive him up again.
    t.swing[sup] = -0.8 * down - 0.5 * up;
    t.raise[sup] = 0.38 * down + 0.15 * up;
    t.elbow[sup] = lerp(0.9, 0.15, down);
    t.swing[k] = 0.45 * down + 0.5 * up;
    t.raise[k] = 0.8 * down + 0.15 * up;
    t.elbow[k] = lerp(1.2, 0.5, down);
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
      height: hip + scale * (BUILD.waist + BUILD.ribs * Math.cos(waist) + BUILD.shoulder * Math.cos(t.lean)),
      ahead: scale * (BUILD.ribs * Math.sin(waist) + BUILD.shoulder * Math.sin(t.lean)),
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
    solveLeg(-ahead, below, BUILD.upperArm * scale, BUILD.foreArm * scale, this.ik);
    t.swing[i] = lerp(t.swing[i]!, -this.ik[0] + t.lean, weight);
    t.elbow[i] = lerp(t.elbow[i]!, -this.ik[1], weight);
    // Sideways: turning the shoulder moves a hand held out in front, raising it one that hangs or is
    // held up. Shared by how far the hand is each way in the chest's own frame.
    const across = (i === 0 ? -1 : 1) * side - BUILD.across * scale;
    const out = ahead * Math.cos(t.lean) + below * Math.sin(t.lean);
    const down = below * Math.cos(t.lean) - ahead * Math.sin(t.lean);
    const span = Math.max(0.06, out * out + down * down);
    t.reach[i] = lerp(t.reach[i]!, clamp((across * out) / span, -0.9, 0.9), weight);
    t.raise[i] = lerp(t.raise[i]!, clamp((across * down) / span, -0.9, 0.9), weight);
  }

  /** A ball low in front of a keeper is met down on his haunches, a high one by springing up. Returns how far down (m). */
  private crouchFor(input: AnimationInput, held: boolean): number {
    const reach = this.keeperReach(input, held);
    const t = this.target;
    const low = smoothstep(0, 1, clamp((0.95 - input.ballHeight) / 0.6, 0, 1)) * reach;
    t.lean += 1.08 * low;
    t.lift += 0.3 * clamp((input.ballHeight - 1.75) / 0.5, 0, 1) * reach * (this.rig.dims.hipHeight / STANDING_HIP);
    return 0.42 * low;
  }

  private keeperReach(input: AnimationInput, held: boolean): number {
    return held ? 1 : smoothstep(0, 1, clamp((2.4 - input.ballDistance) / 1.5, 0, 1)) * (input.ballHeight < 2.7 ? 1 : 0);
  }

  /** Both hands on the ball, or held out where it will arrive. A ball just caught is still on its way to the chest. */
  private keeperHands(input: AnimationInput, held: boolean): void {
    const reach = this.keeperReach(input, held);
    if (reach <= 0.001) return;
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
    rig.head.rotation.y = -c.look;
    rig.hips.rotation.x = c.roll;
    rig.hips.rotation.y = -c.yaw;
    rig.hips.rotation.z = c.hipPitch;

    // Ground contact: the lower foot rests on the turf.
    const footHeight = Math.min(this.footDrop(c), hipHeight);
    const posed = c.height * (hipHeight / STANDING_HIP);
    let hips = Math.max(0.12, footHeight + (posed - footHeight) * c.heightWeight + c.lift);
    // While one movement gives way to another a foot may dip: the body rides up rather than sink into the turf.
    if (this.onFeet) hips -= Math.min(0, footOf(c, 0, hips, rig.dims, this.place).h, footOf(c, 1, hips, rig.dims, this.place).h);
    rig.hips.position.y = hips;
  }
}

/** The middle of his head to the middle of the ball as he heads it (m). */
const FOREHEAD = 0.21;
/** The ball is there to be seen and struck. */
const near = (input: AnimationInput): boolean => input.ballDistance < 1.6;
/** How long a leg swings on after the ball has gone (s), until it lands as his next step. */
const THROUGH = { pass: 0.4, chip: 0.38, lofted: 0.44, shot: 0.43 } as const;
/** The softest shot is followed through this much like a mere jab at the ball. */
const SOFTLY = 0.85;
/** What he may be doing meanwhile; anything else ends the swing. */
const RUNS_ON: ReadonlySet<AnimationState> = new Set<AnimationState>(['idle', 'walk', 'jog', 'sprint']);

/**
 * How far the foot is turned out to meet the ball squarely. `turn`: how far to the kicking foot's own side
 * the ball goes. Straight on, the inside of the foot needs it wide open, across the body not at all; to its
 * own side the outside of the foot plays it, toes in; straight back it is the heel.
 */
const footOpen = (turn: number, open: number): number => {
  const quarter = Math.PI / 2;
  if (turn <= 0) return turn > -quarter ? open * (1 + turn / quarter) : 0;
  const outside = -0.5 * Math.max(0, 1 - Math.abs(turn - 0.9) / 0.9);
  return lerp(open * (1 - turn / quarter), outside, smoothstep(0.25, 0.7, turn));
};

/** The strike a kick is drawn as. */
const strikeOf = (kind: KickKind | null): keyof typeof Strikes => (kind === 'shot' || kind === 'lofted' || kind === 'chip' ? kind : 'pass');
