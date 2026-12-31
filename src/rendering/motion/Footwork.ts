import { runStride } from '../../domain/models/Gait';
import { clamp, lerp, smoothstep, wrapAngle } from '../../domain/math/Vec';
import { Curve } from './Curve';
import { footOf, HEEL, INSTEP, LEG_REACH, legSpan, placeFoot, type FootPlace, type LegDimensions } from './LegIK';
import { STANDING_HIP, type Pose } from './Pose';

/** What the feet need to know about the body this frame. */
export interface FootworkInput {
  /** Where he is on the pitch and which way he faces. */
  readonly x: number;
  readonly z: number;
  readonly facing: number;
  /** Velocity in his own frame (m/s): ahead, and to the right. */
  readonly ahead: number;
  readonly aside: number;
  /** Metres moved this frame. */
  readonly distance: number;
  readonly hasBall: boolean;
  /** 0 = upright, 1 = down in a ready stance with the feet apart. */
  readonly low: number;
}

interface Foot extends FootPlace {
  /** Standing on the turf, at this point of the pitch. */
  planted: boolean;
  x: number;
  z: number;
  /** Where the step began (body frame), when in the leg's cycle, and how far through it is. */
  readonly from: FootPlace;
  start: number;
  through: number;
  /** The leg's place in its cycle last frame. */
  cycle: number;
  /** Where this step should land, if not simply under the run (body frame). */
  aim: { readonly f: number; readonly s: number } | null;
}

const newFoot = (): Foot => ({ planted: false, x: 0, z: 0, f: 0, s: 0, h: 0, heel: 0, from: { f: 0, s: 0, h: 0, heel: 0 }, start: 0, through: 1, cycle: 0, aim: null });

/** In a leg's cycle the foot comes down here, walking and running (the left foot's cycle is the gait itself, the right one's half a turn on). */
const DOWN = { walk: 0.28, run: 0.37 } as const;
/** Slower than this he stands, and only steps to stay under his body. */
export const STANDS_BELOW = 0.35;

/** Share of the cycle a foot is on the ground: more than half is walking, less is running (both feet off in between). */
const ON_GROUND = new Curve([[0.3, 0.64], [1.3, 0.6], [2.2, 0.48], [3.2, 0.38], [4.5, 0.35], [6, 0.33], [7.5, 0.31]]);
/** How high the ball of the foot comes in the middle of a step to the side or backwards (m). */
const CLEARANCE = new Curve([[0.3, 0.05], [1.3, 0.08], [2.4, 0.16], [3.6, 0.27], [5, 0.36], [7.2, 0.45]]);

/** One step from push-off (0) to landing (1): height as a share of the clearance, heel up (rad). */
const RUN_LIFT = new Curve([[0, 0], [0.2, 0.42], [0.42, 1], [0.66, 0.72], [0.86, 0.24], [1, 0]]);
const RUN_HEEL = new Curve([[0, 0.8], [0.28, 1.3], [0.56, 0.75], [0.84, 0.05], [1, -0.08]]);
const WALK_LIFT = new Curve([[0, 0], [0.3, 1], [0.6, 0.55], [0.85, 0.5], [1, 0]]);
const WALK_HEEL = new Curve([[0, 0.62], [0.25, 0.66], [0.6, 0.05], [0.85, -0.22], [1, -0.2]]);
/** A foot on the ground from landing (0) to push-off (1): flat, then up on the toes. */
const RUN_ROLL = new Curve([[0, -0.08], [0.18, 0], [0.5, 0.04], [0.8, 0.42], [1, 0.8]]);
const WALK_ROLL = new Curve([[0, -0.2], [0.16, 0], [0.6, 0.02], [0.85, 0.32], [1, 0.62]]);

/** Side of the body's middle a foot belongs on (1.8 m player): standing, down in a ready stance, at a sprint. */
const WIDTH = { stand: 0.125, low: 0.2, sprint: 0.09 } as const;

