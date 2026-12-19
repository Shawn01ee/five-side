import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { MovementParams } from '../../domain/components/PlayerMovement';
import type { Player } from '../../domain/entities/Player';
import { Vec2, clamp, headingOf, lerp } from '../../domain/math/Vec';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { PlayerAttributes } from '../../domain/models/PlayerAttributes';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';

type MovementTuning = typeof GameplayConfig.movement;
type StaminaTuning = typeof GameplayConfig.stamina;
type SkillTuning = typeof GameplayConfig.skills;

export interface SpeedProfile {
  readonly walk: number;
  readonly jog: number;
  readonly sprint: number;
}

/** Attribute-scaled speed tiers (pure; AI uses it to estimate reach times). */
export const speedProfile = (attributes: PlayerAttributes, cfg: MovementTuning = GameplayConfig.movement): SpeedProfile => ({
  walk: cfg.walkSpeed,
  jog: cfg.jogSpeedBase + cfg.jogSpeedPace * attributes.pace01,
  sprint: cfg.sprintSpeedBase + cfg.sprintSpeedPace * attributes.pace01,
});

/**
 * Converts commands into motion. Input changes the desired velocity immediately; the
 * player's actual velocity follows with bounded acceleration and braking. Actions that
 * own the body (tackles, slides, dives, stumbles) impose their own motion.
 */
export class MovementSystem {
  private readonly desired = new Vec2();
  private ball: { readonly x: number; readonly z: number } | null = null;
  private readonly params: { acceleration: number; braking: number; turnRate: number } = {
    acceleration: 0,
    braking: 0,
    turnRate: 0,
  };

  constructor(
    private readonly pitch: PitchGeometry,
    private readonly cfg: MovementTuning = GameplayConfig.movement,
    private readonly staminaCfg: StaminaTuning = GameplayConfig.stamina,
    private readonly playerRadius: number = PhysicsConfig.player.radius,
    private readonly skills: SkillTuning = GameplayConfig.skills,
    private readonly ownerTurnBoost: number = GameplayConfig.dribble.ownerTurnBoost,
  ) {}

  /**
   * @param ball Ground position of the ball, so a dribbler's run bends toward a ball that
   *             has rolled a little away (and steps up to it when the stick is released).
   */
  update(players: readonly Player[], commands: readonly PlayerCommand[], ownerId: PlayerId | null, dt: number, ball: { readonly x: number; readonly z: number } | null = null): void {
    this.ball = ball;
    for (const player of players) {
      const command = commands[player.id];
      if (command) this.movePlayer(player, command, player.id === ownerId, dt);
    }
    this.separate(players);
    const mx = this.pitch.boardsHalfLength - 0.4;
    const mz = this.pitch.boardsHalfWidth - 0.4;
    for (const player of players) player.confine(-mx, mx, -mz, mz);
  }

