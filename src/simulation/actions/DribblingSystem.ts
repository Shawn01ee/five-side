import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp, lerp, smoothstep } from '../../domain/math/Vec';
import { strideLength } from '../../domain/models/Gait';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { ControlPhase, PlayerId } from '../../domain/models/Types';
import { speedProfile } from '../movement/MovementSystem';
import type { SimulationWorld } from '../SimulationWorld';

type DribbleTuning = typeof GameplayConfig.dribble;
type MovementTuning = typeof GameplayConfig.movement;
type SkillTuning = typeof GameplayConfig.skills;

/** Read-only touch timing, for animation (the foot swings to meet each touch). */
export interface TouchTimeline {
  nextTouchAt(id: PlayerId): number;
  lastTouchAt(id: PlayerId): number;
}

/** The control phase of whoever has the ball (null for anyone without it). */
export interface ControlPhaseSource {
  controlPhase(id: PlayerId, time: number): ControlPhase | null;
}

type CarryMode = 'none' | 'run' | 'hold' | 'skill';
const PHASES: readonly ControlPhase[] = ['dribbling', 'holding', 'shielding', 'contested'];

/**
 * One foot-driven segment of the ball's path, relative to the body: from `start` to
 * `end` over `period` seconds, with a forward push of `push` metres at mid-segment.
 */
interface Carry {
  mode: CarryMode;
  t0: number;
  period: number;
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  dx: number;
  dz: number;
  push: number;
  /** The ball was played by a foot at `t0`: it leaves it quickly and slows down, it does not set off by itself. */
  played: boolean;
}

const newCarry = (): Carry => ({ mode: 'none', t0: 0, period: 1, sx: 0, sz: 0, ex: 0, ez: 0, dx: 1, dz: 0, push: 0, played: false });

/**
 * Close control — the carry.
 *
 * While a player has the ball, its path relative to his body is driven by his feet. A
 * touch starts a segment: the foot pushes the ball ahead (it runs a little faster than
 * the body), then the body catches it up so it is back at the foot for the next touch —
 * one touch per stride at a jog, every second stride sprinting with a longer push. The
 * ball therefore always stays at the feet, and every change in its motion is a visible
 * touch: turning re-touches it at once in the new direction, letting go of the stick
 * stops it under the sole, and the C key shields it on the far side of a challenger.
 * Skill moves have their own foot paths (the drag-back rolls it back under the sole, the
 * side-step pushes it with the outside of the foot).
 *
 * The ball is never teleported: each step its velocity is set so the ordinary physics
 * step lands it on the foot path, so it rolls, spins and collides like any other ball,
 * and a tackle or a pass simply takes over from there.
 */
