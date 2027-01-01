import { NO_PERKS, type PerkEffects } from '../PerkSystem';
import { traitOf } from '../../domain/rules/PlayStyleTraits';
import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { MovementParams } from '../../domain/components/PlayerMovement';
import type { Player } from '../../domain/entities/Player';
import { Vec2, approachAngle, clamp, headingOf, lerp, smoothstep, wrapAngle } from '../../domain/math/Vec';
import { bodyHeading, bodyTurnRate, directionalSpeedFactor } from '../../domain/rules/Locomotion';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import type { PlayerAttributes } from '../../domain/models/PlayerAttributes';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { PlayerId } from '../../domain/models/Types';
import type { ReadonlyVec3 } from '../../domain/math/Vec';

/** What the movement step needs to know about the ball. */
export interface BallState {
  readonly position: ReadonlyVec3;
  readonly velocity: ReadonlyVec3;
}

type MovementTuning = { readonly [K in keyof typeof GameplayConfig.movement]: number };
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

/** How fast he goes after a ball he has knocked on: faster than any sprint, as long as he has the legs for it. */
export const burstSpeed = (player: Player, cfg: MovementTuning = GameplayConfig.movement, skills = GameplayConfig.skills, stamina: StaminaTuning = GameplayConfig.stamina): number => {
  const { jog, sprint } = speedProfile(player.attributes, cfg);
  const fresh = sprint * skills.burstSpeedFactor;
  return player.stamina >= stamina.lowThreshold ? fresh : lerp(jog, fresh, player.stamina / stamina.lowThreshold);
};

/**
 * Converts commands into motion. Input changes the desired velocity immediately; the
 * player's actual velocity follows with bounded acceleration and braking. Actions that
 * own the body (tackles, slides, dives, stumbles) impose their own motion.
 */
/** A sliding tackle: how hard he pushes into it (m/s2), the share of his pace the turf takes, and when in getting up he is on his feet. */
const SLIDE = { push: 26, loses: 0.62, up: 0.55 } as const;

