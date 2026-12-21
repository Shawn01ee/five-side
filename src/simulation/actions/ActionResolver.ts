import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { Player } from '../../domain/entities/Player';
import { clamp, headingOf } from '../../domain/math/Vec';
import type { KickKind, MatchSnapshot } from '../../domain/models/MatchSnapshot';
import type { ActionIntent, PlayerCommand } from '../../domain/models/PlayerCommand';
import type { AerialKind, AerialShotKind, PlayerId } from '../../domain/models/Types';
import { speedProfile } from '../movement/MovementSystem';
import type { SimulationWorld } from '../SimulationWorld';
import type { DribblingSystem } from './DribblingSystem';
import type { PassingSystem } from './PassingSystem';
import type { ShootingSystem } from './ShootingSystem';

/** Reach from the player's centre within which a strike connects with the ball. */
const KICK_REACH = 1.15;
const KICK_MAX_HEIGHT = 0.95;

/** A volley or a header, from the ball's height (null: an ordinary ground kick). */
export const aerialKindAt = (y: number, cfg = GameplayConfig.aerial): AerialKind | null => (y <= cfg.minHeight ? null : y <= cfg.volleyMaxHeight ? 'volley' : y <= cfg.headerMaxHeight ? 'header' : null);

/**
 * Turns validated intents into actions and releases the ball at the strike event.
 *
 * Resolution order is deterministic: the ball owner's intent first, then everyone else
 * by ascending id. Controllers only request; this resolver decides what is legal.
 */
export class ActionResolver {
  private readonly strikes: PlayerId[] = [];

  constructor(
    private readonly world: SimulationWorld,
    private readonly passing: PassingSystem,
    private readonly shooting: ShootingSystem,
    private readonly dribbling: DribblingSystem,
    private readonly tuning = GameplayConfig,
  ) {}

  applyIntents(commands: readonly PlayerCommand[], time: number): void {
    const ownerId = this.world.possession.ownerId;
    if (ownerId !== null) {
      const cmd = commands[ownerId];
      if (cmd?.action) this.apply(this.world.player(ownerId), cmd.action, time);
    }
    for (const player of this.world.players) {
      if (player.id === ownerId) continue;
      const cmd = commands[player.id];
      if (cmd?.action) this.apply(player, cmd.action, time);
    }
  }

  /** Advances every action timer. Returns ids of players whose kick connected this step. */
  updateActions(dt: number, snapshot: MatchSnapshot, time: number): readonly PlayerId[] {
    this.strikes.length = 0;
    for (const player of this.world.players) {
      const event = player.updateAction(dt);
      if (event === 'strike' && this.strike(player, snapshot, time)) this.strikes.push(player.id);
    }
    return this.strikes;
  }