/** How far a runner's thighs swing out either way (rad), by the length of his stride (m). */
const OPEN = new Curve([[1.6, 0.42], [2, 0.58], [2.7, 0.8]]);
/** How far his knee folds behind him (rad), by the same. */
const FOLD = new Curve([[1.6, 0.85], [2, 1.1], [2.7, 1.5]]);

/**
 * The leg of a man running forward, over its cycle (0.25 = furthest forward). It opens like a pair of
 * scissors: straight out in front, straight all the way back under him, and only then folded, behind
 * him, on its way forward again. Never knees up to the chest: that is marching.
 */
const LEG = {
  /** The knee is folded most here. */
  foldAt: { walk: 0.95, run: 0.9 },
  /** A walker folds it this much; it is never quite straight (rad). */
  fold: 0.8, straight: 0.1,
} as const;

const side = (i: number): -1 | 1 => (i === 0 ? -1 : 1);
const hermite = (a: number, b: number, ma: number, mb: number, u: number): number => {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * b + (u3 - u2) * mb;
};

/**
 * Where the feet are. A foot on the ground stays on its spot of the pitch while the body
 * travels over it; when its time comes it leaves the ground, swings through on a drawn arc and
 * lands where the body will need it. The legs, the hips' height, their turn toward the run and
 * the rise and fall of the body all follow from the feet.
 *
 * He can move any way while he faces another: the hips turn toward the run (or away from it,
 * going backwards) and the chest stays where he looks.
 */
export class Footwork {
  readonly feet: readonly [Foot, Foot] = [newFoot(), newFoot()];
  /** The gait cycle, 0–1. The left leg swings furthest forward at 0.25, the right one at 0.75. */
  gait = 0;
  private yaw = 0;
  private backwards = false;
  private settled = false;
  private hips = 0;
  /** This frame: the share of the cycle on the ground, 0 (walk) to 1 (run), and the way he goes (body frame). */
  private ground = 0.6;
  private running = 0;
  /** Where in a leg's cycle its foot comes down, and how much this is plain running ahead (1) and not sideways or back. */
  private down: number = DOWN.walk;
  private onward = 1;
  private readonly drawn: FootPlace = { f: 0, s: 0, h: 0, heel: 0 };
  private readonly drawnFrom: FootPlace = { f: 0, s: 0, h: 0, heel: 0 };
  private way = { f: 1, s: 0 };
  private reach = 0;
  private stands = true;
  private stood = true;

  constructor(private readonly dims: LegDimensions) {}

  private get scale(): number {
    return this.dims.hipHeight / STANDING_HIP;
  }

  /** The way he goes, in his own frame. */
  get heading(): { readonly f: number; readonly s: number } {
    return this.way;
  }

  /** 0 at a stand or a walk, 1 in a full run. */
  get pace(): number {
    return this.running;
  }

  /** The hips' turn toward the run, without the swing of the stride. */
  get turned(): number {
    return this.yaw;
  }

  get standing(): boolean {
    return this.stands;
  }

  /** Forget where the feet were: the next frame stands them under the body. */
  forget(): void {
    this.settled = false;
  }

  /** Takes over from a pose the feet did not make (a slide, a dive): each foot goes on from where it is. */
  adopt(p: Pose, height: number, at: FootworkInput): void {
    const place: FootPlace = { f: 0, s: 0, h: 0, heel: 0 };
    for (const i of [0, 1] as const) {
      footOf(p, i, height, this.dims, place);
      const foot = this.feet[i];
      foot.f = place.f;
      foot.s = place.s;
      foot.h = Math.max(0, place.h);
      foot.heel = place.heel;
      foot.aim = null;
      if (place.h < 0.05 * this.scale) this.plant(foot, at);
      else this.leave(foot, 0);
    }
    // A foot in the air is in the middle of a step, whatever the cycle says.
    const up = this.feet[0].planted === this.feet[1].planted ? -1 : this.feet[0].planted ? 1 : 0;
    if (up >= 0) this.gait = (this.down + 0.72 + (up === 0 ? 0 : 0.5)) % 1;
    this.feet.forEach((foot, i) => {
      foot.cycle = this.cycleOf(i);
      if (!foot.planted) foot.start = Math.min(foot.cycle, 0.85);
    });
    this.stood = false;
    this.hips = height;
    this.settled = true;
  }