export class MovementSystem {
  private readonly desired = new Vec2();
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
    private readonly perks: PerkEffects = NO_PERKS,
  ) {}

  /**
   * `anchoredId`: a player who must not be pushed (the taker standing over a dead ball);
   * anyone bumping into him is moved aside instead.
   */
  /** Roulette turning direction per player, fixed when the spin starts (0 = none yet). */
  private readonly spin = new Int8Array(64);

  private readonly stride = GameplayConfig.strideKick;
  private readonly taker = GameplayConfig.deadBall;

  /** The ball this step (for running on to a flicked or slipped ball); null in bare tests. */
  private ball: BallState | null = null;

  update(
    players: readonly Player[],
    commands: readonly PlayerCommand[],
    ownerId: PlayerId | null,
    dt: number,
    anchoredId: PlayerId | null = null,
    ball: BallState | null = null,
    /** A taker choosing his man: he steps round the dead ball, so that it is always in front of him. */
    aimingId: PlayerId | null = null,
  ): void {
    this.ball = ball;
    for (const player of players) {
      if (player.sentOff) continue;
      const command = commands[player.id];
      if (!command) continue;
      if (player.id === aimingId && ball && player.action.kind === 'none') this.stepRound(player, command, ball, dt);
      else this.movePlayer(player, command, player.id === ownerId, dt);
    }
    this.separate(players, anchoredId);
    const mx = this.pitch.boardsHalfLength - 0.4;
    const mz = this.pitch.boardsHalfWidth - 0.4;
    for (const player of players) if (!player.sentOff) player.confine(-mx, mx, -mz, mz);
  }

  private stepRound(player: Player, cmd: PlayerCommand, ball: BallState, dt: number): void {
    const { behind, turn, pace } = this.taker;
    const want = cmd.hasFaceTarget ? headingOf(cmd.faceTarget.x - ball.position.x, cmd.faceTarget.z - ball.position.z) : player.facing;
    // He only lets go of where he stands for a real change of mind, not for every step his man takes.
    const facing = Math.abs(wrapAngle(want - player.facing)) < 0.03 ? player.facing : approachAngle(player.facing, want, turn * dt);
    const dx = ball.position.x - Math.cos(facing) * behind - player.position.x;
    const dz = ball.position.z - Math.sin(facing) * behind - player.position.z;
    const gap = Math.hypot(dx, dz);
    const speed = gap < 0.01 ? 0 : Math.min(pace, gap / dt);
    player.drive(gap > 0 ? (dx / gap) * speed : 0, gap > 0 ? (dz / gap) * speed : 0, dt);
    player.turnToward(facing, turn * 2, dt);
  }

  private movePlayer(player: Player, cmd: PlayerCommand, hasBall: boolean, dt: number): void {
    const action = player.action;
    const attrs = player.attributes;
    // Quick on the spot, slower the faster he runs (a sprinter cannot pivot).
    const standingRate = this.cfg.turnRateBase + this.cfg.turnRateAgility * attrs.agility01;
    const turnRate = bodyTurnRate(standingRate, player.speed, speedProfile(attrs, this.cfg).sprint, this.cfg);

    switch (action.kind) {
      case 'celebrate': {
        const running = action.phase === 'active';
        const speed = running ? action.speed * (1 - smoothstep(0.76, 1, action.progress)) : 0;
        this.steerTo(player, action.dirX * speed, action.dirZ * speed, attrs, dt, turnRate, false);
        if (running) player.faceMovement(turnRate * 1.5, dt);
        const { halfLength, halfWidth } = this.pitch;
        player.confine(-halfLength, halfLength, -halfWidth, halfWidth);
        return;
      }
      case 'kick':
        if (action.kickKind === 'overhead') {
          player.drive(0, 0, dt);
          return;
        }
        break;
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
        // Down at the pace he has, slowing on the turf, and up again out of what is left: no jump and no dead stop.
        const p = action.progress;
        if (action.phase === 'recover' && p > SLIDE.up) break;
        let s: number;
        if (action.phase === 'windup') s = player.speed + clamp(action.speed - player.speed, -SLIDE.push * dt, SLIDE.push * dt);
        else if (action.phase === 'active') s = action.speed * lerp(1, this.cfg.slideCarry, p) * (1 - SLIDE.loses * p);
        else s = action.speed * this.cfg.slideCarry * (1 - SLIDE.loses) * (1 - 0.75 * (p / SLIDE.up));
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
    const baseProfile = speedProfile(attrs, this.cfg);
    const burst = traitOf(player.playStyle).sprint * this.perks.sprint(player);
    const profile = burst === 1 ? baseProfile : { ...baseProfile, sprint: baseProfile.sprint * burst };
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
    // Out of his reach the ball does not slow him down: he runs for it.
    const chasing = hasBall && this.ball !== null && Math.hypot(this.ball.position.x - player.position.x, this.ball.position.z - player.position.z) > GameplayConfig.dribble.reach;
    if (hasBall && !chasing && !cmd.precise) speed *= cmd.speedTier === 'sprint' ? this.cfg.sprintDribbleFactor : this.cfg.dribbleSpeedFactor;
    // A kick on the run: how far off his line it goes, and whether it goes back where he came from (0 to 1).
    const kicking = action.kind === 'kick' && player.speed > this.stride.runFrom;
    const kickOff = kicking ? wrapAngle(headingOf(action.dirX, action.dirZ) - headingOf(player.velocity.x, player.velocity.z)) : 0;
    const backward = smoothstep(1.3, 2.5, Math.abs(kickOff));
    // Getting up from a slide: the first steps of a run.
    if (action.kind === 'slide') speed *= 0.35 + 0.65 * smoothstep(SLIDE.up, 1, action.progress);
    if (action.kind === 'kick') speed *= kicking ? lerp(this.stride.keep[action.kickKind ?? 'pass'], this.stride.back, backward) : this.stride.back;

    // He runs fastest the way he is facing: sideways and backward are slower, so a sharp
    // change of direction costs speed until the body has turned (a jockeying defender and
    // a keeper move to their own rules; a dribbler is allowed to turn with the ball).
    if (magnitude > 1e-4 && !cmd.precise && !player.isGoalkeeper && !kicking) {
      const off = wrapAngle(headingOf(cmd.move.x, cmd.move.z) - player.facing);
      const factor = directionalSpeedFactor(off, this.cfg);
      speed *= hasBall ? Math.max(factor, 0.8) : factor;
    }

    if (magnitude > 1e-4) this.desired.copy(cmd.move).scale(speed / Math.max(magnitude, 1));
    else this.desired.set(0, 0);

    const sprinting = cmd.speedTier === 'sprint' && magnitude > 0.3 && !cmd.precise;
    this.params.acceleration = this.cfg.accelerationBase + this.cfg.accelerationPace * attrs.pace01;
    // A cut or a stop sheds speed sideways: agile players change direction sharper.
    this.params.braking = this.cfg.braking * lerp(this.cfg.brakingAgilityMin, this.cfg.brakingAgilityMax, attrs.agility01);
    this.params.turnRate = turnRate;
    if (kicking) {
      this.params.acceleration = lerp(this.stride.grip, this.params.acceleration, backward);
      this.params.braking = lerp(this.stride.grip, this.params.braking, backward);
    }
    player.move(this.desired, this.params as MovementParams, dt, sprinting);

    // Stamina.
    const sta = attrs.stamina01;
    if (sprinting && player.speed > profile.jog * 0.9) {
      this.drain(player, 1, dt);
    } else {
      const rest = player.speed < 1 ? this.staminaCfg.restRecoverMultiplier : 1;
      player.recoverStamina((this.staminaCfg.recoverBase + this.staminaCfg.recoverStamina * sta) * rest * dt);
    }

    // Facing. With the ball, the body turns toward the input quickly so the ball follows.
    if (hasBall && action.kind === 'none' && magnitude > 0.1 && !cmd.hasFaceTarget) {
      player.turnToward(headingOf(cmd.move.x, cmd.move.z), turnRate * this.ownerTurnBoost, dt);
    } else if (action.kind === 'kick') {
      if (action.kickKind !== 'sideVolley') {
        const aim = headingOf(action.dirX, action.dirZ);
        // Open as far as the run lets him; further round already, he stays as he is instead of turning back from it.
        const run = aim - kickOff;
        const turned = clamp(wrapAngle(player.facing - run), Math.min(0, kickOff), Math.max(0, kickOff));
        const open = Math.max(this.stride.open, Math.abs(turned));
        player.turnToward(kicking && backward < 0.5 ? run + clamp(kickOff, -open, open) : aim, turnRate * 2.5, dt);
      }
    } else if (cmd.hasFaceTarget) {
      const fx = cmd.faceTarget.x - player.position.x;
      const fz = cmd.faceTarget.z - player.position.z;
      if (fx * fx + fz * fz > 0.01) {
        // Looking at something is for walking pace; at a run the body faces where it is going
        // (a jockeying defender and a keeper keep their eyes on the ball).
        const look = headingOf(fx, fz);
        const free = cmd.precise || player.isGoalkeeper || player.speed < 0.35;
        const heading = free ? look : bodyHeading(look, headingOf(player.velocity.x, player.velocity.z), player.speed, this.cfg);
        player.turnToward(heading, turnRate, dt);
      }
    } else {
      player.faceMovement(turnRate, dt);
    }
  }

  /** Body motion of skill moves; the dribbling system moves the ball accordingly. */
  /** What running flat out takes out of him, `times` over. */
  private drain(player: Player, times: number, dt: number): void {
    player.consumeStamina(times * this.staminaCfg.sprintDrainBase * (1.3 - 0.6 * player.attributes.stamina01) * this.perks.drain(player) * dt);
  }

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
        const speed = burstSpeed(player, this.cfg, this.skills, this.staminaCfg);
        this.params.acceleration = (this.cfg.accelerationBase + this.cfg.accelerationPace * attrs.pace01) * 1.6;
        this.params.braking = this.cfg.braking;
        this.params.turnRate = turnRate;
        this.desired.set(a.dirX * speed, a.dirZ * speed);
        player.move(this.desired, this.params as MovementParams, dt, true);
        player.turnToward(heading, turnRate * 2, dt);
        this.drain(player, this.skills.burstDrain, dt);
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
      case 'elastico': {
        // A small dip the wrong way while the outside of the foot pushes, then away hard.
        const out = p < 0.35;
        const s = out ? -1.2 : this.skills.elasticoSpeed * (1 - 0.4 * (p - 0.35));
        player.drive(a.dirX * s, a.dirZ * s, dt);
        return;
      }
      case 'roulette': {
        // A full turn over the ball while sliding sideways round it.
        const s = a.phase === 'active' ? this.skills.rouletteSpeed : 0.8;
        player.drive(a.dirX * s, a.dirZ * s, dt);
        if (a.phase === 'active') {
          // The way round is fixed on the first step (the side he slides to: + = his right =
          // heading increasing); recomputing it from the turning body would flip it halfway.
          if (p * this.skills.roulette.active <= dt + 1e-9 || this.spin[player.id] === 0) {
            this.spin[player.id] = -Math.sin(player.facing) * a.dirX + Math.cos(player.facing) * a.dirZ >= 0 ? 1 : -1;
          }
          const step = ((Math.PI * 2) / this.skills.roulette.active) * dt;
          player.turnToward(player.facing + this.spin[player.id]! * step, step / Math.max(dt, 1e-6), dt);
        }
        return;
      }
      case 'bodyFeint': {
        // A sway toward the feint side and straight back (no net sideways movement), while
        // the run forward eases off.
        const sway = a.phase === 'active' ? 1.8 * Math.sin(Math.PI * 2 * p) : 0;
        const fx = Math.cos(player.facing);
        const fz = Math.sin(player.facing);
        const forward = Math.max(0, player.velocity.x * fx + player.velocity.z * fz) * Math.exp(-2.5 * dt);
        player.drive(fx * forward + a.dirX * sway, fz * forward + a.dirZ * sway, dt);
        return;
      }
      case 'rainbow':
      case 'sombrero':
      case 'nutmeg': {
        if (a.phase === 'windup') {
          const decay = Math.exp(-4 * dt);
          player.drive(player.velocity.x * decay, player.velocity.z * decay, dt);
          // Square up to the flick (after a drag-back he is still half turned away).
          if (a.skillMove !== 'nutmeg') player.turnToward(heading, turnRate * 3.5, dt);
          return;
        }
        // Run to where the ball will come down (or be, if it is rolling), easing in so he
        // meets it rather than overtaking it; round the defender's shoulder first for a
        // nutmeg or a sombrero.
        let tx = player.position.x + a.dirX * 4;
        let tz = player.position.z + a.dirZ * 4;
        const b = this.ball;
        if (b) {
          const g = PhysicsConfig.gravity;
          const h = Math.max(0, b.position.y - PhysicsConfig.ball.radius);
          const t = b.position.y > PhysicsConfig.ball.radius + 0.05 ? (b.velocity.y + Math.sqrt(b.velocity.y * b.velocity.y + 2 * g * h)) / g : 0.35;
          tx = b.position.x + b.velocity.x * (t + 0.1);
          tz = b.position.z + b.velocity.z * (t + 0.1);
        }
        const elapsed = p * this.skills[a.skillMove].active;
        if (a.skillMove !== 'rainbow' && elapsed < 0.35) {
          const side = player.id % 2 === 0 ? 1 : -1;
          tx += -a.dirZ * 1.1 * side;
          tz += a.dirX * 1.1 * side;
        }
        const dx = tx - player.position.x;
        const dz = tz - player.position.z;
        const d = Math.hypot(dx, dz) || 1;
        const speed = Math.min(profile.sprint * (a.skillMove === 'nutmeg' ? 1.05 : 0.95), 1 + 3 * d);
        this.steerTo(player, (dx / d) * speed, (dz / d) * speed, attrs, dt, turnRate, true);
        player.turnToward(headingOf(dx, dz), turnRate * 2, dt);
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
  private separate(players: readonly Player[], anchoredId: PlayerId | null): void {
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
        const overlap = minDist - d;
        const pushA = a.id === anchoredId ? 0 : b.id === anchoredId ? overlap : overlap / 2;
        const pushB = overlap - pushA;
        a.displace(-nx * pushA, -nz * pushA);
        b.displace(nx * pushB, nz * pushB);
      }
    }
  }
}
