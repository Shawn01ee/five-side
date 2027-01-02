import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp } from '../../domain/math/Vec';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { SimulationWorld } from '../SimulationWorld';
import type { DribblingSystem } from './DribblingSystem';
import { keeperHoldPoint } from './KeeperHold';

/**
 * Receptions and physical interceptions of a ball nobody controls (loose, passed or
 * shot), plus opponents stepping into a dribbled ball.
 *
 * First-touch quality depends on incoming speed, body orientation, dribbling skill and
 * pressure. A ball that arrives too fast deflects instead of being controlled.
 */
export class BallControlSystem {
  private readonly v = new Vec3();
  private readonly contenders: Player[] = [];
  private readonly hold = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly world: SimulationWorld,
    private readonly dribbling: DribblingSystem,
    private readonly cfg = GameplayConfig.reception,
  ) {}

  /** Loose / passed / shot ball: find who meets it first. */
  updateLooseBall(commands: readonly PlayerCommand[], time: number): void {
    const { ball, possession, players } = this.world;
    const by = ball.position.y;
    if (by > PhysicsConfig.player.height + 0.25) return;

    this.contenders.length = 0;
    let best: Player | null = null;
    let bestScore = Infinity;
    for (const p of players) {
      if (!possession.canTouch(p.id, time)) continue;
      const kind = p.action.kind;
      if (kind === 'dive' || kind === 'stumble' || kind === 'slide') continue;
      // He is swinging at it (a first-time kick, a volley, a header): not receiving it.
      if (kind === 'kick' && p.action.phase === 'windup') continue;
      const dx = ball.position.x - p.position.x;
      const dz = ball.position.z - p.position.z;
      const d = Math.hypot(dx, dz);
      const intended = possession.intendedReceiverId === p.id;
      // A ball already travelling away from a player is past him: a defender beside the
      // passer cannot pluck a pass (or shot) off the kicker's foot.
      if (d > 0.05 && this.movingAway(p, dx, dz, d)) continue;
      const aerial = by > this.cfg.maxReceiveHeight;
      if (!aerial || by <= this.cfg.maxAerialHeight) {
        // On the ground he takes what his feet reach, and no more; for a pass of his own he puts a leg out.
        let radius = aerial ? this.receiveRadius(p) * this.cfg.aerialRadiusFactor + (intended ? 0.15 : 0) : intended ? this.cfg.stretch : GameplayConfig.dribble.reach;
        // A shot struck by the other side: he blocks it with his body or a leg in the line, not from a metre away.
        if (possession.state === 'shot' && p.side !== possession.lastTouchSide && !p.isGoalkeeper) {
          radius = Math.min(radius, this.cfg.shotBlockRadius + this.cfg.shotBlockDefending * p.attributes.defending01);
        }
        if (d < radius) {
          this.contenders.push(p);
          const hurried = intended && d < GameplayConfig.dribble.reach && this.crowded(p);
          if (!aerial && possession.state !== 'shot' && !hurried && this.stillComing(p, dx, dz, d)) continue;
          const score = d - (intended ? 0.25 : 0);
          if (score < bestScore) {
            bestScore = score;
            best = p;
          }
        }
      } else if (d < PhysicsConfig.player.radius + ball.radius + 0.05) {
        this.bodyDeflect(p, time);
        return;
      }
    }
    if (!best) return;

    // Opponents both at the ball: a contest decided by proximity and skill.
    const rival = this.contenders.find((c) => c.side !== best!.side);
    if (rival) best = this.resolveContest(best, rival);
    if (by > this.cfg.maxReceiveHeight) this.receiveAerial(best, commands[best.id], time);
    else this.receive(best, commands[best.id], time);
  }

  /**
   * Chest or head control of a ball in the air (a lob, a looping cross): cushioned so that
   * it drops in front of him and he keeps it, if it is not too hot to handle.
   */
  private receiveAerial(p: Player, cmd: PlayerCommand | undefined, time: number): void {
    const { ball, possession, rng } = this.world;
    const rel = Math.hypot(ball.velocity.x - p.velocity.x, ball.velocity.z - p.velocity.z) + Math.abs(ball.velocity.y) * 0.4;
    const skill = p.attributes.firstTouch01;
    const controllable = (this.cfg.controllableSpeedBase + this.cfg.controllableSpeedFirstTouch * skill) * this.cfg.aerialControllableFactor;
    if (rel > controllable) {
      this.deflect(p, 0.5, time);
      return;
    }
    if (this.mayHandle(p)) {
      this.takeInHands(p, rel, time);
      return;
    }
    let dirX = Math.cos(p.facing);
    let dirZ = Math.sin(p.facing);
    const wish = cmd && cmd.touchDir.length() > 0.1 ? cmd.touchDir : cmd?.move;
    const len = wish ? wish.length() : 0;
    if (wish && len > 0.1) {
      dirX = wish.x / len;
      dirZ = wish.z / len;
    }
    const pressure = this.underPressure(p) ? 0.2 * p.attributes.pressureFactor : 0;
    const quality = clamp(skill - pressure - rel / (controllable * 4), 0, 1);
    const error = (1 - quality) * 0.5 * rng.gaussian();
    const ex = dirX * Math.cos(error) - dirZ * Math.sin(error);
    const ez = dirX * Math.sin(error) + dirZ * Math.cos(error);
    // It drops onto a spot just in front of his feet (a poor touch lets it run on), timed
    // from its height, instead of drifting wherever it was heading.
    const ahead = 0.4 + (1 - quality) * rel * 0.1;
    const fall = (0.4 + Math.sqrt(0.16 + 2 * 9.81 * Math.max(0.05, ball.position.y - ball.radius))) / 9.81;
    const tx = p.position.x + p.velocity.x * fall * 0.6 + ex * ahead;
    const tz = p.position.z + p.velocity.z * fall * 0.6 + ez * ahead;
    this.v.set((tx - ball.position.x) / fall, -0.4, (tz - ball.position.z) / fall);
    const hv = Math.hypot(this.v.x, this.v.z);
    if (hv > 4) this.v.set((this.v.x * 4) / hv, -0.4, (this.v.z * 4) / hv);
    ball.kick(this.v);
    possession.gainControl(p.id, p.side, time);
    this.dribbling.onGainedControl(p.id, time);
  }

  /** A dribbled ball that drifts closer to an opponent than to its owner can be taken. */
  updateContest(owner: Player, commands: readonly PlayerCommand[], time: number): void {
    const { ball, possession, players } = this.world;
    if (possession.isOwnerImmune(time) || ball.position.y > this.cfg.maxReceiveHeight) return;
    const ownerDist = Math.hypot(ball.position.x - owner.position.x, ball.position.z - owner.position.z);
    // A carried ball (within the touch envelope) can only be won with a tackle, not by standing near it.
    if (ownerDist < 0.8) return;
    for (const p of players) {
      if (p.side === owner.side || !possession.canTouch(p.id, time)) continue;
      const kind = p.action.kind;
      if (kind === 'dive' || kind === 'stumble' || kind === 'slide' || kind === 'tackle') continue;
      const d = Math.hypot(ball.position.x - p.position.x, ball.position.z - p.position.z);
      if (d < this.receiveRadius(p) * 0.85 && d < ownerDist - 0.3) {
        this.receive(p, commands[p.id], time);
        return;
      }
    }
  }

  private movingAway(p: Player, dx: number, dz: number, d: number): boolean {
    const v = this.world.ball.velocity;
    const rvx = v.x - p.velocity.x;
    const rvz = v.z - p.velocity.z;
    const speed = Math.hypot(rvx, rvz);
    if (speed < 2.5) return false;
    // (dx, dz) points from the player to the ball; positive = the ball moves further off.
    return (rvx * dx + rvz * dz) / (speed * d) > 0.2;
  }

  /** The ball is on its way to his feet and will be nearer a moment from now: he lets it come. */
  private stillComing(p: Player, dx: number, dz: number, d: number): boolean {
    if (d <= this.cfg.footReach) return false;
    const v = this.world.ball.velocity;
    const rvx = v.x - p.velocity.x;
    const rvz = v.z - p.velocity.z;
    const closing = -(rvx * dx + rvz * dz);
    const pace2 = rvx * rvx + rvz * rvz;
    // Hardly nearing him at all: he puts a foot out for it.
    return closing > 0.6 * d && closing / pace2 > 1 / 120;
  }

  /** An opponent is at the ball as well. */
  private crowded(p: Player): boolean {
    const ball = this.world.ball.position;
    return this.world.players.some((o) => o.side !== p.side && !o.sentOff && Math.hypot(o.position.x - ball.x, o.position.z - ball.z) < this.cfg.crowded);
  }

  private receiveRadius(p: Player): number {
    return this.cfg.radiusBase + this.cfg.radiusFirstTouch * p.attributes.firstTouch01;
  }

  private resolveContest(a: Player, b: Player): Player {
    const ball = this.world.ball.position;
    const weight = (p: Player): number => {
      const d = Math.hypot(ball.x - p.position.x, ball.z - p.position.z);
      const skill = 0.5 * p.attributes.dribbling01 + 0.5 * p.attributes.defending01;
      // The man it is for has set himself between the ball and whoever is at his back.
      return ((0.6 + 0.4 * skill) / (d + 0.25)) * (this.world.possession.intendedReceiverId === p.id ? this.cfg.shield : 1);
    };
    const wa = weight(a);
    const wb = weight(b);
    return this.world.rng.next() * (wa + wb) < wa ? a : b;
  }

  /**
   * A keeper in his own area takes a ball an opponent last touched with his hands, not on his
   * chest or at his feet like a field player (a teammate's pass he may not handle: futsal
   * back-pass rule).
   */
  private mayHandle(p: Player): boolean {
    const { possession, pitch } = this.world;
    return p.isGoalkeeper && possession.lastTouchSide !== null && possession.lastTouchSide !== p.side &&
      pitch.isInPenaltyArea(p.position, this.world.ownGoalSign(p.side), 0.4);
  }

  private takeInHands(p: Player, speed: number, time: number): void {
    const { ball, possession } = this.world;
    const wasShot = possession.state === 'shot';
    const caught = this.world.keeperCatch;
    caught.x = ball.position.x;
    caught.y = ball.position.y;
    caught.z = ball.position.z;
    caught.at = time;
    possession.holdByGoalkeeper(p.id, p.side, time);
    keeperHoldPoint(p, caught, time, this.hold);
    ball.holdAt(this.hold.x, this.hold.y, this.hold.z);
    if (wasShot) this.world.events.publish('ShotSaved', { goalkeeperId: p.id, caught: true, speed, diving: false });
  }

  private receive(p: Player, cmd: PlayerCommand | undefined, time: number): void {
    const { ball, possession, rng } = this.world;
    const rvx = ball.velocity.x - p.velocity.x;
    const rvz = ball.velocity.z - p.velocity.z;
    const rel = Math.hypot(rvx, rvz) + Math.abs(ball.velocity.y) * 0.4;
    const skill = p.attributes.firstTouch01;

    // Receiving with the body facing the ball is easier than on the turn.
    const ballSpeed = Math.hypot(ball.velocity.x, ball.velocity.z);
    let facingFactor = 1;
    if (ballSpeed > 1) {
      const incoming = -(Math.cos(p.facing) * ball.velocity.x + Math.sin(p.facing) * ball.velocity.z) / ballSpeed;
      facingFactor = 0.78 + 0.22 * (incoming + 1) * 0.5;
    }
    const controllable = (this.cfg.controllableSpeedBase + this.cfg.controllableSpeedFirstTouch * skill) * facingFactor;

    if (rel > controllable) {
      this.deflect(p, 0.55, time);
      return;
    }

    if (this.mayHandle(p)) {
      this.takeInHands(p, rel, time);
      return;
    }

    // Controlled first touch: cushion and push slightly toward the intended direction.
    let dirX = Math.cos(p.facing);
    let dirZ = Math.sin(p.facing);
    const wish = cmd && cmd.touchDir.length() > 0.1 ? cmd.touchDir : cmd?.move;
    const len = wish ? wish.length() : 0;
    if (wish && len > 0.1) {
      dirX = wish.x / len;
      dirZ = wish.z / len;
    }
    const pressure = this.underPressure(p) ? 0.2 * p.attributes.pressureFactor : 0;
    const quality = clamp(skill - pressure - rel / (controllable * 4), 0, 1);
    const error = (1 - quality) * 0.4 * rng.gaussian();
    const c = Math.cos(error);
    const s = Math.sin(error);
    // A chosen first-touch direction takes the ball into that space; otherwise cushion it.
    const directional = cmd !== undefined && cmd.touchDir.length() > 0.1;
    const push = (directional ? 1.5 : 0.4) + (1 - quality) * rel * 0.15;
    const ex = dirX * c - dirZ * s;
    const ez = dirX * s + dirZ * c;
    this.v.set(p.velocity.x + ex * push, Math.min(0, ball.velocity.y) * 0.15, p.velocity.z + ez * push);
    const dx = ball.position.x - p.position.x;
    const dz = ball.position.z - p.position.z;
    const d = Math.hypot(dx, dz);
    // Caught at full stretch: the foot is on it, and drags it in.
    if (d > GameplayConfig.dribble.reach) this.v.set(p.velocity.x - (dx / d) * this.cfg.dragIn, this.v.y, p.velocity.z - (dz / d) * this.cfg.dragIn);
    ball.kick(this.v);
    possession.gainControl(p.id, p.side, time);
    this.dribbling.onGainedControl(p.id, time);
  }

  /** Too fast to control: the ball rebounds off the player. */
  private deflect(p: Player, keep: number, time: number): void {
    const { ball, possession, rng } = this.world;
    let nx = ball.position.x - p.position.x;
    let nz = ball.position.z - p.position.z;
    const n = Math.hypot(nx, nz) || 1;
    nx /= n;
    nz /= n;
    let rvx = ball.velocity.x - p.velocity.x;
    let rvz = ball.velocity.z - p.velocity.z;
    const vn = rvx * nx + rvz * nz;
    if (vn < 0) {
      rvx -= 1.3 * vn * nx;
      rvz -= 1.3 * vn * nz;
    }
    const spread = 0.3 * rng.gaussian();
    const c = Math.cos(spread);
    const s = Math.sin(spread);
    const ox = (rvx * c - rvz * s) * keep;
    const oz = (rvx * s + rvz * c) * keep;
    this.world.events.publish('BallDeflected', { playerId: p.id, speed: Math.hypot(rvx, rvz) });
    this.v.set(p.velocity.x * 0.5 + ox, Math.max(0, ball.velocity.y * 0.3) + rng.next() * 0.8, p.velocity.z * 0.5 + oz);
    ball.kick(this.v);
    possession.recordTouch(p.id, p.side);
    possession.ignorePlayer(p.id, time + 0.22);
  }

  private bodyDeflect(p: Player, time: number): void {
    this.deflect(p, PhysicsConfig.player.bodyRestitution + 0.2, time);
  }

  private underPressure(p: Player): boolean {
    for (const o of this.world.players) {
      if (o.side === p.side) continue;
      if (Math.hypot(o.position.x - p.position.x, o.position.z - p.position.z) < 1.4) return true;
    }
    return false;
  }
}