  /** Moves the feet for this frame. */
  update(at: FootworkInput, dt: number): void {
    if (!this.settled) {
      this.standUp(at);
      this.settled = true;
    }
    const speed = Math.hypot(at.ahead, at.aside);
    this.stands = speed < STANDS_BELOW;
    this.steer(at, speed, dt);
    // The spots on the pitch, seen from the body as it is now.
    for (const foot of this.feet) if (foot.planted) this.fromPitch(foot, at);
    if (this.stands) this.stand(at, dt);
    else this.stride(at, speed);
  }

  /** Bends a step toward a point (the ball), `weight` of the way: the foot is off to it and goes on from there. */
  bend(i: 0 | 1, f: number, s: number, h: number, heel: number, weight: number): void {
    const foot = this.feet[i];
    if (weight <= 0) return;
    foot.f = lerp(foot.f, f, weight);
    foot.s = lerp(foot.s, s, weight);
    foot.h = lerp(foot.h, h, weight);
    foot.heel = lerp(foot.heel, heel, weight);
    if (weight > 0.5) foot.planted = false;
  }

  /** The hips' turn and tilt over the stride. */
  carry(p: Pose): void {
    const moving = this.stands ? 0 : 1;
    p.yaw = this.yaw + moving * this.swingOfHips;
    // The hip of the swinging leg drops a little.
    p.roll += moving * 0.025 * Math.cos((this.gait - this.down - this.ground / 2) * 2 * Math.PI);
  }

  /** How far the stride alone turns the hips now (+ = to the right: the left leg is forward). */
  get swingOfHips(): number {
    return lerp(0.06, 0.09, this.running) * Math.sin(this.gait * 2 * Math.PI);
  }

  /**
   * The height of the hips and both legs of a pose, from where the feet are. `drop`: how far he is
   * down on his knees (m, for a 1.8 m player). `free`: a leg that is busy with the ball and carries nothing.
   */
  legs(p: Pose, drop: number, free: 0 | 1 | null, dt: number): void {
    const k = this.scale;
    // Tall over his standing leg, and down a little as the legs open.
    const beat = this.stands ? 1 : 0.5 + 0.5 * Math.cos((this.gait - this.down - this.ground / 2) * 4 * Math.PI);
    let height = this.dims.hipHeight - ((this.stands ? Math.min(0.012, 0.004 + 0.2 * drop) : 0.012) + drop + lerp(0.022, 0.066, this.running) * (1 - beat)) * k;
    // Never higher than the legs on the ground can reach, up on the toes if it takes that.
    const longest = (this.dims.thigh + this.dims.shin) * LEG_REACH;
    for (const i of [0, 1] as const) {
      const foot = this.feet[i];
      if (!foot.planted || i === free) continue;
      // Behind him he goes up on the toes for it; a foot in front stays flat and the hips come down to it.
      const behind = foot.f * this.way.f + foot.s * this.way.s < 0 ? 1 : 0.1;
      for (let n = 0; n < 16 && foot.heel < behind && legSpan(p, i, foot, height, this.dims) > longest; n++) foot.heel += 0.07;
      for (let n = 0; n < 14 && legSpan(p, i, foot, height, this.dims) > longest; n++) height -= 0.012 * k;
    }
    this.hips = this.hips > 0 ? lerp(this.hips, height, 1 - Math.exp(-dt * 38)) : height;
    p.heightWeight = 1;
    p.height = this.hips / k;
    for (const i of [0, 1] as const) placeFoot(p, i, this.feet[i], this.hips, this.dims);
  }

  /** Height of the hips above the turf (m). */
  get hipsUp(): number {
    return this.hips;
  }