  private apply(player: Player, intent: ActionIntent, time: number): void {
    if (intent.kind === 'skill') {
      this.startSkill(player, intent, time);
      return;
    }
    if (!player.canStartAction()) return;
    const { possession, ball } = this.world;
    switch (intent.kind) {
      case 'pass':
      case 'shoot': {
        const owns = possession.isOwner(player.id);
        const loose = possession.state === 'free' || possession.state === 'pass' || possession.state === 'shot';
        // An overhead kick is a deliberate attempt: only on a ball dropping right over him, nobody close.
        if (intent.kind === 'shoot' && intent.overhead) {
          const cfg = this.tuning.aerial.overhead;
          if (!owns && loose && possession.canTouch(player.id, time) && this.canKickOverhead(player, cfg.windup)) {
            player.startKick(intent, 'overhead', Math.cos(player.facing), Math.sin(player.facing), cfg.windup, cfg.followThrough);
          }
          return;
        }
        // A ball in the air is struck at once (volley or header); one out of reach is not worth a swing.
        const air = this.tuning.aerial;
        const aerial = owns ? null : aerialKindAt(ball.position.y, air);
        const p = this.tuning.passing;
        const s = this.tuning.shooting;
        const windup = aerial ? air.windup : intent.kind === 'shoot' ? s.windup : p.windup;
        // First-time kicks on a loose ball: within reach now, or arriving to meet the swing.
        if (!owns && !(loose && possession.canTouch(player.id, time) && this.meetsStrike(player, windup))) return;
        if (!owns && ball.position.y > air.headerMaxHeight) return;
        let dirX: number;
        let dirZ: number;
        let kickKind: KickKind;
        if (intent.kind === 'shoot') {
          const goalX = this.world.attackDirection(player.side) * this.world.pitch.halfLength;
          dirX = goalX - ball.position.x;
          dirZ = (intent.aim ? Math.sign(intent.aim.z) * 1.0 : 0) - ball.position.z;
          if (aerial && this.isSideVolley(player, goalX)) kickKind = 'sideVolley';
          else kickKind = aerial === 'header' ? 'header' : intent.style === 'chip' ? 'chip' : 'shot';
          const follow = aerial ? air.followThrough : s.followThrough;
          if (player.startKick(intent, kickKind, dirX, dirZ, windup, follow) && intent.style !== 'normal') {
            this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: intent.style });
          }
        } else {
          dirX = intent.aim ? intent.aim.x : Math.cos(player.facing);
          dirZ = intent.aim ? intent.aim.z : Math.sin(player.facing);
          const lofted = intent.style === 'lofted' || intent.style === 'loftedThrough';
          kickKind = possession.state === 'gkHeld' ? 'throw' : aerial === 'header' ? 'header' : lofted ? 'lofted' : 'pass';
          if (player.startKick(intent, kickKind, dirX, dirZ, windup, aerial ? air.followThrough : p.followThrough)) {
            const events = this.world.events;
            if (intent.andRun) events.publish('TechniqueUsed', { playerId: player.id, technique: 'passAndRun' });
            else if (intent.style === 'driven' || intent.style === 'loftedThrough') {
              events.publish('TechniqueUsed', { playerId: player.id, technique: intent.style });
            }
          }
        }
        return;
      }
      case 'tackle': {
        if (possession.isOwner(player.id)) return;
        const slide = intent.style === 'slide';
        const t = slide ? this.tuning.tackle.slide : this.tuning.tackle.standing;
        // Lunge toward the ball if it is roughly ahead, otherwise along the facing.
        let dx = ball.position.x - player.position.x;
        let dz = ball.position.z - player.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.1 || d > 4) {
          dx = Math.cos(player.facing);
          dz = Math.sin(player.facing);
        }
        player.startTackle(slide, dx, dz, t.lungeSpeed, { windup: t.windup, active: t.active, recover: t.recover });
        return;
      }
      case 'dive': {
        if (!player.isGoalkeeper) return;
        const g = this.tuning.goalkeeper;
        const dx = intent.target.x - player.position.x;
        const dz = intent.target.z - player.position.z;
        const dist = Math.hypot(dx, dz);
        const maxSpeed = g.diveSpeedBase + g.diveSpeedReflex * player.attributes.reflexes01;
        const speed = clamp((dist - g.handReach * 0.6) / g.diveActive, 0.5, maxSpeed);
        player.startDive(dx, dz, speed, intent.height, { windup: g.diveWindup, active: g.diveActive, recover: g.diveRecover });
        return;
      }
    }
  }

  /**
   * A loose ball is worth a swing if it is within reach now (and still will be at the
   * strike), or if it is coming in fast enough to be met by it: a one-touch pass or a
   * first-time shot timed to the ball's arrival.
   */
  private meetsStrike(player: Player, windup: number): boolean {
    const { ball } = this.world;
    const dx = ball.position.x - player.position.x;
    const dz = ball.position.z - player.position.z;
    const ax = dx + (ball.velocity.x - player.velocity.x) * windup;
    const az = dz + (ball.velocity.z - player.velocity.z) * windup;
    const atStrike = Math.hypot(ax, az);
    return atStrike < this.tuning.oneTouch.strikeDistance || (Math.hypot(dx, dz) < KICK_REACH + 0.2 && atStrike < KICK_REACH);
  }

  /**
   * Skill moves need close control of the ball. A fake shot may also interrupt the
   * player's own shot during its backswing (shoot, then pass quickly).
   */
  private startSkill(player: Player, intent: Extract<ActionIntent, { kind: 'skill' }>, time: number): void {
    const { possession } = this.world;
    const a = player.action;
    if (intent.move === 'fakeShot' && a.kind === 'kick' && a.phase === 'windup' && (a.kickKind === 'shot' || a.kickKind === 'chip')) {
      player.cancelAction();
    }
    if (!player.canStartAction() || !possession.isOwner(player.id) || possession.state !== 'controlled') return;
    const skills = this.tuning.skills;
    let dx = intent.dir.x;
    let dz = intent.dir.z;
    if (Math.hypot(dx, dz) < 1e-3) {
      // No direction given: step-overs keep facing, cuts go to the player's right.
      dx = intent.move === 'stepOver' ? Math.cos(player.facing) : -Math.sin(player.facing);
      dz = intent.move === 'stepOver' ? Math.sin(player.facing) : Math.cos(player.facing);
    }
    if (!player.startSkill(intent.move, dx, dz, skills[intent.move])) return;
    if (intent.move === 'burst') {
      // Struck faster than he can run, so it leads him all the way and he chases it down.
      const len = Math.hypot(dx, dz) || 1;
      const along = Math.max(0, (player.velocity.x * dx + player.velocity.z * dz) / len);
      const top = speedProfile(player.attributes, this.tuning.movement).sprint * skills.burstSpeedFactor;
      this.dribbling.knockOn(player, dx, dz, Math.max(top * skills.burstBallFactor, along + 3.5), skills.burstFree, time);
      player.consumeStamina(skills.burstStamina);
    }
    this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: intent.move });
  }

  private isSideVolley(player: Player, goalX: number): boolean {
    const { ball } = this.world;
    const { minHeight, sideVolley } = this.tuning.aerial;
    if (ball.position.y <= minHeight || ball.position.y > sideVolley.maxHeight) return false;
    const fx = Math.cos(player.facing);
    const fz = Math.sin(player.facing);
    const gx = goalX - player.position.x;
    const gz = -player.position.z;
    const facingGoal = (gx * fx + gz * fz) / (Math.hypot(gx, gz) || 1);
    const ballForward = (ball.position.x - player.position.x) * fx + (ball.position.z - player.position.z) * fz;
    return facingGoal >= sideVolley.forwardCosMin && facingGoal <= sideVolley.forwardCosMax && ballForward >= -0.35;
  }

  private canKickOverhead(player: Player, untilContact: number): boolean {
    const { ball, pitch } = this.world;
    const cfg = this.tuning.aerial.overhead;
    if (player.isGoalkeeper || player.speed > cfg.maxPlayerSpeed || ball.horizontalSpeed > cfg.maxBallSpeed) return false;

    const attackDirection = this.world.attackDirection(player.side);
    const gx = attackDirection * pitch.halfLength - player.position.x;
    const gz = -player.position.z;
    const goalDistance = Math.hypot(gx, gz);
    const fx = Math.cos(player.facing);
    const fz = Math.sin(player.facing);
    if (gx * attackDirection <= 0 || goalDistance > cfg.maxGoalDistance || goalDistance < 0.1 ||
      (gx * fx + gz * fz) / goalDistance > cfg.backToGoalCos) return false;

    // Project the falling ball to the contact frame, then recheck live at the strike.
    const vy = ball.velocity.y - PhysicsConfig.gravity * untilContact;
    const height = ball.position.y + (ball.velocity.y + vy) * 0.5 * untilContact;
    const dx = ball.position.x + ball.velocity.x * untilContact - player.position.x;
    const dz = ball.position.z + ball.velocity.z * untilContact - player.position.z;
    if (height < cfg.minHeight || height > cfg.maxHeight || vy > -cfg.minFallSpeed ||
      Math.hypot(dx, dz) > cfg.reach || Math.abs(dz * fx - dx * fz) > cfg.sideReach) return false;

    return !this.world.players.some((p) => p.side !== player.side &&
      Math.hypot(p.position.x + p.velocity.x * untilContact - player.position.x,
        p.position.z + p.velocity.z * untilContact - player.position.z) < cfg.opponentClearance);
  }

  private strike(player: Player, snapshot: MatchSnapshot, time: number): boolean {
    const intent = player.action.kickIntent;
    if (!intent) return false;
    const { ball, possession } = this.world;
    const holding = possession.state === 'gkHeld' && possession.ownerId === player.id;
    if (holding) {
      // Goalkeeper distribution: roll the ball out from the hands.
      ball.placeAt(player.position.x + Math.cos(player.facing) * 0.45, player.position.z + Math.sin(player.facing) * 0.45);
    }
    const dist = Math.hypot(ball.position.x - player.position.x, ball.position.z - player.position.z);
    const owns = possession.isOwner(player.id);
    const loose = possession.state === 'free' || possession.state === 'pass' || possession.state === 'shot';
    if (!owns && !(loose && possession.canTouch(player.id, time))) return false;
    const air = this.tuning.aerial;
    if (intent.kind === 'shoot' && intent.overhead) {
      if (owns || !this.canKickOverhead(player, 0)) return false;
      this.shooting.execute(player, 'normal', intent.power, intent.aim, snapshot, time, 'overhead');
      this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: 'overhead' });
      return true;
    }

    const aerial = owns ? null : aerialKindAt(ball.position.y, air);
    const sideVolley = aerial !== null && player.action.kickKind === 'sideVolley' && ball.position.y <= air.sideVolley.maxHeight;
    const reach = sideVolley || aerial === 'volley' ? air.volleyReach : aerial === 'header' ? air.headerReach : KICK_REACH;
    if (dist > reach || (aerial === null && ball.position.y > KICK_MAX_HEIGHT) || ball.position.y > air.headerMaxHeight) return false; // whiff

    const incomingSpeed = Math.hypot(ball.velocity.x, ball.velocity.z);
    if (intent.kind === 'pass') {
      this.passing.execute(player, intent.style, intent.aim, intent.targetId, snapshot, time, aerial);
    } else {
      this.shooting.execute(player, intent.style, intent.power, intent.aim, snapshot, time, sideVolley ? 'sideVolley' : aerial);
    }
    const technique: AerialShotKind | null = sideVolley ? 'sideVolley' : aerial;
    if (technique) this.world.events.publish('TechniqueUsed', { playerId: player.id, technique });
    else if (!owns && incomingSpeed > 2.5) {
      // A moving ball played without a controlling touch: a one-touch pass or a first-time shot.
      this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: intent.kind === 'pass' ? 'oneTouch' : 'firstTime' });
    }
    // Keep the body turned toward the kick for the follow-through.
    player.turnToward(headingOf(player.action.dirX, player.action.dirZ), 0, 0);
    return true;
  }
}
