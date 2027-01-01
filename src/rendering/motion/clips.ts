import { Curve } from './Curve';
import { Clip } from './Pose';

/**
 * The drawn part of the movements: key frames, in radians, for the right foot (a left-footer
 * gets the mirror image). Times run from 0 to 1 over a phase of the simulation's action. The
 * feet on the ground and the foot on the ball are not drawn: IK puts them where they belong.
 */

/**
 * Arms of a runner over one gait cycle: left arm, which goes forward with the right leg (0.75). Driven
 * back from the shoulder and opening as it goes, the hand behind his hip and clear of it; coming forward
 * it folds, the hand up in front of his chest.
 */
export const RunArms = {
  swing: new Curve([[0.25, -1.26], [0.75, 0.42]], true),
  elbow: new Curve([[0.25, 0.62], [0.75, 1.62]], true),
  raise: new Curve([[0.25, 0.34], [0.75, 0.16]], true),
  reach: new Curve([[0.25, 0.05], [0.75, -0.3]], true),
} as const;

/** The same for a walk: hanging, easy, from the shoulder. */
export const WalkArms = {
  swing: new Curve([[0.25, -0.34], [0.75, 0.3]], true),
  elbow: new Curve([[0.25, 0.2], [0.75, 0.48]], true),
  raise: new Curve([[0.25, 0.12], [0.75, 0.08]], true),
  reach: new Curve([[0.25, 0], [0.75, -0.12]], true),
} as const;

/** What a strike is made of: the body and the striking leg, before the ball and after it. */
export interface Strike {
  readonly bodyBefore: Clip;
  readonly legBefore: Clip;
  readonly bodyAfter: Clip;
  readonly legAfter: Clip;
  /** The foot turned out: the ball is met with its inside. */
  readonly open: number;
  /** Where the ankle is at the ball: behind its centre, and above it (m). */
  readonly behind: number;
  readonly above: number;
}

/**
 * With the laces. The hip opens and the heel comes up behind; the thigh goes first and the knee
 * is left behind until the last moment, then whips through. The other arm swings across against it.
 */
const drive = (power: number, back: number): Strike => ({
  open: 0,
  behind: 0.17,
  above: 0.05,
  // Wound up like a bow: the far arm thrown up and wide, the near one back, hips open, chest over the ball.
  bodyBefore: new Clip({
    yaw: [[0, 0.14], [0.5, 0.55 * power], [1, 0.02]],
    chest: [[0, -0.05], [0.5, -0.34 * power], [1, 0.05]],
    lean: [[0, 0.1], [0.5, 0.13 - back], [1, 0.2 - back]],
    roll: [[0, 0], [0.5, -0.13 * power], [1, -0.24 * power]],
    head: [[0, 0.1], [1, 0.32]],
    swingS: [[0, 0.1], [0.5, -0.2], [1, 0.3]],
    raiseS: [[0, 0.6], [0.45, 1.95 * power], [1, 1.6 * power]],
    elbowS: [[0, 0.5], [0.45, 0.22], [1, 0.25]],
    swingK: [[0, -0.3], [0.5, -0.8], [1, -0.55]],
    raiseK: [[0, 0.3], [0.5, 0.7], [1, 0.62]],
    elbowK: [[0, 0.8], [0.5, 0.4], [1, 0.45]],
  }),
  legBefore: new Clip({
    thighK: [[0, -0.35], [0.42, -1 * power], [0.75, -0.3], [1, 0.32]],
    kneeK: [[0, -1], [0.42, -1.5 - 0.5 * power], [0.76, -1.5], [1, -0.5]],
    ankleK: [[0, -0.2], [0.5, -0.6], [1, -0.55]],
    spreadK: [[0, 0.02], [0.5, 0.14], [1, 0]],
  }),
  bodyAfter: new Clip({
    yaw: [[0, 0.02], [0.28, -0.5 * power], [0.7, -0.28 * power], [1, 0]],
    chest: [[0, 0.05], [0.28, 0.34 * power], [0.8, 0.1], [1, 0]],
    lean: [[0, 0.2 - back], [0.25, 0.3 * power - back], [0.7, 0.18], [1, 0.1]],
    roll: [[0, -0.24 * power], [0.4, -0.12 * power], [1, 0]],
    head: [[0, 0.32], [0.5, -0.05], [1, -0.05]],
    swingS: [[0, 0.3], [0.28, 1.05 * power], [0.8, 0.5], [1, 0.2]],
    raiseS: [[0, 1.6 * power], [0.3, 0.9 * power], [1, 0.2]],
    elbowS: [[0, 0.25], [0.4, 0.65], [1, 0.7]],
    swingK: [[0, -0.55], [0.28, -1.1 * power], [0.8, -0.4], [1, 0]],
    raiseK: [[0, 0.62], [0.3, 0.6], [1, 0.2]],
    elbowK: [[0, 0.45], [1, 0.8]],
  }),
  legAfter: new Clip({
    thighK: [[0, 0.32], [0.24, 0.55 + 0.75 * power], [0.45, 0.5 + 0.6 * power], [0.8, 0.45], [1, 0.3]],
    kneeK: [[0, -0.5], [0.16, -0.12], [0.45, -0.5], [0.8, -0.85], [1, -0.6]],
    ankleK: [[0, -0.55], [0.4, -0.45], [1, 0]],
    spreadK: [[0, 0], [0.3, -0.16 * power], [1, 0]],
  }),
});