  /** Nudges the cycle, for a foot that has to be somewhere at a certain moment. */
  hurry(by: number): void {
    this.gait = (this.gait + by + 1) % 1;
  }

  /** Metres he covers in one full cycle at this pace. */
  get strideNow(): number {
    return this.reach;
  }

  /**
   * The standing foot of a kick: it has to be down beside the ball by the time the ball is struck,
   * `left` seconds from now. A foot already down stays down; one in the air is put down in time.
   */
  brace(i: 0 | 1, left: number, speed: number, beside: { readonly f: number; readonly s: number } | null, dt: number): void {
    if (this.stands || this.reach <= 0) return;
    const foot = this.feet[i];
    const drift = (speed * left) / this.reach;
    const share = Math.min(1, dt / Math.max(left, dt));
    // Where a foot that is down now would be by then: too far behind him, and he takes another step for it.
    if (foot.planted && foot.f * this.way.f + foot.s * this.way.s - speed * left < -0.42 * this.scale) this.leave(foot, this.cycleOf(i));
    const u = this.cycleOf(i);
    if (foot.planted) {
      const over = u + drift - this.ground * 0.85;
      if (over > 0) this.gait = (this.gait - Math.min(over * share, (speed * dt) / this.reach) + 1) % 1;
      // Not back past its own landing.
      foot.cycle = Math.min(foot.cycle, this.cycleOf(i));
    } else {
      // Down a moment before the strike, so that he strikes off a firm foot.
      this.gait = (this.gait + Math.max(0, 1 + 0.32 * this.ground - u - drift) * share) % 1;
      if (beside) foot.aim = beside;
    }
  }

  // ---------------------------------------------------------------------------

  /** Which way the legs run, and how far the hips turn to let them. */
  private steer(at: FootworkInput, speed: number, dt: number): void {
    if (speed > 0.05) this.way = { f: at.ahead / speed, s: at.aside / speed };
    const off = Math.atan2(at.aside, at.ahead);
    // He starts to backpedal past 110°, and goes back to running below 95°.
    if (Math.abs(off) > 1.92) this.backwards = true;
    else if (Math.abs(off) < 1.66) this.backwards = false;
    const along = this.backwards ? wrapAngle(off + Math.PI) : off;
    const want = clamp(along * 0.78, -0.9, 0.9) * smoothstep(0.5, 1.6, speed);
    this.yaw += (want - this.yaw) * (1 - Math.exp(-dt * 11));

    const across = this.backwards ? 1 : smoothstep(0.5, 1.3, Math.abs(off));
    this.running = smoothstep(1.7, 3.4, speed) * (1 - 0.45 * across);
    this.onward = this.backwards ? 0 : 1 - smoothstep(0.35, 0.9, Math.abs(off - this.yaw));
    this.down = lerp(DOWN.walk, DOWN.run, this.running);
    this.ground = Math.min(0.64, ON_GROUND.at(speed) + 0.1 * across);
    this.reach = runStride(speed, at.hasBall) * (1 - 0.25 * across) * this.scale;
  }

