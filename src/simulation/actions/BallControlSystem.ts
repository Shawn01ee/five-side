import { GameplayConfig } from '../../config/GameplayConfig';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp } from '../../domain/math/Vec';
import type { PlayerCommand } from '../../domain/models/PlayerCommand';
import type { SimulationWorld } from '../SimulationWorld';
import type { DribblingSystem } from './DribblingSystem';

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
      const dx = ball.position.x - p.position.x;
      const dz = ball.position.z - p.position.z;
      const d = Math.hypot(dx, dz);
      const intended = possession.intendedReceiverId === p.id;
      // A ball already travelling away from a player is past him: a defender beside the
      // passer cannot pluck a pass (or shot) off the kicker's foot.
      if (d > 0.05 && this.movingAway(p, dx, dz, d)) continue;
      if (by <= this.cfg.maxReceiveHeight) {
        const radius = this.receiveRadius(p) + (intended ? 0.15 : 0);
        if (d < radius) {
          this.contenders.push(p);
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
    this.receive(best, commands[best.id], time);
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

  private receiveRadius(p: Player): number {
    return this.cfg.radiusBase + this.cfg.radiusFirstTouch * p.attributes.firstTouch01;
  }

  private resolveContest(a: Player, b: Player): Player {
    const ball = this.world.ball.position;
    const weight = (p: Player): number => {
      const d = Math.hypot(ball.x - p.position.x, ball.z - p.position.z);
      const skill = 0.5 * p.attributes.dribbling01 + 0.5 * p.attributes.defending01;
      return (0.6 + 0.4 * skill) / (d + 0.25);
    };
    const wa = weight(a);
    const wb = weight(b);
    return this.world.rng.next() * (wa + wb) < wa ? a : b;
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
