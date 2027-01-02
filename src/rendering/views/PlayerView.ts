import { GameplayConfig } from '../../config/GameplayConfig';
import { approachAngle, clamp, lerp, wrapAngle } from '../../domain/math/Vec';
import { PLAIN, type Manner } from '../../domain/models/Manner';
import type { MatchSnapshot, PlayerSnapshot } from '../../domain/models/MatchSnapshot';
import { usesWeakFoot } from '../../domain/rules/Footedness';
import { STANDING_HIP } from '../motion/Pose';
import { PlayerAnimation, type AnimationInput } from './PlayerAnimation';
import { PlayerRig, type RigLook, type RigMaterialCache } from './PlayerRig';

/** Interpolated ground state of a player for the current rendered frame. */
export interface RenderedPlayer {
  x: number;
  z: number;
  facing: number;
}

/**
 * Visual representation of one player. Reads two consecutive simulation snapshots and
 * interpolates between them; it is never the source of truth for gameplay state.
 */
export class PlayerView {
  readonly rig: PlayerRig;
  readonly rendered: RenderedPlayer = { x: 0, z: 0, facing: 0 };
  private readonly animation: PlayerAnimation;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private readonly input: {
    -readonly [K in keyof AnimationInput]: AnimationInput[K];
  } = {
    speed: 0,
    sprinting: false,
    action: 'none',
    phase: 'windup',
    progress: 0,
    kickKind: null,
    kickTurn: 0,
    kickPower: 1,
    diveHeight: 0,
    actionSide: 1,
    hasBall: false,
    holdingBall: false,
    isGoalkeeper: false,
    x: 0,
    z: 0,
    facing: 0,
    ahead: 0,
    aside: 0,
    distance: 0,
    teleported: false,
    touchIn: 99,
    sinceTouch: 99,
    ballForward: 9,
    ballSide: 0,
    ballHeight: 0,
    ballDistance: 9,
    turnRate: 0,
    accel: 0,
    skillMove: null,
    celebrationStyle: null,
  };
  private lastAction = 'none';
  private lastFacing = Number.NaN;
  /** How fast (rad/s) he is turning to a kick and back from it, 0 = not at all; and which way the last kick went. */
  private turning = 0;
  private kickHeading = 0;
  /** The ball of this kick has left his foot. */
  private struck = false;
  /** The way he faced when he began to kick. */
  private before = 0;
  private lastSpeed = 0;

  constructor(
    readonly playerId: number,
    look: RigLook,
    materials: RigMaterialCache,
    private readonly strongLeg: 0 | 1,
    manner: Manner = PLAIN,
  ) {
    const kickingLeg = strongLeg;
    this.rig = new PlayerRig(look, materials);
    this.animation = new PlayerAnimation(this.rig, kickingLeg, (playerId * 0.37) % 1, manner);
  }

  /** The leg the current or last kick used (1 = right). */
  get kickLeg(): 0 | 1 {
    return this.animation.kickLeg;
  }

  /** The foot that came down in the frame just drawn (0 left, 1 right). */
  get landed(): 0 | 1 | null {
    return this.animation.landed;
  }

  get animationState(): string {
    return this.animation.state;
  }

  /** Height of the top of the head above the ground (for name tags). */
  get headHeight(): number {
    return this.rig.dims.hipHeight + (1.83 - STANDING_HIP) * (this.rig.dims.hipHeight / STANDING_HIP);
  }