  private stride(at: FootworkInput, speed: number): void {
    if (this.stood) {
      // Off from a stand: the foot that is behind goes first.
      const along = (foot: Foot): number => foot.f * this.way.f + foot.s * this.way.s;
      const first = along(this.feet[0]) < along(this.feet[1]) ? 0 : 0.5;
      this.gait = (this.down + this.ground - 0.02 + first) % 1;
      this.feet.forEach((foot, i) => (foot.cycle = this.cycleOf(i)));
      this.stood = false;
    }
    this.gait = (this.gait + at.distance / this.reach) % 1;
    const { ground, running, way } = this;
    const travel = ground * this.reach;
    const clearance = CLEARANCE.at(speed) * (this.backwards ? 0.45 : 1) * this.scale;
    // The swing leg goes on back after push-off, and is already coming back as it lands.
    const follow = (1 - ground) * this.reach * lerp(0.12, 0.24, running);
    for (const i of [0, 1] as const) {
      const foot = this.feet[i];
      const u = this.cycleOf(i);
      const round = u < foot.cycle - 0.3;
      foot.cycle = u;
      const base = this.base(i, at);
      const ahead = travel * lerp(0.47, 0.45, running);
      const end = foot.aim ?? { f: base.f + way.f * ahead, s: base.s + way.s * ahead };
      if (!foot.planted && round) {
        foot.f = end.f;
        foot.s = end.s;
        foot.aim = null;
        this.plant(foot, at);
      }
      if (foot.planted) {
        const t = u / ground;
        // Its time is up, or he has turned away from it.
        if (t < 1 && Math.hypot(foot.f - base.f, foot.s - base.s) < 0.7 * this.scale) {
          foot.h = 0;
          foot.heel = lerp(WALK_ROLL.at(t), RUN_ROLL.at(t), running);
          continue;
        }
        this.leave(foot, u);
      }
      const t = clamp((u - foot.start) / Math.max(0.05, 1 - foot.start), 0, 1);
      foot.through = t;
      let f = hermite(foot.from.f, end.f, -way.f * follow, -way.f * follow, t);
      let s = hermite(foot.from.s, end.s, -way.s * follow, -way.s * follow, t);
      let h = Math.max(foot.from.h * (1 - smoothstep(0, 0.5, t)), clearance * lerp(WALK_LIFT.at(t), RUN_LIFT.at(t), running));
      let heel = lerp(foot.from.heel, lerp(WALK_HEEL.at(t), RUN_HEEL.at(t), running) * (this.backwards ? 0.5 : 1), smoothstep(0, 0.2, t));
      if (this.onward > 0) {
        // The drawn leg, from wherever the foot left the ground to wherever it is due.
        const now = this.swing(u, ahead, base, this.drawn);
        const was = this.swing(foot.start, ahead, base, this.drawnFrom);
        const left = 1 - smoothstep(0, 0.27, t);
        const due = smoothstep(foot.aim ? 0.35 : 0.78, 1, t);
        const w = this.onward;
        f = lerp(f, lerp(now.f + (foot.from.f - was.f) * left, end.f, due), w);
        s = lerp(s, lerp(now.s + (foot.from.s - was.s) * left, end.s, due), w);
        h = lerp(h, Math.max(0, now.h + (foot.from.h - was.h) * left) * (1 - smoothstep(0.8, 1, t)), w);
        heel = lerp(heel, lerp(now.heel + (foot.from.heel - was.heel) * left, lerp(-0.2, -0.06, running), smoothstep(0.8, 1, t)), w);
      }
      foot.f = f;
      foot.s = s;
      foot.h = h;
      foot.heel = heel;
    }
  }

  /** Where the drawn leg has its foot at `u` of its cycle, if it is to land `ahead` of the hip. */
  private swing(u: number, ahead: number, base: { readonly f: number; readonly s: number }, out: FootPlace): FootPlace {
    const { thigh, shin } = this.dims;
    const turn = (u + this.down) * 2 * Math.PI;
    const whole = thigh + shin;
    // Far enough to pass its landing on the way back from its furthest point, and a runner opens up more than that.
    const landing = Math.asin(clamp((ahead - 0.06 * this.scale) / whole, 0, 0.6)) / Math.max(0.5, Math.sin(this.down * 2 * Math.PI));
    const reach = lerp(landing, Math.max(landing, OPEN.at(this.reach / this.scale)), this.running);
    const a = reach * Math.sin(turn);
    const fold = lerp(LEG.fold, FOLD.at(this.reach / this.scale), this.running) * Math.max(0, Math.cos(turn - lerp(LEG.foldAt.walk, LEG.foldAt.run, this.running) * 2 * Math.PI));
    const b = a - LEG.straight - fold;
    const d = thigh * Math.sin(a) + shin * Math.sin(b);
    const hips = this.hips > 0 ? this.hips : this.dims.hipHeight;
    // The foot goes with the shin; its ball is ahead of the ankle and below it.
    const heel = clamp(-b, -0.35, 1.9);
    const k = this.scale;
    const along = d + (INSTEP * Math.cos(heel) - 0.07 * Math.sin(heel)) * k;
    out.f = base.f + this.way.f * along;
    out.s = base.s + this.way.s * along;
    out.h = hips - thigh * Math.cos(a) - shin * Math.cos(b) - (0.07 * Math.cos(heel) + INSTEP * Math.sin(heel) + (heel < 0 ? -HEEL * Math.sin(heel) : 0)) * k;
    out.heel = heel;
    return out;
  }

