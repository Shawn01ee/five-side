import { clamp } from '../../domain/math/Vec';
import { BUILD, STANCE_SPREAD, STANDING_HIP, type Pose } from './Pose';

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

export interface LegDimensions {
  readonly thigh: number;
  readonly shin: number;
  readonly foot: number;
  readonly hipHeight: number;
}

/** A foot in the body's own frame: the ball of the foot, metres ahead, to the right and above the turf. */
export interface FootPlace {
  f: number;
  s: number;
  h: number;
  /** Heel raised about the ball of the foot (rad); negative = toes up, on the heel. */
  heel: number;
}

/** Sizes of a 1.8 m player: hip joint from the middle, ankle behind the ball of the foot, heel behind it. */
const HIP = BUILD.hip;
export const INSTEP = 0.075;
export const HEEL = 0.15;

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** Hips to body frame (`back` = the other way round): roll · yaw · pitch, as the rig nests them. */
const turn = (p: Pose, x: number, y: number, z: number, back: boolean, out: [number, number, number]): void => {
  const [cr, sr] = [Math.cos(p.roll), Math.sin(p.roll)];
  const [cy, sy] = [Math.cos(-p.yaw), Math.sin(-p.yaw)];
  const [cp, sp] = [Math.cos(p.hipPitch), Math.sin(p.hipPitch)];
  if (!back) {
    const x1 = x * cp - y * sp;
    const y1 = x * sp + y * cp;
    const x2 = x1 * cy + z * sy;
    const z2 = -x1 * sy + z * cy;
    out[0] = x2;
    out[1] = y1 * cr - z2 * sr;
    out[2] = y1 * sr + z2 * cr;
  } else {
    const y1 = y * cr + z * sr;
    const z1 = -y * sr + z * cr;
    const x2 = x * cy - z1 * sy;
    const z2 = x * sy + z1 * cy;
    out[0] = x2 * cp + y1 * sp;
    out[1] = -x2 * sp + y1 * cp;
    out[2] = z2;
  }
};

const v: [number, number, number] = [0, 0, 0];
const ik: [number, number] = [0, 0];

/** Where the ankle is over a foot placed like that, in the body's frame. */
const ankleOver = (place: FootPlace, yaw: number, k: number, out: [number, number, number]): void => {
  const { heel } = place;
  // Ball of the foot to ankle, tipped forward as the heel comes up.
  const back = (INSTEP * Math.cos(heel) - 0.07 * Math.sin(heel)) * k;
  const up = (0.07 * Math.cos(heel) + INSTEP * Math.sin(heel)) * k;
  // On the heel the ball of the foot hangs above the turf.
  const tip = heel < 0 ? -HEEL * Math.sin(heel) * k : 0;
  out[0] = place.f - back * Math.cos(yaw);
  out[1] = place.h + tip + up;
  out[2] = place.s - back * Math.sin(yaw);
};

/** How far the hip joint is from the ankle of a foot placed there, with the hips `height` metres up. */
export const legSpan = (p: Pose, i: 0 | 1, place: FootPlace, height: number, dims: LegDimensions): number => {
  const k = dims.hipHeight / STANDING_HIP;
  turn(p, 0, 0, (i === 0 ? -HIP : HIP) * k, false, v);
  const [hx, hy, hz] = v;
  ankleOver(place, p.yaw, k, v);
  return Math.hypot(v[0] - hx, v[1] - (hy + height), v[2] - hz);
};

/**
 * Leg IK in three dimensions: turns the hip, the knee and the ankle so that the foot is exactly
 * at `place`, whatever the hips are doing, with the thigh turned out by the pose's `legOut`.
 * `height` is the height of the hips in metres.
 */
