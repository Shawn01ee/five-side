import { lerp } from '../../domain/math/Vec';
import { Curve, type Key } from './Curve';

/** Left (0) and right (1) values of a joint. */
type Pair = [number, number];

/** Every joint angle the rig has, in radians, and where the hips are. */
export interface Pose {
  lean: number;
  roll: number;
  hipPitch: number;
  /** Hips turned against the way he faces (+ = to his right). */
  yaw: number;
  /** Thigh turned out about the vertical (rad, + = to the right). */
  legOut: Pair;
  /** Chest turned against the hips (rad, + = toward the right shoulder). */
  twist: number;
  /** Leg swung out to the side (rad, + = away from the other leg). */
  spread: Pair;
  /** Toes bent up at the ball of the foot (flicks, rolls under the sole, pushing off). */
  toe: Pair;
  /** Extra hip height (jumps, dives); negative lowers the body. */
  lift: number;
  /** Hip height (for a 1.8 m player) used when `heightWeight` is 1 (running, slides, dives). */
  height: number;
  /** 0 = hips rest on the feet, 1 = hips at `height`. */
  heightWeight: number;
  thigh: Pair;
  knee: Pair;
  ankle: Pair;
  swing: Pair;
  raise: Pair;
  /** An arm held out in front, turned outward at the shoulder (rad, negative = across the body). */
  reach: Pair;
  elbow: Pair;
  head: number;
  /** Head turned to a side (+ = to the right). */
  look: number;
}

/**
 * The build of a 1.8 m player (m): an athlete's, with long legs under a short, narrow trunk. The rig
 * is made to these sizes and everything that reaches for something goes by them.
 */
export const BUILD = {
  thigh: 0.465, shin: 0.445, foot: 0.07,
  /** Hip joint to waist, waist to ribs, ribs to shoulder and to the head's joint. */
  waist: 0.085, ribs: 0.17, shoulder: 0.172, head: 0.295,
  /** Shoulder joint from the middle; upper arm; forearm with half the hand. */
  across: 0.2, upperArm: 0.28, foreArm: 0.29,
  /** Hip joint from the middle. */
  hip: 0.09,
  /** × the head as modelled: about an eighth of his height. */
  headSize: 0.96,
} as const;
/** Hip height of a 1.8 m player standing straight. */
export const STANDING_HIP = 0.98;
/** Each thigh is turned out this much at rest (rad): feet about a shoe-width further apart. */
export const STANCE_SPREAD = 0.045;

export const zeroPose = (): Pose => ({
  lean: 0, roll: 0, hipPitch: 0, yaw: 0, legOut: [0, 0], twist: 0, spread: [0, 0], toe: [0, 0], lift: 0, height: STANDING_HIP, heightWeight: 0,
  thigh: [0, 0], knee: [0, 0], ankle: [0, 0], swing: [0, 0], raise: [0, 0], reach: [0, 0], elbow: [0, 0], head: 0, look: 0,
});

const SINGLE = ['lean', 'roll', 'hipPitch', 'yaw', 'twist', 'lift', 'height', 'heightWeight', 'head', 'look'] as const;
const PAIRED = ['legOut', 'spread', 'toe', 'thigh', 'knee', 'ankle', 'swing', 'raise', 'reach', 'elbow'] as const;

/** Pose channels, in a fixed order, for inertialization. */
export const CHANNELS = SINGLE.length + 2 * PAIRED.length;

/** Which channels belong to this leg. */
export const legChannels = (leg: 0 | 1): readonly number[] =>
  PAIRED.flatMap((k, i) => (k === 'legOut' || k === 'spread' || k === 'toe' || k === 'thigh' || k === 'knee' || k === 'ankle' ? [SINGLE.length + 2 * i + leg] : []));

export const packPose = (p: Pose, out: Float64Array): void => {
  let i = 0;
  for (const k of SINGLE) out[i++] = p[k];
  for (const k of PAIRED) {
    out[i++] = p[k][0];
    out[i++] = p[k][1];
  }
};

export const unpackPose = (a: Float64Array, p: Pose): void => {
  let i = 0;
  for (const k of SINGLE) p[k] = a[i++]!;
  for (const k of PAIRED) {
    p[k][0] = a[i++]!;
    p[k][1] = a[i++]!;
  }
};

export const resetPose = (p: Pose): void => {
  for (const k of SINGLE) p[k] = 0;
  p.height = STANDING_HIP;
  for (const k of PAIRED) p[k][0] = p[k][1] = 0;
};

/**
 * What a clip can move. K is the leg (or arm) on the kicking side, S the standing side; a
 * clip is drawn for the right foot and mirrored for the left.
 */
type Limb = 'legOut' | 'spread' | 'toe' | 'thigh' | 'knee' | 'ankle' | 'swing' | 'raise' | 'reach' | 'elbow';
export type Track = `${Limb}${'K' | 'S'}` | 'lean' | 'roll' | 'yaw' | 'chest' | 'head' | 'lift';

/** Key frames for some of the body; whatever a clip does not name goes on as it was. */
export type ClipKeys = { readonly [T in Track]?: readonly Key[] };

/** Tracks that point to a side: mirrored for the left foot. */
const SIDED: ReadonlySet<string> = new Set(['roll', 'yaw', 'chest', 'legOutK', 'legOutS']);

export class Clip {
  private readonly curves: ReadonlyArray<readonly [Track, Curve]>;

  constructor(keys: ClipKeys) {
    this.curves = (Object.entries(keys) as Array<[Track, readonly Key[]]>).map(([track, k]) => [track, new Curve(k)]);
  }

  /** Lays the clip at `time` over a pose, `weight` of the way. */
  over(p: Pose, time: number, leg: 0 | 1, weight: number): void {
    if (weight <= 0) return;
    const right = leg === 1 ? 1 : -1;
    let chest: number | null = null;
    for (const [track, curve] of this.curves) {
      const v = curve.at(time) * (SIDED.has(track) ? right : 1);
      if (track === 'chest') chest = v;
      else if (track === 'lean' || track === 'roll' || track === 'yaw' || track === 'head' || track === 'lift') p[track] = lerp(p[track], v, weight);
      else {
        const pair = p[track.slice(0, -1) as Limb];
        const side = track.endsWith('K') ? leg : ((1 - leg) as 0 | 1);
        pair[side] = lerp(pair[side], v, weight);
      }
    }
    // The chest is drawn as it faces, whatever the hips under it do.
    if (chest !== null) p.twist = lerp(p.twist, chest - p.yaw, weight);
  }
}