/** With the inside of the foot: hips square, the leg turned out like a gate, a short swing through the ball. */
const sideFoot: Strike = {
  open: 0.95,
  behind: 0.12,
  above: 0,
  bodyBefore: new Clip({
    yaw: [[0, 0.05], [0.5, 0.2], [1, 0.05]],
    chest: [[0, 0], [1, 0]],
    lean: [[0, 0.1], [1, 0.16]],
    roll: [[0, 0], [1, -0.09]],
    head: [[0, 0.05], [1, 0.22]],
    swingS: [[0, 0.1], [1, 0.3]],
    raiseS: [[0, 0.25], [1, 0.62]],
    elbowS: [[0, 0.7], [1, 0.6]],
    swingK: [[0, -0.1], [1, -0.3]],
    raiseK: [[0, 0.25], [1, 0.42]],
    elbowK: [[0, 0.8], [1, 0.7]],
  }),
  legBefore: new Clip({
    thighK: [[0, -0.15], [0.45, -0.42], [1, 0.3]],
    kneeK: [[0, -0.6], [0.45, -0.95], [1, -0.4]],
    ankleK: [[0, 0], [0.5, 0.2], [1, 0.15]],
    legOutK: [[0, 0.1], [0.5, 0.8], [1, 0.95]],
  }),
  bodyAfter: new Clip({
    yaw: [[0, 0.05], [0.3, -0.16], [1, 0]],
    chest: [[0, 0], [0.3, 0.1], [1, 0]],
    lean: [[0, 0.16], [0.4, 0.16], [1, 0.1]],
    roll: [[0, -0.09], [1, 0]],
    head: [[0, 0.22], [0.4, -0.05], [1, -0.05]],
    swingS: [[0, 0.3], [0.3, 0.5], [1, 0.15]],
    raiseS: [[0, 0.62], [1, 0.15]],
    elbowS: [[0, 0.6], [1, 0.7]],
    swingK: [[0, -0.3], [0.3, -0.45], [1, 0]],
    raiseK: [[0, 0.42], [1, 0.15]],
    elbowK: [[0, 0.7], [1, 0.8]],
  }),
  legAfter: new Clip({
    thighK: [[0, 0.3], [0.22, 0.72], [0.5, 0.5], [1, 0.25]],
    kneeK: [[0, -0.4], [0.22, -0.28], [0.55, -0.6], [1, -0.6]],
    ankleK: [[0, 0.15], [1, 0]],
    legOutK: [[0, 0.95], [0.3, 0.85], [0.75, 0.1], [1, 0]],
  }),
};

/** Under the ball: leaning back, the foot stopped short with the toes up. */
const scoop: Strike = {
  ...drive(0.72, 0.2),
  behind: 0.15,
  above: -0.02,
  legAfter: new Clip({
    thighK: [[0, 0.35], [0.25, 0.8], [0.6, 0.5], [1, 0.3]],
    kneeK: [[0, -0.55], [0.25, -0.62], [0.7, -0.7], [1, -0.6]],
    ankleK: [[0, -0.1], [0.25, 0.3], [1, 0]],
  }),
};

export const Strikes = { shot: drive(1, 0), lofted: drive(0.88, 0.16), chip: scoop, pass: sideFoot } as const;

/** A foot's way round the ball: metres from its centre, ahead and to the foot's own outside, and above the turf. */
export interface BallPath {
  readonly f: Curve;
  readonly out: Curve;
  readonly h: Curve;
  readonly heel: Curve;
  readonly weight: Curve;
}

/** Step-over: from inside, over the front of the ball, down on its outside. */
export const StepOverPath: BallPath = {
  f: new Curve([[0, -0.22], [0.3, 0.02], [0.52, 0.14], [0.76, 0.02], [1, -0.16]]),
  out: new Curve([[0, -0.06], [0.28, -0.2], [0.52, 0.02], [0.78, 0.27], [1, 0.22]]),
  h: new Curve([[0, 0.02], [0.28, 0.25], [0.55, 0.31], [0.8, 0.12], [1, 0]]),
  heel: new Curve([[0, 0.5], [0.4, 0.35], [0.8, 0.1], [1, 0]]),
  weight: new Curve([[0, 0], [0.14, 1], [0.86, 1], [1, 0]]),
};

/** Elastico: pushed out with the outside of the foot, then snapped back across with the inside. */
export const ElasticoPath: BallPath = {
  f: new Curve([[0, -0.1], [0.35, -0.06], [0.7, -0.06], [1, -0.2]]),
  out: new Curve([[0, -0.13], [0.36, -0.14], [0.52, 0.15], [0.8, 0.14], [1, 0.05]]),
  h: new Curve([[0, 0.03], [0.36, 0.04], [0.46, 0.13], [0.56, 0.04], [1, 0]]),
  heel: new Curve([[0, 0.3], [1, 0.1]]),
  weight: new Curve([[0, 0], [0.12, 1], [0.78, 1], [1, 0]]),
};
