import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp, lerp } from '../../domain/math/Vec';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';
import { speedProfile } from '../movement/MovementSystem';
import { groundSpeedForTime } from '../physics/TrajectorySolver';
import type { SimulationWorld } from '../SimulationWorld';

type DribbleTuning = typeof GameplayConfig.dribble;
type MovementTuning = typeof GameplayConfig.movement;

/** Where a held ball should sit this step, and how firmly. */
interface CarryTarget {
  dirX: number;
  dirZ: number;
  lead: number;
  grip: number;
}

/** Read-only touch timing, for animation (the foot swings to meet each touch). */
export interface TouchTimeline {
  nextTouchAt(id: PlayerId): number;
  lastTouchAt(id: PlayerId): number;
}

/**
 * Close control by touches (the stride rhythm of real dribbling).
 *
 * The ball is never attached to the player. Each touch kicks it so that, rolling with
 * the normal ball friction, it arrives just in front of where the body will be when the
 * next touch is due: on a jog that is every ~0.4 s, sprinting every ~0.6 s with a longer
 * push. Between touches the ball rolls freely, so a defender who gets a foot to it can
 * take it. Turning re-touches the ball at once whenever it is within reach, so the ball
 * goes where the stick points without being dragged on a string.
 *
 * Standing still, the sole rests on the ball. The C key keeps touches short and, with an
 * opponent close, shields the ball on the far side of the body. A kick's backswing and
 * the skill moves hold the ball at a carry point instead.
 *
 * (Touch planning after the open-source GameplayFootball engine's ball-control vector,
 * reimplemented for this game's physics.)
 */