  update(prev: MatchSnapshot, curr: MatchSnapshot, alpha: number, dt: number, ball?: { x: number; y: number; z: number }): void {
    const a = prev.players[this.playerId];
    const b = curr.players[this.playerId];
    if (!a || !b) return;
    // Teleports (kick-off setup) must not be smeared across the interpolation.
    const jump = Math.hypot(b.x - a.x, b.z - a.z) > 2;
    const t = jump ? 1 : alpha;
    const r = this.rendered;
    r.x = lerp(a.x, b.x, t);
    r.z = lerp(a.z, b.z, t);
    const facing = a.facing + wrapAngle(b.facing - a.facing) * t;

    // Put somewhere else between two frames (a restart, a replay beginning or ending): no run took him there.
    const covered = Number.isNaN(this.lastX) ? 0 : Math.hypot(r.x - this.lastX, r.z - this.lastZ);
    const moved = jump || covered > 1.2;
    const distance = moved ? 0 : covered;
    this.lastX = r.x;
    this.lastZ = r.z;

    // The game turns him to a kick in a few hundredths of a second. A body takes its time, and comes back as calmly.
    const striking = b.action === 'kick' && b.kickKind !== null && b.kickKind in TURN;
    if (striking) {
      if (this.lastAction !== 'kick') this.before = Number.isNaN(this.lastFacing) ? facing : this.lastFacing;
      this.turning = TURN[b.kickKind as keyof typeof TURN];
    }
    if (b.action === 'kick') this.kickHeading = Math.atan2(b.actionDirZ, b.actionDirX);
    if (this.turning > 0 && !moved && !Number.isNaN(this.lastFacing)) {
      const pace = striking || b.action === 'none' ? this.turning : TURN.other;
      r.facing = approachAngle(this.lastFacing, facing, pace * dt);
      if (!striking && Math.abs(wrapAngle(facing - r.facing)) < 0.02) this.turning = 0;
    } else {
      r.facing = facing;
      this.turning = 0;
    }

    const sameAction = a.action === b.action && a.actionPhase === b.actionPhase;
    const i = this.input;
    i.speed = lerp(a.speed, b.speed, t);
    i.sprinting = b.sprinting;
    i.action = b.action;
    i.phase = b.actionPhase;
    i.progress = sameAction ? lerp(a.actionProgress, b.actionProgress, t) : b.actionProgress;
    i.kickKind = b.kickKind;
    i.kickTurn = wrapAngle(this.kickHeading - r.facing);
    // How hard he hit it is seen on the ball, the moment it has left his foot.
    const struck = b.action === 'kick' && b.actionPhase !== 'windup';
    if (struck && !this.struck) {
      const { speedMin, speedMax } = GameplayConfig.shooting;
      i.kickPower = clamp((Math.hypot(curr.ball.vx, curr.ball.vz) - speedMin) / (speedMax - speedMin), 0, 1);
    }
    this.struck = struck;
    i.diveHeight = b.diveHeight;
    i.actionSide = sideOf(b);
    // Over a dead ball he stands as he would without it: no sole on it, no touches.
    const restart = curr.phase !== 'inPlay' && curr.phase !== 'penalty' && curr.restart.takerId === b.id;
    i.hasBall = b.hasBall && !restart;
    i.holdingBall = b.hasBall && b.isGoalkeeper && curr.possession.state === 'gkHeld';
    i.isGoalkeeper = b.isGoalkeeper;
    i.distance = distance;
    i.teleported = moved;
    i.x = r.x;
    i.z = r.z;
    i.facing = r.facing;
    // Which way he goes, as he sees it: running, backpedalling and shuffling sideways are different steps.
    const vx = lerp(a.vx, b.vx, t);
    const vz = lerp(a.vz, b.vz, t);
    i.ahead = vx * Math.cos(r.facing) + vz * Math.sin(r.facing);
    i.aside = vz * Math.cos(r.facing) - vx * Math.sin(r.facing);
    // Touch timing advances with the frame's interpolation point.
    const late = (1 - t) * (curr.time - prev.time);
    i.touchIn = b.touchIn + late;
    i.sinceTouch = b.sinceTouch - late;
    // Turning rate and acceleration (smoothed), so the body leans into turns.
    const speed = i.speed;
    if (dt > 0 && !Number.isNaN(this.lastFacing) && !moved) {
      const turn = wrapAngle(r.facing - this.lastFacing) / dt;
      const accel = (speed - this.lastSpeed) / dt;
      const k = Math.min(1, dt * 10);
      i.turnRate += (turn - i.turnRate) * k;
      i.accel += (accel - i.accel) * k;
    }
    this.lastFacing = r.facing;
    this.lastSpeed = speed;
    i.catchIn = this.stretchFor(curr, b, r.facing);
    i.skillMove = b.skillMove;
    i.celebrationStyle = b.celebrationStyle;
    if (ball) {
      // The rendered ball in this player's frame, so the feet can be placed on it.
      const dx = ball.x - r.x;
      const dz = ball.z - r.z;
      const cos = Math.cos(r.facing);
      const sin = Math.sin(r.facing);
      i.ballForward = dx * cos + dz * sin;
      i.ballSide = dz * cos - dx * sin;
      i.ballHeight = ball.y;
      i.ballDistance = Math.hypot(dx, dz);
    } else {
      i.ballDistance = 9;
      i.ballForward = 9;
      i.ballSide = 0;
    }
    // The kick's leg is chosen as it starts, from where the ball is going: a strike sharply
    // to the strong-foot side is made with the weak foot, as the shot and pass accuracy assume.
    if (b.action === 'kick' && this.lastAction !== 'kick') {
      const lofted = b.kickKind === 'pass' || b.kickKind === 'lofted';
      // On the run he has no time to get round it: he takes the foot that can play it there.
      const open = lofted && b.speed > 2.4 ? 0.65 : ((lofted ? GameplayConfig.passing.weakFootAngleDeg : GameplayConfig.shooting.weakFootAngleDeg) * Math.PI) / 180;
      const preferred = this.strongLeg === 0 ? 'left' : 'right';
      const aerial = b.kickKind === 'header' || b.kickKind === 'overhead' || b.kickKind === 'throw';
      // Seen from before he turned: to his side he plays it across his body, off the inside of the foot.
      const weak = !aerial && b.skillMove !== 'rabona' && usesWeakFoot(this.before, b.actionDirX, b.actionDirZ, preferred, open);
      // A ball in the air is struck with the foot on its side, seen the way the kick goes: there is no time to get round it.
      const soon = 0.1;
      const across = (curr.ball.z + (curr.ball.vz - b.vz) * soon - b.z) * b.actionDirX - (curr.ball.x + (curr.ball.vx - b.vx) * soon - b.x) * b.actionDirZ;
      const flying = aerial || curr.ball.y < GameplayConfig.aerial.minHeight || Math.abs(across) < 0.1 ? 0 : across;
      // A side volley is struck with the far leg, his shoulder to the goal.
      if (b.kickKind === 'sideVolley') this.animation.setKickingLeg(i.actionSide > 0 ? 0 : 1);
      else if (flying !== 0) this.animation.setKickingLeg(flying > 0 ? 1 : 0);
      else this.animation.setKickingLeg(weak ? ((1 - this.strongLeg) as 0 | 1) : this.strongLeg);
    }
    this.lastAction = b.action;
    this.animation.update(i, dt);

    this.rig.root.position.set(r.x, 0, r.z);
    this.rig.root.rotation.y = -r.facing;
  }