  private cycleOf(i: number): number {
    return (this.gait + (i === 0 ? 0 : 0.5) + 1 - this.down) % 1;
  }

  /** Standing: the feet stay put until the body has moved or turned off them, then one at a time steps back under it. */
  private stand(at: FootworkInput, dt: number): void {
    this.stood = true;
    for (const i of [0, 1] as const) {
      const foot = this.feet[i];
      const base = this.base(i, at);
      if (foot.planted) {
        foot.h = 0;
        foot.heel *= Math.exp(-dt * 12);
        const off = Math.hypot(foot.f - base.f, foot.s - base.s);
        if (off > 0.1 * this.scale && this.feet[1 - i]!.planted) {
          this.leave(foot);
          foot.through = 0;
        }
        continue;
      }
      foot.through = Math.min(1, foot.through + dt / 0.2);
      const t = smoothstep(0, 1, foot.through);
      foot.f = lerp(foot.from.f, base.f, t);
      foot.s = lerp(foot.from.s, base.s, t);
      foot.h = Math.max(foot.from.h * (1 - t), 0.055 * this.scale * Math.sin(Math.PI * foot.through));
      foot.heel = foot.from.heel * (1 - t) + 0.3 * Math.sin(Math.PI * foot.through);
      if (foot.through >= 1) this.plant(foot, at);
    }
  }

  /** The point under the body a foot belongs to. */
  private base(i: 0 | 1, at: FootworkInput): { f: number; s: number } {
    const width = (this.stands ? lerp(WIDTH.stand, WIDTH.low, at.low) : lerp(lerp(WIDTH.stand, WIDTH.low, at.low), WIDTH.sprint, this.running * (1 - Math.abs(this.way.s)))) * this.scale * side(i);
    // Standing he has his ankles under him, and one foot a little in front.
    const stagger = this.stands ? (0.065 + 0.045 * -side(i)) * this.scale : 0;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return { f: stagger * c - width * s, s: stagger * s + width * c };
  }

  private plant(foot: Foot, at: FootworkInput): void {
    const c = Math.cos(at.facing);
    const s = Math.sin(at.facing);
    foot.planted = true;
    foot.h = 0;
    foot.x = at.x + foot.f * c - foot.s * s;
    foot.z = at.z + foot.f * s + foot.s * c;
  }

  private fromPitch(foot: Foot, at: FootworkInput): void {
    const dx = foot.x - at.x;
    const dz = foot.z - at.z;
    const c = Math.cos(at.facing);
    const s = Math.sin(at.facing);
    foot.f = dx * c + dz * s;
    foot.s = dz * c - dx * s;
  }

  private leave(foot: Foot, u = 0): void {
    foot.planted = false;
    foot.start = u;
    foot.through = 0;
    foot.from.f = foot.f;
    foot.from.s = foot.s;
    foot.from.h = foot.h;
    foot.from.heel = foot.heel;
  }

  private standUp(at: FootworkInput): void {
    this.stands = true;
    this.hips = 0;
    for (const i of [0, 1] as const) {
      const foot = this.feet[i];
      const base = this.base(i, at);
      foot.f = base.f;
      foot.s = base.s;
      foot.heel = 0;
      this.plant(foot, at);
    }
  }
}