  private movePlayer(player: Player, cmd: PlayerCommand, hasBall: boolean, dt: number): void {
    const action = player.action;
    const attrs = player.attributes;
    const turnRate = this.cfg.turnRateBase + this.cfg.turnRateAgility * attrs.dribbling01;

    switch (action.kind) {
      case 'tackle': {
        if (action.phase === 'active') {
          const s = action.speed * (1 - 0.5 * action.progress);
          player.drive(action.dirX * s, action.dirZ * s, dt);
        } else {
          this.steerTo(player, 0, 0, attrs, dt, turnRate, false);
        }
        player.turnToward(headingOf(action.dirX, action.dirZ), turnRate * 2, dt);
        return;
      }
      case 'slide': {
        let s = 0;
        if (action.phase === 'windup') s = Math.max(player.speed, 4);
        else if (action.phase === 'active') s = action.speed * Math.pow(1 - action.progress, 0.7);
        player.drive(action.dirX * s, action.dirZ * s, dt);
        player.turnToward(headingOf(action.dirX, action.dirZ), turnRate * 3, dt);
        return;
      }
      case 'dive': {
        const s = action.phase === 'active' ? action.speed * (1 - 0.35 * action.progress) : 0;
        player.drive(action.dirX * s, action.dirZ * s, dt);
        return;
      }
      case 'stumble': {
        const decay = Math.exp(-4 * dt);
        player.drive(player.velocity.x * decay, player.velocity.z * decay, dt);
        return;
      }
      case 'skill':
        this.skillMotion(player, attrs, dt, turnRate);
        return;
      default:
        break;
    }

    // Normal locomotion.
    const profile = speedProfile(attrs, this.cfg);
    const magnitude = clamp(cmd.move.length(), 0, 1);
    let speed: number;
    if (cmd.precise) {
      speed = hasBall ? this.cfg.controlledDribbleSpeed : this.cfg.jockeySpeed;
    } else if (cmd.speedTier === 'sprint') {
      const low = this.staminaCfg.lowThreshold;
      speed = player.stamina >= low ? profile.sprint : lerp(profile.jog, profile.sprint, player.stamina / low);
    } else if (cmd.speedTier === 'walk') {
      speed = profile.walk;
    } else {
      speed = profile.jog;
    }
    if (hasBall && !cmd.precise) speed *= cmd.speedTier === 'sprint' ? this.cfg.sprintDribbleFactor : this.cfg.dribbleSpeedFactor;
    if (action.kind === 'kick') speed *= this.cfg.kickMoveFactor;

    if (magnitude > 1e-4) this.desired.copy(cmd.move).scale(speed / Math.max(magnitude, 1));
    else this.desired.set(0, 0);
    if (hasBall && this.ball && action.kind === 'none') this.collectBall(player, magnitude, speed, profile.sprint);

    const sprinting = cmd.speedTier === 'sprint' && magnitude > 0.3 && !cmd.precise;
    this.params.acceleration = this.cfg.accelerationBase + this.cfg.accelerationPace * attrs.pace01;
    this.params.braking = this.cfg.braking;
    this.params.turnRate = turnRate;
    player.move(this.desired, this.params as MovementParams, dt, sprinting);

    // Stamina.
    const sta = attrs.stamina01;
    if (sprinting && player.speed > profile.jog * 0.9) {
      player.consumeStamina(this.staminaCfg.sprintDrainBase * (1.3 - 0.6 * sta) * dt);
    } else {
      const rest = player.speed < 1 ? this.staminaCfg.restRecoverMultiplier : 1;
      player.recoverStamina((this.staminaCfg.recoverBase + this.staminaCfg.recoverStamina * sta) * rest * dt);
    }

    // Facing. With the ball, the body turns toward the input quickly so the ball follows.
    if (hasBall && action.kind === 'none' && magnitude > 0.1 && !cmd.hasFaceTarget) {
      player.turnToward(headingOf(cmd.move.x, cmd.move.z), turnRate * this.ownerTurnBoost, dt);
    } else if (action.kind === 'kick') {
      player.turnToward(headingOf(action.dirX, action.dirZ), turnRate * 2.5, dt);
    } else if (cmd.hasFaceTarget) {
      const fx = cmd.faceTarget.x - player.position.x;
      const fz = cmd.faceTarget.z - player.position.z;
      if (fx * fx + fz * fz > 0.01) player.turnToward(headingOf(fx, fz), turnRate, dt);
    } else {
      player.faceMovement(turnRate, dt);
    }
  }