  /** Where the ball of a pass to him will be nearest, if that is at the end of his leg and nearly now. */
  private stretchFor(s: MatchSnapshot, me: PlayerSnapshot, facing: number): AnimationInput['catchIn'] {
    const { ball, possession } = s;
    if (possession.state !== 'pass' || possession.intendedReceiverId !== me.id || ball.y > 0.45 || me.action !== 'none') return undefined;
    const vx = ball.vx - me.vx;
    const vz = ball.vz - me.vz;
    const pace2 = vx * vx + vz * vz;
    if (pace2 < 4) return undefined;
    const time = -((ball.x - me.x) * vx + (ball.z - me.z) * vz) / pace2;
    if (time < 0 || time > STRETCH.notice) return undefined;
    const x = ball.x - me.x + vx * time;
    const z = ball.z - me.z + vz * time;
    const off = Math.hypot(x, z);
    if (off < STRETCH.from || off > STRETCH.to) return undefined;
    return { f: x * Math.cos(facing) + z * Math.sin(facing), s: z * Math.cos(facing) - x * Math.sin(facing), time };
  }
}

/** A pass to him that will run by between here and there (m from his middle) is caught with a leg out. */
const STRETCH = { from: 0.55, to: 1, notice: 0.22 } as const;

/** How fast a body opens to a kick (rad/s): a pass goes off the foot, a long ball needs the hips round. */
const TURN = { pass: 7.5, chip: 9, lofted: 11, shot: 12, header: 8, other: 22 } as const;

/** +1 if the action direction points to the player's right (local +Z), else -1. */
const sideOf = (p: PlayerSnapshot): number => {
  const lateral = -p.actionDirX * Math.sin(p.facing) + p.actionDirZ * Math.cos(p.facing);
  return lateral >= 0 ? 1 : -1;
};