export class DribblingSystem implements TouchTimeline {
  private readonly nextTouch: Float64Array;
  private readonly lastTouch: Float64Array;
  private readonly lastDirX: Float64Array;
  private readonly lastDirZ: Float64Array;
  private readonly releaseUntil: Float64Array;
  /** 1 while the stick was released and the ball still needs a stopping touch. */
  private readonly stopPending: Uint8Array;
  private readonly velocity = new Vec3();
  private readonly target: CarryTarget = { dirX: 1, dirZ: 0, lead: 0.3, grip: 10 };
  private readonly cutCos: number;

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg: DribbleTuning = GameplayConfig.dribble,
    private readonly movement: MovementTuning = GameplayConfig.movement,
  ) {
    const n = world.players.length;
    this.nextTouch = new Float64Array(n);
    this.lastTouch = new Float64Array(n).fill(-1);
    this.lastDirX = new Float64Array(n).fill(1);
    this.lastDirZ = new Float64Array(n);
    this.releaseUntil = new Float64Array(n);
    this.stopPending = new Uint8Array(n);
    this.cutCos = Math.cos((cfg.cutAngleDeg * Math.PI) / 180);
  }

  nextTouchAt(id: PlayerId): number {
    return this.nextTouch[id] ?? 0;
  }

  lastTouchAt(id: PlayerId): number {
    return this.lastTouch[id] ?? -1;
  }

  /** A player just took control (first touch): the next touch comes quickly. */
  onGainedControl(id: PlayerId, time: number): void {
    const p = this.world.player(id);
    this.releaseUntil[id] = 0;
    this.lastTouch[id] = time;
    this.nextTouch[id] = time + this.cfg.minTouchGap * 1.5;
    this.lastDirX[id] = Math.cos(p.facing);
    this.lastDirZ[id] = Math.sin(p.facing);
  }

  /** Pushes the ball ahead and lets it run free for `release` seconds (burst skill). */
  knockOn(owner: Player, dirX: number, dirZ: number, distance: number, release: number, time: number): void {
    const ball = this.world.ball;
    const len = Math.hypot(dirX, dirZ) || 1;
    const tx = owner.position.x + (dirX / len) * distance;
    const tz = owner.position.z + (dirZ / len) * distance;
    const dx = tx - ball.position.x;
    const dz = tz - ball.position.z;
    const d = Math.hypot(dx, dz);
    const speed = clamp(groundSpeedForTime(d, release + 0.25), 0, 14);
    this.velocity.set(d > 1e-4 ? (dx / d) * speed : 0, 0, d > 1e-4 ? (dz / d) * speed : 0);
    ball.kick(this.velocity);
    this.world.possession.recordTouch(owner.id, owner.side);
    this.releaseUntil[owner.id] = time + release;
    this.lastTouch[owner.id] = time;
    this.nextTouch[owner.id] = time + release + this.cfg.knockOnInterval;
    this.lastDirX[owner.id] = dirX / len;
    this.lastDirZ[owner.id] = dirZ / len;
  }

  update(owner: Player, cmd: PlayerCommand | undefined, time: number, dt: number): void {
    const { ball, possession } = this.world;
    const cfg = this.cfg;
    const dist = Math.hypot(ball.position.x - owner.position.x, ball.position.z - owner.position.z);
    if (dist > cfg.loseDistance || ball.position.y > cfg.maxControlHeight + 0.6) {
      possession.loseControl();
      return;
    }
    const kind = owner.action.kind;
    if (kind === 'stumble' || kind === 'slide' || kind === 'dive' || kind === 'tackle') return;
    if (time < (this.releaseUntil[owner.id] ?? 0)) return;
    if (ball.position.y > cfg.maxControlHeight) return; // let a bouncing ball drop first

    if (kind === 'kick') {
      // Hold the ball at the striking foot through the backswing.
      const a = owner.action;
      const t = this.target;
      t.dirX = a.dirX;
      t.dirZ = a.dirZ;
      t.lead = 0.36;
      t.grip = cfg.gripKick;
      this.normalise(t);
      this.steerBall(owner, t, dt);
      this.markHeld(owner.id, time);
      return;
    }
    if (kind === 'skill') {
      this.steerBall(owner, this.skillTarget(owner), dt);
      this.markHeld(owner.id, time);
      return;
    }

    // Stick direction and the speed the player is trying to run at.
    const precise = cmd?.precise === true;
    const mx = cmd?.move.x ?? 0;
    const mz = cmd?.move.z ?? 0;
    const m = Math.hypot(mx, mz);
    const steering = m > 0.1;
    let dirX = steering ? mx / m : Math.cos(owner.facing);
    let dirZ = steering ? mz / m : Math.sin(owner.facing);
    const wanted = steering && cmd ? this.intendedSpeed(owner, cmd, precise) : 0;
    const speed = owner.speed;
    const id = owner.id;
    if (steering) this.stopPending[id] = 0;
    else if (this.lastTouch[id]! >= 0 && speed >= cfg.stillSpeed) this.stopPending[id] = 1;

    const threat = precise ? this.nearestOpponent(owner, cfg.shieldRadius) : null;
    if ((!steering && speed < cfg.stillSpeed) || (threat && speed < cfg.stillSpeed * 2)) {
      // Sole control: the ball sits just in front, under the foot (or shielded).
      const t = this.target;
      t.dirX = Math.cos(owner.facing);
      t.dirZ = Math.sin(owner.facing);
      t.lead = cfg.leadStill;
      t.grip = cfg.gripSole + cfg.gripDribbling * owner.attributes.dribbling01;
      if (threat) {
        const sx = owner.position.x - threat.position.x;
        const sz = owner.position.z - threat.position.z;
        const sl = Math.hypot(sx, sz) || 1;
        t.dirX = sx / sl;
        t.dirZ = sz / sl;
        t.lead = cfg.leadShield;
      }
      if (this.nearestOpponent(owner, 1.3)) t.grip *= cfg.gripPressureFactor;
      this.steerBall(owner, t, dt);
      this.markHeld(owner.id, time);
      return;
    }

    // Stick released on the run: stop the ball with the sole as soon as it is in reach.
    if (!steering && this.stopPending[id] === 1) {
      const reachStop = cfg.touchReach + cfg.touchReachDribbling * owner.attributes.dribbling01;
      if (dist <= reachStop && time - (this.lastTouch[id] ?? -1) >= cfg.minTouchGap) {
        const lead = cfg.leadStill + 0.1;
        this.touch(owner, owner.position.x + owner.velocity.x * 0.12 + Math.cos(owner.facing) * lead, owner.position.z + owner.velocity.z * 0.12 + Math.sin(owner.facing) * lead, 0.3, time);
        this.stopPending[id] = 0;
      }
      return;
    }

    // Touch rhythm: due on the stride, or at once when the stick turns away.
    const reach = cfg.touchReach + cfg.touchReachDribbling * owner.attributes.dribbling01;
    const sinceTouch = time - (this.lastTouch[id] ?? -1);
    const turned = dirX * (this.lastDirX[id] ?? 1) + dirZ * (this.lastDirZ[id] ?? 0) < this.cutCos;
    const due = time >= (this.nextTouch[id] ?? 0);
    if (dist > reach || sinceTouch < cfg.minTouchGap || !(due || turned)) return;

    // Where will the body be? Momentum blended with the stick (more stick on a cut).
    const bias = turned && !due ? cfg.cutDesiredBias : cfg.desiredBias;
    const pvx = owner.velocity.x * (1 - bias) + dirX * wanted * bias;
    const pvz = owner.velocity.z * (1 - bias) + dirZ * wanted * bias;
    const planned = Math.hypot(pvx, pvz);
    const v01 = clamp(planned / cfg.sprintRef, 0, 1);
    let interval = precise ? cfg.touchIntervalPrecise : cfg.touchIntervalBase + cfg.touchIntervalSpeed * v01 * v01;
    if (turned && !due) interval = Math.min(interval, cfg.cutInterval);
    const lead = precise ? cfg.leadPrecise + 0.05 : lerp(cfg.touchLeadMin, cfg.touchLeadMax, v01 * v01);
    // The ball goes the way of the stick, bent a little toward the line of the run.
    if (planned > 0.3) {
      const w = clamp(planned / 2, 0, 1) * 0.5;
      const bx = dirX * (1 - w) + (pvx / planned) * w;
      const bz = dirZ * (1 - w) + (pvz / planned) * w;
      const bl = Math.hypot(bx, bz) || 1;
      dirX = bx / bl;
      dirZ = bz / bl;
    }
    this.touch(owner, owner.position.x + pvx * interval + dirX * lead, owner.position.z + pvz * interval + dirZ * lead, interval, time);
    this.lastDirX[id] = steering ? mx / m : dirX;
    this.lastDirZ[id] = steering ? mz / m : dirZ;
  }

  // ---------------------------------------------------------------------------

  /** One touch: send the ball so it rolls to (tx, tz) in `interval` seconds. */
  private touch(owner: Player, tx: number, tz: number, interval: number, time: number): void {
    const { ball, rng, possession } = this.world;
    const cfg = this.cfg;
    const dx = tx - ball.position.x;
    const dz = tz - ball.position.z;
    const d = Math.hypot(dx, dz);
    const clumsy = 1 - owner.attributes.dribbling01;
    const pressure = this.nearestOpponent(owner, 1.3) ? 1.6 : 1;
    let heading = Math.atan2(dz, dx) + cfg.touchErrorRad * clumsy * pressure * rng.gaussian() * 0.6;
    if (d < 1e-3) heading = owner.facing;
    const speed = clamp(groundSpeedForTime(d, interval) * (1 + cfg.touchPowerError * clumsy * pressure * rng.gaussian() * 0.6), 0, 13);
    this.velocity.set(Math.cos(heading) * speed, 0, Math.sin(heading) * speed);
    ball.kick(this.velocity);
    possession.recordTouch(owner.id, owner.side);
    this.lastTouch[owner.id] = time;
    this.nextTouch[owner.id] = time + interval;
  }

  /** The ball is being held (sole, shield, kick, skill): the next free touch comes soon. */
  private markHeld(id: PlayerId, time: number): void {
    this.nextTouch[id] = Math.min(this.nextTouch[id] ?? 0, time + this.cfg.minTouchGap);
  }

  private intendedSpeed(owner: Player, cmd: PlayerCommand, precise: boolean): number {
    const mv = this.movement;
    if (precise) return mv.controlledDribbleSpeed;
    const profile = speedProfile(owner.attributes, mv);
    return cmd.speedTier === 'sprint' ? profile.sprint * mv.sprintDribbleFactor : profile.jog * mv.dribbleSpeedFactor;
  }

  private skillTarget(owner: Player): CarryTarget {
    const t = this.target;
    const a = owner.action;
    t.dirX = Math.cos(owner.facing);
    t.dirZ = Math.sin(owner.facing);
    t.grip = this.cfg.gripBase + this.cfg.gripDribbling * owner.attributes.dribbling01;
    switch (a.skillMove) {
      case 'stepOver':
        // The ball stays put while the legs circle over it.
        t.lead = 0.3;
        t.grip = 24;
        break;
      case 'dragBack': {
        // Sole roll: the ball comes back under the body, then out in the new direction.
        t.dirX = a.dirX;
        t.dirZ = a.dirZ;
        const p = a.phase === 'active' ? a.progress : 1;
        t.lead = lerp(0.05, 0.42, clamp((p - 0.35) / 0.65, 0, 1));
        t.grip = 22;
        break;
      }
      case 'sideStep':
        // Shift the ball sideways across the front of the body.
        t.dirX = t.dirX * 0.35 + a.dirX * 0.65;
        t.dirZ = t.dirZ * 0.35 + a.dirZ * 0.65;
        t.lead = 0.45;
        t.grip = 24;
        break;
      case 'fakeShot':
        if (a.phase === 'windup') {
          t.lead = 0.36;
          t.grip = this.cfg.gripKick;
        } else {
          t.dirX = a.dirX;
          t.dirZ = a.dirZ;
          t.lead = 0.42;
          t.grip = 22;
        }
        break;
      default:
        t.lead = 0.7;
        t.grip *= this.cfg.gripSprintFactor;
    }
    this.normalise(t);
    return t;
  }

  private normalise(t: CarryTarget): void {
    const len = Math.hypot(t.dirX, t.dirZ) || 1;
    t.dirX /= len;
    t.dirZ /= len;
  }

  /** Held ball: steer its ground velocity toward the carry point (sole, kick, skills). */
  private steerBall(owner: Player, t: CarryTarget, dt: number): void {
    const ball = this.world.ball;
    const cfg = this.cfg;
    const px = owner.position.x + owner.velocity.x * cfg.anticipation + t.dirX * t.lead;
    const pz = owner.position.z + owner.velocity.z * cfg.anticipation + t.dirZ * t.lead;
    let cx = (px - ball.position.x) * cfg.correctionGain;
    let cz = (pz - ball.position.z) * cfg.correctionGain;
    const cl = Math.hypot(cx, cz);
    if (cl > cfg.maxCorrection) {
      cx *= cfg.maxCorrection / cl;
      cz *= cfg.maxCorrection / cl;
    }
    const f = 1 - Math.exp(-t.grip * dt);
    this.velocity.set((owner.velocity.x + cx - ball.velocity.x) * f, 0, (owner.velocity.z + cz - ball.velocity.z) * f);
    ball.applyImpulse(this.velocity);
  }

  private nearestOpponent(owner: Player, radius: number): Player | null {
    let best: Player | null = null;
    let bestD = radius;
    for (const p of this.world.players) {
      if (p.side === owner.side) continue;
      const d = Math.hypot(p.position.x - owner.position.x, p.position.z - owner.position.z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }
}