export class DribblingSystem implements TouchTimeline, ControlPhaseSource {
  private readonly carries: Carry[];
  private readonly nextTouch: Float64Array;
  private readonly lastTouch: Float64Array;
  private readonly releaseUntil: Float64Array;
  private readonly gainedAt: Float64Array;
  /** Index into PHASES, 255 = not in possession. */
  private readonly phase: Uint8Array;
  private readonly shielding: Uint8Array;
  private readonly velocity = new Vec3();
  private readonly cutCos: number;

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg: DribbleTuning = GameplayConfig.dribble,
    private readonly movement: MovementTuning = GameplayConfig.movement,
    private readonly skills: SkillTuning = GameplayConfig.skills,
  ) {
    const n = world.players.length;
    this.carries = Array.from({ length: n }, newCarry);
    this.nextTouch = new Float64Array(n).fill(99);
    this.lastTouch = new Float64Array(n).fill(-1);
    this.releaseUntil = new Float64Array(n);
    this.gainedAt = new Float64Array(n).fill(-99);
    this.phase = new Uint8Array(n).fill(255);
    this.shielding = new Uint8Array(n);
    this.cutCos = Math.cos((cfg.cutAngleDeg * Math.PI) / 180);
  }

  nextTouchAt(id: PlayerId): number {
    return this.nextTouch[id] ?? 99;
  }

  lastTouchAt(id: PlayerId): number {
    return this.lastTouch[id] ?? -1;
  }

  controlPhase(id: PlayerId, time: number): ControlPhase | null {
    const owner = this.world.possession;
    if (owner.state !== 'controlled' || owner.ownerId !== id) return null;
    if (time - (this.gainedAt[id] ?? -99) < this.cfg.receiveWindow) return 'receiving';
    return PHASES[this.phase[id] ?? 255] ?? 'dribbling';
  }

  /** A player just took control (first touch): the next update starts a fresh touch. */
  onGainedControl(id: PlayerId, time: number): void {
    this.gainedAt[id] = time;
    this.phase[id] = 0;
    this.releaseUntil[id] = 0;
    this.lastTouch[id] = time;
    this.nextTouch[id] = time + this.cfg.minTouchGap;
    this.carries[id]!.mode = 'none';
  }

  /**
   * The burst's knock-on: the ball is struck ahead at `speed` (faster than he can run) and
   * runs free while he sprints after it. He keeps possession until he is on it again (or
   * `maxFree` seconds pass), and dribbling resumes from wherever the ball is: nothing
   * pulls it back to him.
   */
  knockOn(owner: Player, dirX: number, dirZ: number, speed: number, maxFree: number, time: number, lift = 0): void {
    const ball = this.world.ball;
    const len = Math.hypot(dirX, dirZ) || 1;
    this.velocity.set((dirX / len) * speed, lift, (dirZ / len) * speed);
    ball.kick(this.velocity);
    this.world.possession.recordTouch(owner.id, owner.side);
    this.releaseUntil[owner.id] = time + maxFree;
    this.lastTouch[owner.id] = time;
    this.nextTouch[owner.id] = time + maxFree;
    this.carries[owner.id]!.mode = 'none';
  }

  update(owner: Player, cmd: PlayerCommand | undefined, time: number, dt: number): void {
    const { ball, possession } = this.world;
    const cfg = this.cfg;
    const rx = ball.position.x - owner.position.x;
    const rz = ball.position.z - owner.position.z;
    const dist = Math.hypot(rx, rz);
    const knocked = time < (this.releaseUntil[owner.id] ?? 0);
    // A knocked-on ball may run a long way ahead; he is on it again once it is within reach.
    // He has it again once he has caught up with it: not while it is still running away from
    // him (a nutmeg starts well inside the catch radius), and a flick has to come down first.
    const away = ((ball.velocity.x - owner.velocity.x) * rx + (ball.velocity.z - owner.velocity.z) * rz) / (dist || 1);
    if (knocked && time - (this.lastTouch[owner.id] ?? 0) > 0.12 && dist < cfg.reach && ball.position.y < cfg.maxControlHeight && away < 0.5) {
      this.releaseUntil[owner.id] = 0;
      // The chase is over: back to ordinary running with the ball.
      const m = owner.action.skillMove;
      if (owner.action.kind === 'skill' && (m === 'burst' || m === 'nutmeg' || m === 'rainbow' || m === 'sombrero')) owner.cancelAction();
    } else if (dist > (knocked ? cfg.knockMaxDistance : cfg.loseDistance) || ball.position.y > cfg.maxOwnedHeight) {
      possession.loseControl();
      this.carries[owner.id]!.mode = 'none';
      this.releaseUntil[owner.id] = 0;
      return;
    }
    const kind = owner.action.kind;
    if (kind === 'stumble' || kind === 'slide' || kind === 'dive' || kind === 'tackle') return;
    if (time < (this.releaseUntil[owner.id] ?? 0)) return; // knocked on: running free
    if (ball.position.y > cfg.maxControlHeight) return; // let a bouncing ball drop first

    const c = this.carries[owner.id]!;
    // The foot comes to the ball it is about to kick, and a ball out of reach is nobody's to steer: both just roll.
    if (kind === 'kick' || (dist > cfg.reach && kind !== 'skill')) {
      c.mode = 'none';
      return;
    }
    if (kind === 'skill') {
      if (c.mode !== 'skill') this.begin(c, 'skill', time, rx, rz, rx, rz, 1, 0, 1, 0);
      this.skillPath(owner, c, time + dt);
    } else {
      this.plan(owner, cmd, c, time, rx, rz);
    }
    this.carryBall(owner, c, time + dt, dt);
    this.phase[owner.id] =
      c.mode === 'hold' && this.shielding[owner.id] ? 2 : this.nearestOpponent(owner, cfg.contestRadius) ? 3 : c.mode === 'hold' ? 1 : 0;
  }

  // ---------------------------------------------------------------------------

  /** Decides whether the foot touches the ball now, and where the next segment goes. */
  private plan(owner: Player, cmd: PlayerCommand | undefined, c: Carry, time: number, rx: number, rz: number): void {
    const cfg = this.cfg;
    const id = owner.id;
    const precise = cmd?.precise === true;
    const mx = cmd?.move.x ?? 0;
    const mz = cmd?.move.z ?? 0;
    const m = Math.hypot(mx, mz);
    const steering = m > 0.1;
    const fx = Math.cos(owner.facing);
    const fz = Math.sin(owner.facing);
    const speed = owner.speed;

    const threat = precise ? this.nearestOpponent(owner, cfg.shieldRadius) : null;
    this.shielding[id] = 0;
    if ((!steering && speed < cfg.stillSpeed) || (threat && speed < cfg.stillSpeed * 2)) {
      if (threat) this.shielding[id] = 1;
      // Sole on the ball, or shielding it on the far side of the challenger.
      let hx = fx;
      let hz = fz;
      let ahead: number = cfg.soleAhead;
      if (threat) {
        hx = owner.position.x - threat.position.x;
        hz = owner.position.z - threat.position.z;
        const hl = Math.hypot(hx, hz) || 1;
        hx /= hl;
        hz /= hl;
        ahead = cfg.shieldAhead;
      }
      const side = this.footSide(owner);
      const ex = hx * ahead - hz * side;
      const ez = hz * ahead + hx * side;
      if (c.mode !== 'hold' || Math.hypot(ex - c.ex, ez - c.ez) > 0.12) {
        const first = c.mode === 'none';
        this.begin(c, 'hold', time, rx, rz, ex, ez, hx, hz, Math.max(cfg.settlePeriod, this.gather(ex - rx, ez - rz)), 0);
        c.played = first;
        this.nextTouch[id] = 99;
      }
      return;
    }

    let dx = steering ? mx / m : fx;
    let dz = steering ? mz / m : fz;
    const due = time >= c.t0 + c.period;
    const turned = c.mode === 'run' && dx * c.dx + dz * c.dz < this.cutCos && time - c.t0 >= cfg.minTouchGap;
    if (c.mode === 'run' && !due && !turned) return;
    if (c.mode !== 'run' && c.mode !== 'none' && time - (this.lastTouch[id] ?? -1) < cfg.minTouchGap) return;

    // A new touch. Its rhythm follows the stride so the dribbling foot meets the ball.
    const wanted = steering && cmd ? this.intendedSpeed(owner, cmd, precise) : speed * 0.5;
    const v = Math.max(speed, wanted * 0.6, 0.5);
    const v01 = clamp(v / 7.2, 0, 1);
    const sprinting = cmd?.speedTier === 'sprint' && !precise && v > speedProfile(owner.attributes, this.movement).jog * 0.95;
    let period: number;
    let push: number;
    let ahead: number = cfg.contactAhead;
    if (precise) {
      period = cfg.precisePeriod;
      push = cfg.precisePush;
      ahead = cfg.preciseAhead;
    } else if (turned && !due) {
      period = cfg.cutPeriod;
      push = cfg.cutPush;
    } else {
      const strides = sprinting ? cfg.sprintStrides : 1;
      period = clamp((strides * strideLength(v)) / v, cfg.touchMin, sprinting ? cfg.touchMax * 1.4 : cfg.touchMax);
      push = sprinting ? lerp(cfg.pushJog, cfg.pushSprint, clamp((v01 - 0.5) / 0.4, 0, 1)) : lerp(cfg.pushWalk, cfg.pushJog, clamp(v01 / 0.55, 0, 1));
    }
    if (!steering) push = 0; // stick released: this touch is a stop
    // Already well ahead of him it is not pushed out of his reach.
    push = Math.min(push, Math.max(0, cfg.reach - 0.06 - Math.hypot(rx, rz)));
    // Less skilful feet put the ball slightly off line, more so under pressure.
    const pressure = this.nearestOpponent(owner, 1.3) ? 2 : 1;
    const err = cfg.touchErrorRad * (1 - owner.attributes.dribbling01) * pressure * this.world.rng.gaussian() * 0.6;
    if (err !== 0) {
      const ce = Math.cos(err);
      const se = Math.sin(err);
      const nx = dx * ce - dz * se;
      dz = dx * se + dz * ce;
      dx = nx;
    }
    const side = this.footSide(owner);
    const ex = dx * ahead - dz * side;
    const ez = dz * ahead + dx * side;
    if (c.mode === 'none') period = Math.max(period, this.gather(ex - rx, ez - rz));
    this.begin(c, 'run', time, rx, rz, ex, ez, dx, dz, period, push);
    this.world.possession.recordTouch(id, owner.side);
    this.lastTouch[id] = time;
    this.nextTouch[id] = time + period;
  }

  /** How long the first touch takes to roll the ball that far to his feet (s). */
  private gather(x: number, z: number): number {
    return Math.min(this.cfg.gatherMax, Math.hypot(x, z) / this.cfg.gatherSpeed);
  }

  /** The foot paths of the skill moves, relative to the body. */
  private skillPath(owner: Player, c: Carry, at: number): void {
    const a = owner.action;
    const sk = this.skills;
    const fx = Math.cos(owner.facing);
    const fz = Math.sin(owner.facing);
    switch (a.skillMove) {
      case 'dragBack': {
        // Sole roll: back under the body, then out the new way with the turn.
        const back = sk.dragBack.active * 0.45;
        if (at - c.t0 < back && c.push === 0) {
          c.ex = -fx * 0.02;
          c.ez = -fz * 0.02;
          c.period = back;
        } else if (c.push === 0) {
          // Second phase: start from where the sole left it.
          c.sx = c.ex;
          c.sz = c.ez;
          c.t0 = at;
          c.ex = a.dirX * 0.34;
          c.ez = a.dirZ * 0.34;
          c.period = sk.dragBack.active * 0.55;
          c.push = 1e-6; // marks the second phase
        }
        break;
      }
      case 'sideStep':
        // Outside of the foot: across in front, then carried along with the sideways run.
        c.ex = fx * 0.2 + a.dirX * 0.3;
        c.ez = fz * 0.2 + a.dirZ * 0.3;
        c.period = sk.sideStep.active * 0.45;
        break;
      case 'elastico': {
        // Outside of the foot out one way, then the inside snaps it back across.
        const out = sk.elastico.active * 0.35;
        if (at - c.t0 < out && c.push === 0) {
          c.ex = fx * 0.26 - a.dirX * 0.2;
          c.ez = fz * 0.26 - a.dirZ * 0.2;
          c.period = out;
        } else if (c.push === 0) {
          c.sx = c.ex;
          c.sz = c.ez;
          c.t0 = at;
          c.ex = fx * 0.18 + a.dirX * 0.45;
          c.ez = fz * 0.18 + a.dirZ * 0.45;
          c.period = sk.elastico.active * 0.3;
          c.push = 1e-6; // second phase
        }
        break;
      }
      case 'roulette':
        // Under the sole the whole way round, on the side he slides to.
        c.sx = c.ex = a.dirX * 0.22;
        c.sz = c.ez = a.dirZ * 0.22;
        c.period = 0.08;
        break;
      case 'rainbow':
      case 'sombrero':
        // Rolled back onto the heel before the flick (the knock-on takes over then).
        c.ex = fx * 0.06;
        c.ez = fz * 0.06;
        c.period = Math.max(0.05, (a.skillMove === 'rainbow' ? sk.rainbow.windup : sk.sombrero.windup) * 0.9);
        break;
      case 'fakeShot':
        if (a.phase === 'windup') {
          c.period = 1e9; // the ball stays put while the shot is shaped
        } else if (c.period > 10) {
          c.sx = c.ex;
          c.sz = c.ez;
          c.t0 = at;
          c.ex = a.dirX * 0.34;
          c.ez = a.dirZ * 0.34;
          c.period = 0.2;
        }
        break;
      default:
        // Step-over (and anything else): the ball stays where it is while the legs feint.
        c.period = 1e9;
    }
    this.lastTouch[owner.id] = c.t0;
    this.nextTouch[owner.id] = 99;
  }

  private begin(c: Carry, mode: CarryMode, t0: number, sx: number, sz: number, ex: number, ez: number, dx: number, dz: number, period: number, push: number): void {
    c.mode = mode;
    c.t0 = t0;
    c.sx = sx;
    c.sz = sz;
    c.ex = ex;
    c.ez = ez;
    c.dx = dx;
    c.dz = dz;
    c.period = Math.max(1e-3, period);
    c.push = push;
    c.played = mode === 'run';
  }

  /**
   * Sets the ball's ground velocity so this step's physics lands it on the foot path:
   * the segment eased from start to end, plus the touch's push peaking mid-segment.
   */
  private carryBall(owner: Player, c: Carry, at: number, dt: number): void {
    const ball = this.world.ball;
    const u = clamp((at - c.t0) / c.period, 0, 1);
    // A touch launches the ball at contact and lets it settle (ease-out); settling, holding
    // and skill paths ease in and out.
    const e = c.played ? 1 - (1 - u) * (1 - u) : smoothstep(0, 1, u);
    const bump = c.mode === 'run' ? 4 * u * (1 - u) * c.push : 0;
    const tx = owner.position.x + c.sx + (c.ex - c.sx) * e + c.dx * bump;
    const tz = owner.position.z + c.sz + (c.ez - c.sz) * e + c.dz * bump;
    let vx = (tx - ball.position.x) / dt;
    let vz = (tz - ball.position.z) / dt;
    const v = Math.hypot(vx, vz);
    const max = this.cfg.maxCarrySpeed;
    if (v > max) {
      vx *= max / v;
      vz *= max / v;
    }
    this.velocity.set(vx, Math.min(0, ball.velocity.y), vz);
    ball.kick(this.velocity);
  }

  /** The ball sits slightly toward the dribbling foot (left-footers carry it on the left). */
  private footSide(owner: Player): number {
    return owner.identity.preferredFoot === 'left' ? -this.cfg.footSide : this.cfg.footSide;
  }

  private intendedSpeed(owner: Player, cmd: PlayerCommand, precise: boolean): number {
    const mv = this.movement;
    if (precise) return mv.controlledDribbleSpeed;
    const profile = speedProfile(owner.attributes, mv);
    return cmd.speedTier === 'sprint' ? profile.sprint * mv.sprintDribbleFactor : profile.jog * mv.dribbleSpeedFactor;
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