export const placeFoot = (p: Pose, i: 0 | 1, place: FootPlace, height: number, dims: LegDimensions): void => {
  const k = dims.hipHeight / STANDING_HIP;
  ankleOver(place, p.yaw, k, v);
  const ax = v[0];
  const ay = v[1] - height;
  const az = v[2];
  turn(p, ax, ay, az, true, v);
  aimLeg(p, i, v[0], v[1], v[2] - (i === 0 ? -HIP : HIP) * k, dims);
  p.ankle[i] = wrap(-place.heel - p.thigh[i] - p.knee[i] - p.hipPitch);
  p.toe[i] = Math.max(0, place.heel);
};

/**
 * A leg never snaps straight: over its last few centimetres it gives less and less. (At full
 * stretch the smallest move of the foot would swing the knee a long way.)
 */
const SOFT = 0.98;
const FULL = 0.997;
const straighten = (length: number, whole: number): number => {
  const from = SOFT * whole;
  const room = (FULL - SOFT) * whole;
  return length <= from ? length : from + room * (1 - Math.exp((from - length) / room));
};

/** The longest a leg on the ground is asked to be, as a share of its bones. */
export const LEG_REACH = 0.975;

/** Points a leg at an ankle position given from its own hip joint, in the hips' frame. */
const aimLeg = (p: Pose, i: 0 | 1, x: number, y: number, z: number, dims: LegDimensions): void => {
  const out = -p.legOut[i];
  const f = x / Math.max(0.25, Math.cos(out));
  const across = f * Math.sin(out);
  const flat = Math.max(1e-4, y * y + z * z - across * across);
  const below = Math.sqrt(flat) * (y > 0 && Math.abs(y) > Math.abs(z) ? -1 : 1);
  const soft = straighten(Math.hypot(f, below), dims.thigh + dims.shin) / Math.max(1e-4, Math.hypot(f, below));
  solveLeg(f * soft, below * soft, dims.thigh, dims.shin, ik);
  p.thigh[i] = ik[0];
  p.knee[i] = ik[1];
  const side = wrap(Math.atan2(z, y) - Math.atan2(-across, -below));
  p.spread[i] = (i === 0 ? 1 : -1) * side - STANCE_SPREAD;
};

/** Leg IK for a foot off the ground: the ankle to a point in the body's frame; the ankle joint is left alone. */
export const reachAnkle = (p: Pose, i: 0 | 1, f: number, up: number, s: number, height: number, dims: LegDimensions): void => {
  const k = dims.hipHeight / STANDING_HIP;
  turn(p, f, up - height, s, true, v);
  aimLeg(p, i, v[0], v[1], v[2] - (i === 0 ? -HIP : HIP) * k, dims);
};

/** Forward kinematics: where a pose puts the foot (the opposite of `placeFoot`). */
export const footOf = (p: Pose, i: 0 | 1, height: number, dims: LegDimensions, out: FootPlace): FootPlace => {
  const k = dims.hipHeight / STANDING_HIP;
  const a = p.thigh[i];
  const b = a + p.knee[i];
  const x = dims.thigh * Math.sin(a) + dims.shin * Math.sin(b);
  const y = -(dims.thigh * Math.cos(a) + dims.shin * Math.cos(b));
  const o = -p.legOut[i];
  const x1 = x * Math.cos(o);
  const z1 = -x * Math.sin(o);
  const r = (i === 0 ? 1 : -1) * (STANCE_SPREAD + p.spread[i]);
  turn(p, x1, y * Math.cos(r) - z1 * Math.sin(r), y * Math.sin(r) + z1 * Math.cos(r) + (i === 0 ? -HIP : HIP) * k, false, v);
  const heel = wrap(-(p.thigh[i] + p.knee[i] + p.ankle[i] + p.hipPitch));
  const back = (INSTEP * Math.cos(heel) - 0.07 * Math.sin(heel)) * k;
  const up = (0.07 * Math.cos(heel) + INSTEP * Math.sin(heel)) * k;
  const tip = heel < 0 ? -HEEL * Math.sin(heel) * k : 0;
  out.f = v[0] + back * Math.cos(p.yaw);
  out.s = v[2] + back * Math.sin(p.yaw);
  out.h = v[1] + height - up - tip;
  out.heel = heel;
  return out;
};
