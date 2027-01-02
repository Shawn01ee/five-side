import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { Player } from '../../domain/entities/Player';
import { clamp, headingOf } from '../../domain/math/Vec';
import type { KickKind, MatchSnapshot } from '../../domain/models/MatchSnapshot';
import type { ActionIntent, PlayerCommand } from '../../domain/models/PlayerCommand';
import type { AerialKind, AerialShotKind, PlayerId } from '../../domain/models/Types';
import { burstSpeed } from '../movement/MovementSystem';
import type { SimulationWorld } from '../SimulationWorld';
import type { DribblingSystem } from './DribblingSystem';
import type { PassingSystem } from './PassingSystem';
import type { ShootingSystem } from './ShootingSystem';

/** Reach from the player's centre within which a strike connects with the ball. */
/** A strike in the air: how long until it, and where the ball is then, seen from him. */
interface Meeting {
  readonly windup: number;
  readonly kind: AerialKind;
  readonly y: number;
  readonly dx: number;
  readonly dz: number;
}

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
      else if (event === 'activeStart' && player.action.kind === 'skill') this.skillContact(player, time);
    }
    return this.strikes;
  }

  private apply(player: Player, intent: ActionIntent, time: number): void {
    if (intent.kind === 'skill') {
      this.startSkill(player, intent, time);
      return;
    }
    const { possession, ball } = this.world;
    // Shift + a kick key: the Shift press may already have begun a step-over; the rabona wins.
    if ((intent.kind === 'pass' || intent.kind === 'shoot') && intent.rabona && player.action.kind === 'skill') {
      const m = player.action.skillMove;
      if (m === 'stepOver' || m === 'bodyFeint') player.cancelAction();
    }
    if (!player.canStartAction()) return;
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
        const flying = !owns && ball.position.y > air.minHeight;
        const meeting = flying ? this.meetInTheAir(player, intent.kind === 'shoot' && this.sideOn(player)) : null;
        if (flying && (!meeting || !loose || !possession.canTouch(player.id, time))) return;
        const aerial = meeting?.kind ?? null;
        const p = this.tuning.passing;
        const s = this.tuning.shooting;
        // A rabona (only off a ball at his feet) takes longer to wrap the leg round.
        const rabona = owns && intent.rabona === true && possession.state === 'controlled';
        const windup = meeting ? meeting.windup : rabona ? this.tuning.skills.rabonaWindup : intent.kind === 'shoot' ? s.windup : p.windup;
        // First-time kicks on a loose ball: within reach now, or arriving to meet the swing.
        if (!owns && !meeting && !(loose && possession.canTouch(player.id, time) && this.meetsStrike(player, windup))) return;
        let dirX: number;
        let dirZ: number;
        let kickKind: KickKind;
        if (intent.kind === 'shoot') {
          const goalX = this.world.attackDirection(player.side) * this.world.pitch.halfLength;
          dirX = goalX - ball.position.x;
          dirZ = (intent.aim ? Math.sign(intent.aim.z) * 1.0 : 0) - ball.position.z;
          if (meeting?.kind === 'volley' && this.isSideVolley(player, meeting)) kickKind = 'sideVolley';
          else kickKind = aerial === 'header' ? 'header' : intent.style === 'chip' ? 'chip' : 'shot';
          const follow = aerial ? air.followThrough : s.followThrough;
          if (player.startKick(intent, kickKind, dirX, dirZ, windup, follow, rabona)) {
            if (rabona) this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: 'rabona' });
            else if (intent.style !== 'normal') this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: intent.style });
          }
        } else {
          // He opens up to the man he gives it to, not to the arrow that picked him.
          const mate = intent.targetId !== null ? this.world.player(intent.targetId) : null;
          dirX = mate ? mate.position.x + mate.velocity.x * 0.35 - ball.position.x : intent.aim ? intent.aim.x : Math.cos(player.facing);
          dirZ = mate ? mate.position.z + mate.velocity.z * 0.35 - ball.position.z : intent.aim ? intent.aim.z : Math.sin(player.facing);
          const lofted = intent.style === 'lofted' || intent.style === 'loftedThrough';
          const inHands = owns && possession.state === 'gkHeld';
          // Out of the hands: rolled out along the ground, or dropped on to the foot and kicked long.
          kickKind = inHands && !lofted ? 'throw' : aerial === 'header' ? 'header' : lofted ? 'lofted' : 'pass';
          const gk = this.tuning.goalkeeper;
          if (player.startKick(intent, kickKind, dirX, dirZ, inHands ? gk.releaseWindup : windup, aerial ? air.followThrough : inHands ? gk.releaseFollowThrough : p.followThrough, rabona)) {
            const events = this.world.events;
            if (rabona) events.publish('TechniqueUsed', { playerId: player.id, technique: 'rabona' });
            else if (intent.andRun) events.publish('TechniqueUsed', { playerId: player.id, technique: 'passAndRun' });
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
        const pace = slide ? clamp(player.speed + 0.3, this.tuning.tackle.slide.slowest, t.lungeSpeed) : t.lungeSpeed;
        player.startTackle(slide, dx, dz, pace, { windup: t.windup, active: t.active, recover: t.recover });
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
   * When and where he can get head or foot to a ball in the air. He waits for it while it is still coming
   * (null), and starts so that the strike falls together with the ball: a body needs its time to get there.
   */
  private meetInTheAir(player: Player, sideOn: boolean): Meeting | null {
    const { ball } = this.world;
    const air = this.tuning.aerial;
    const rx = ball.position.x - player.position.x;
    const rz = ball.position.z - player.position.z;
    const vx = ball.velocity.x - player.velocity.x;
    const vz = ball.velocity.z - player.velocity.z;
    let best: Meeting | null = null;
    let spare = Infinity;
    for (let t: number = air.windup; t <= air.prepare + 1e-6; t += 1 / 120) {
      const y = ball.position.y + ball.velocity.y * t - 0.5 * PhysicsConfig.gravity * t * t;
      // Side-on to the goal a leg gets up to where he would otherwise need his head.
      const kind = sideOn && y > air.minHeight && y <= air.sideVolley.maxHeight ? 'volley' : aerialKindAt(y, air);
      if (!kind) continue;
      const dx = rx + vx * t;
      const dz = rz + vz * t;
      const d = Math.hypot(dx, dz);
      const over = d - (kind === 'header' ? air.headerAt : air.volleyAt);
      // Hanging there it is struck at once; he only waits for a ball that is really coming.
      if (over >= spare - 0.012) continue;
      spare = over;
      best = d <= (kind === 'header' ? air.headerReach : air.volleyReach) ? { windup: t, kind, y, dx, dz } : null;
      if (over <= 0) return best;
      // A good deal nearer a moment later: there is time.
      if (t > air.prepare - 1 / 120 && dx * vx + dz * vz < -d) return null;
    }
    return best;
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
    if (intent.move === 'rabona') return; // a way of kicking, not a move of its own
    // A follow-up turns the move just started into the trick that grows out of it.
    if (intent.from && a.kind === 'skill' && a.skillMove === intent.from) player.cancelAction();
    if (!player.canStartAction() || !possession.isOwner(player.id) || possession.state !== 'controlled') return;
    const skills = this.tuning.skills;
    const fx = Math.cos(player.facing);
    const fz = Math.sin(player.facing);
    let dx = intent.dir.x;
    let dz = intent.dir.z;
    let move = intent.move;
    if (Math.hypot(dx, dz) < 1e-3) {
      // No direction given: step-overs, flicks and the nutmeg keep facing; cuts and spins
      // go away from the nearest opponent (to the right when nobody is near).
      const ahead = move === 'stepOver' || move === 'burst' || move === 'rainbow';
      const away = ahead ? 1 : this.awaySide(player);
      dx = ahead ? fx : -fz * away;
      dz = ahead ? fz : fx * away;
    }
    // The same input means something else with an opponent right in front of him (in the
    // direction of the move: a flick after a drag-back may not be the way he faces yet).
    const blocker = this.opponentAhead(player, Math.max(skills.nutmegReach, skills.sombreroReach), dx, dz);
    const gap = blocker ? Math.hypot(blocker.position.x - player.position.x, blocker.position.z - player.position.z) : Infinity;
    if (move === 'burst' && gap < skills.nutmegReach) move = 'nutmeg';
    else if (move === 'rainbow' && gap < skills.sombreroReach) move = 'sombrero';
    if (move === 'roulette') {
      // Slide round the ball the way asked (after a drag-back the body may already have
      // turned, so the pressed direction itself, not "his side"); else away from the nearest
      // opponent.
      if (Math.hypot(intent.dir.x, intent.dir.z) > 0.1) {
        dx = intent.dir.x;
        dz = intent.dir.z;
      } else {
        const side = this.awaySide(player);
        dx = -fz * side;
        dz = fx * side;
      }
    }
    if (!player.startSkill(move, dx, dz, skills[move])) return;
    const len = Math.hypot(dx, dz) || 1;
    const along = Math.max(0, (player.velocity.x * dx + player.velocity.z * dz) / len);
    const top = burstSpeed(player, this.tuning.movement, skills);
    if (move === 'burst') {
      // Struck faster than he can run, so it leads him all the way and he chases it down.
      this.dribbling.knockOn(player, dx, dz, Math.max(top * skills.burstBallFactor, along + skills.burstBallGain), skills.burstFree, time);
      player.consumeStamina(skills.burstStamina);
    } else if (move === 'nutmeg' && blocker) {
      // Through his legs: firm enough to run past him, and he cannot get a foot to it if he
      // is caught flat (more often against a poor defender, or one still coming forward).
      const toX = blocker.position.x - player.position.x;
      const toZ = blocker.position.z - player.position.z;
      this.dribbling.knockOn(player, toX, toZ, Math.max(skills.nutmegSpeed, along + 2.5), skills.burstFree, time);
      const closing = -(blocker.velocity.x * toX + blocker.velocity.z * toZ) / (Math.hypot(toX, toZ) || 1);
      const odds = clamp(0.5 + 0.35 * player.attributes.dribbling01 - 0.4 * blocker.attributes.defending01 + 0.08 * Math.max(0, closing), 0.15, 0.9);
      if (this.world.rng.chance(odds)) this.world.possession.ignorePlayer(blocker.id, time + skills.nutmegIgnore);
      player.consumeStamina(skills.trickStamina);
    } else if (move !== 'stepOver' && move !== 'fakeShot' && move !== 'dragBack' && move !== 'sideStep') {
      player.consumeStamina(skills.trickStamina);
    }
    this.world.events.publish('TechniqueUsed', { playerId: player.id, technique: move });
  }

  /** The moment a flick leaves the foot (end of its wind-up): the ball is lifted. */
  private skillContact(player: Player, time: number): void {
    const a = player.action;
    if (a.skillMove !== 'rainbow' && a.skillMove !== 'sombrero') return;
    if (!this.world.possession.isOwner(player.id) || this.world.possession.state !== 'controlled') return;
    const skills = this.tuning.skills;
    const rainbow = a.skillMove === 'rainbow';
    const along = Math.max(0, player.velocity.x * a.dirX + player.velocity.z * a.dirZ);
    let speed = (rainbow ? skills.rainbowSpeed : skills.sombreroSpeed) + 0.5 * along;
    if (!rainbow) {
      // Paced so the ball peaks right over the defender's head, wherever he stands.
      const blocker = this.opponentAhead(player, skills.sombreroReach + 0.6, a.dirX, a.dirZ);
      if (blocker) {
        const { ball } = this.world;
        const gap = (blocker.position.x - ball.position.x) * a.dirX + (blocker.position.z - ball.position.z) * a.dirZ;
        speed = clamp(gap / (skills.sombreroLift / PhysicsConfig.gravity), 2, 4.5);
      }
    }
    this.dribbling.knockOn(player, a.dirX, a.dirZ, speed, skills.burstFree, time, rainbow ? skills.rainbowLift : skills.sombreroLift);
  }

  /** The nearest opponent standing in front of the player (along dirX, dirZ) within `reach`, if any. */
  private opponentAhead(player: Player, reach: number, dirX: number, dirZ: number): Player | null {
    const len = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / len;
    const fz = dirZ / len;
    let best: Player | null = null;
    let bestD = reach;
    for (const o of this.world.players) {
      if (o.side === player.side) continue;
      const kind = o.action.kind;
      if (kind === 'slide' || kind === 'dive' || kind === 'stumble') continue;
      const dx = o.position.x - player.position.x;
      const dz = o.position.z - player.position.z;
      const d = Math.hypot(dx, dz);
      if (d < bestD && (dx * fx + dz * fz) > 0.8 * d) {
        best = o;
        bestD = d;
      }
    }
    return best;
  }

  /** +1 when the nearest opponent is on the player's left (so he goes right), else -1. */
  private awaySide(player: Player): 1 | -1 {
    let best = Infinity;
    let side: 1 | -1 = 1;
    for (const o of this.world.players) {
      if (o.side === player.side) continue;
      const dx = o.position.x - player.position.x;
      const dz = o.position.z - player.position.z;
      const d = Math.hypot(dx, dz);
      if (d < best) {
        best = d;
        // Right of the body is (-sin, cos); positive = the opponent is on the right.
        side = -Math.sin(player.facing) * dx + Math.cos(player.facing) * dz > 0 ? -1 : 1;
      }
    }
    return side;
  }

  /** His shoulder points at the goal, more or less: the way to hit a side volley. */
  private sideOn(player: Player): boolean {
    const { forwardCosMin, forwardCosMax } = this.tuning.aerial.sideVolley;
    const gx = this.world.attackDirection(player.side) * this.world.pitch.halfLength - player.position.x;
    const gz = -player.position.z;
    const facingGoal = (gx * Math.cos(player.facing) + gz * Math.sin(player.facing)) / (Math.hypot(gx, gz) || 1);
    return facingGoal >= forwardCosMin && facingGoal <= forwardCosMax;
  }

  private isSideVolley(player: Player, at: Meeting): boolean {
    return this.sideOn(player) && at.y <= this.tuning.aerial.sideVolley.maxHeight && at.dx * Math.cos(player.facing) + at.dz * Math.sin(player.facing) >= -0.35;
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

    // What he went up for is what he does, if the ball is a hand higher or lower than he thought.
    const aerial: AerialKind | null = owns || ball.position.y <= air.minHeight || ball.position.y > air.headerMaxHeight + 0.1 ? null : player.action.kickKind === 'header' ? 'header' : 'volley';
    const sideVolley = aerial !== null && player.action.kickKind === 'sideVolley' && ball.position.y <= air.sideVolley.maxHeight;
    const reach = sideVolley || aerial === 'volley' ? air.volleyReach : aerial === 'header' ? air.headerReach : KICK_REACH;
    // In the air he had to judge it beforehand: a hand's breadth is forgiven.
    if (dist > reach + (aerial ? 0.08 : 0) || (aerial === null && ball.position.y > KICK_MAX_HEIGHT) || ball.position.y > air.headerMaxHeight) return false; // whiff

    const incomingSpeed = Math.hypot(ball.velocity.x, ball.velocity.z);
    if (intent.kind === 'pass') {
      this.passing.execute(player, intent.style, intent.aim, intent.targetId, snapshot, time, aerial, intent.power ?? null);
    } else {
      this.shooting.execute(player, intent.style, intent.power, intent.aim, snapshot, time, sideVolley ? 'sideVolley' : aerial, intent.spot ?? null);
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