  /**
   * Ball magnetism for the dribbler: a ball that has rolled beyond the feet pulls the run
   * toward it (the next touch then sends it the way of the stick); with no input the
   * player steps up to it and puts a sole on it.
   */
  private collectBall(player: Player, magnitude: number, speed: number, sprint: number): void {
    const ball = this.ball!;
    const dx = ball.x - player.position.x;
    const dz = ball.z - player.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) return;
    const ux = dx / d;
    const uz = dz / d;
    if (magnitude <= 1e-4) {
      // Run the ball down (as fast as needed) and stop it.
      const s = Math.min(sprint, (d - 0.3) * 5);
      this.desired.set(ux * s, uz * s);
      return;
    }
    const w = clamp((d - 0.5) / 0.6, 0, 1) * 1.2;
    const mx = this.desired.x / speed + ux * w;
    const mz = this.desired.z / speed + uz * w;
    const ml = Math.hypot(mx, mz) || 1;
    this.desired.set((mx / ml) * speed, (mz / ml) * speed);
  }

  /** Body motion of skill moves; the dribbling system moves the ball accordingly. */
  private skillMotion(player: Player, attrs: PlayerAttributes, dt: number, turnRate: number): void {
    const a = player.action;
    const p = a.progress;
    const heading = headingOf(a.dirX, a.dirZ);
    const profile = speedProfile(attrs, this.cfg);
    switch (a.skillMove) {
      case 'stepOver': {
        // Shuffle almost to a halt while the legs feint.
        const decay = Math.exp(-5 * dt);
        player.drive(player.velocity.x * decay, player.velocity.z * decay, dt);
        return;
      }
      case 'dragBack': {
        if (p < 0.4 && a.phase === 'active') {
          const decay = Math.exp(-14 * dt);
          player.drive(player.velocity.x * decay, player.velocity.z * decay, dt);
        } else {
          this.steerTo(player, a.dirX * profile.jog * 0.8, a.dirZ * profile.jog * 0.8, attrs, dt, turnRate, false);
        }
        player.turnToward(heading, turnRate * 2.6, dt);
        return;
      }
      case 'sideStep': {
        const s = a.phase === 'active' ? this.skills.sideStepSpeed * (1 - 0.45 * p) : 1.5;
        player.drive(a.dirX * s, a.dirZ * s, dt);
        return;
      }
      case 'burst': {
        const speed = profile.sprint * this.skills.burstSpeedFactor;
        this.params.acceleration = (this.cfg.accelerationBase + this.cfg.accelerationPace * attrs.pace01) * 1.6;
        this.params.braking = this.cfg.braking;
        this.params.turnRate = turnRate;
        this.desired.set(a.dirX * speed, a.dirZ * speed);
        player.move(this.desired, this.params as MovementParams, dt, true);
        player.turnToward(heading, turnRate * 2, dt);
        return;
      }
      case 'fakeShot': {
        if (a.phase === 'windup') {
          const decay = Math.exp(-6 * dt);
          player.drive(player.velocity.x * decay, player.velocity.z * decay, dt);
        } else {
          const s = this.skills.fakeCutSpeed * (1 - 0.5 * p);
          player.drive(a.dirX * s, a.dirZ * s, dt);
          player.turnToward(heading, turnRate * 1.8, dt);
        }
        return;
      }
      default:
        this.steerTo(player, 0, 0, attrs, dt, turnRate, false);
    }
  }

  private steerTo(player: Player, vx: number, vz: number, attrs: PlayerAttributes, dt: number, turnRate: number, sprint: boolean): void {
    this.desired.set(vx, vz);
    this.params.acceleration = this.cfg.accelerationBase + this.cfg.accelerationPace * attrs.pace01;
    this.params.braking = this.cfg.braking;
    this.params.turnRate = turnRate;
    player.move(this.desired, this.params as MovementParams, dt, sprint);
  }

  /** Pushes overlapping players apart (simple circle colliders). */
  private separate(players: readonly Player[]): void {
    const minDist = this.playerRadius * 2;
    for (let i = 0; i < players.length; i++) {
      const a = players[i]!;
      for (let j = i + 1; j < players.length; j++) {
        const b = players[j]!;
        const dx = b.position.x - a.position.x;
        const dz = b.position.z - a.position.z;
        const d = Math.hypot(dx, dz);
        if (d >= minDist) continue;
        const nx = d > 1e-6 ? dx / d : 1;
        const nz = d > 1e-6 ? dz / d : 0;
        const push = (minDist - d) / 2;
        a.displace(-nx * push, -nz * push);
        b.displace(nx * push, nz * push);
      }
    }
  }
}
