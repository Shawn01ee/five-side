import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp } from '../../domain/math/Vec';
import type { SimulationWorld } from '../SimulationWorld';
import { keeperHoldPoint } from './KeeperHold';

/**
 * Goalkeeper hands. A save only happens when the keeper's reachable volume (standing
 * body+arms, or the diving arm capsule) physically intersects the ball. Catches depend
 * on ball speed and handling; otherwise the ball is parried away from goal.
 */
export class GoalkeeperSaveSystem {
  private readonly v = new Vec3();
  private readonly hold = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg = GameplayConfig.goalkeeper,
  ) {}

  update(gk: Player, time: number): void {
    const { ball, possession, pitch, rng, events } = this.world;
    if (!gk.isGoalkeeper || !possession.canTouch(gk.id, time)) return;
    const state = possession.state;
    if (state === 'gkHeld' || state === 'dead' || possession.isOwner(gk.id)) return;
    if (state === 'controlled' && gk.action.kind !== 'dive') return;
    const goalSign = this.world.ownGoalSign(gk.side);
    if (!pitch.isInPenaltyArea(gk.position, goalSign, 0.4)) return;
    // Futsal back-pass simplification: no handling a deliberate pass from a teammate.
    if (state === 'pass' && possession.lastTouchSide === gk.side) return;

    const diving = gk.action.kind === 'dive' && gk.action.phase !== 'recover';
    let ax: number, ay: number, az: number, bx: number, by: number, bz: number, radius: number;
    if (diving) {
      // Stretching high to the side reaches less far: the top corners are the hardest.
      const high = clamp((gk.action.height - this.cfg.highReachFrom) / 0.8, 0, 1);
      const reach = this.cfg.handReach * (1 - this.cfg.highReachLoss * high);
      ax = gk.position.x;
      ay = 0.35;
      az = gk.position.z;
      bx = ax + gk.action.dirX * reach;
      by = clamp(gk.action.height, 0.2, 2.1);
      bz = az + gk.action.dirZ * reach;
      radius = this.cfg.handRadius + 0.12;
    } else {
      ax = gk.position.x;
      ay = 0.15;
      az = gk.position.z;
      bx = ax;
      by = 2.15;
      bz = az;
      radius = this.cfg.bodyRadius;
    }
    // Closest point on the capsule axis.
    const p = ball.position;
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const t = clamp(((p.x - ax) * abx + (p.y - ay) * aby + (p.z - az) * abz) / (abx * abx + aby * aby + abz * abz), 0, 1);
    const cx = ax + abx * t;
    const cy = ay + aby * t;
    const cz = az + abz * t;
    const dist = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
    if (dist > radius + ball.radius) return;

    const rel = Math.hypot(ball.velocity.x - gk.velocity.x, ball.velocity.y, ball.velocity.z - gk.velocity.z);
    const handling = gk.attributes.handling01;
    const catchLimit = (this.cfg.catchSpeedBase + this.cfg.catchSpeedHandling * handling) * (diving ? 0.8 : 1);
    const centred = !diving && Math.hypot(p.x - gk.position.x, p.z - gk.position.z) < 0.35;
    const towardGoal = ball.velocity.x * goalSign > 3;
    const wasShot = state === 'shot' || (towardGoal && ball.speed > 9);
    const catchChance = rel < catchLimit ? clamp(0.55 + 0.4 * handling + (centred ? 0.15 : 0) - (rel / catchLimit) * 0.3, 0.2, 0.97) : 0;

    if (rng.chance(catchChance)) {
      possession.holdByGoalkeeper(gk.id, gk.side, time);
      // The ball is where it was caught; it travels to his hands over the next moments (see keeperHoldPoint).
      const caught = this.world.keeperCatch;
      caught.x = ball.position.x;
      caught.y = ball.position.y;
      caught.z = ball.position.z;
      caught.at = time;
      keeperHoldPoint(gk, caught, time, this.hold);
      ball.holdAt(this.hold.x, this.hold.y, this.hold.z);
      if (wasShot) events.publish('ShotSaved', { goalkeeperId: gk.id, caught: true, speed: rel, diving });
      return;
    }

    // Parry: push the ball away from the goal mouth.
    let nx = p.x - cx;
    let ny = p.y - cy;
    let nz = p.z - cz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    if (nx * goalSign > -0.25) nx = -goalSign * 0.7;
    nz += 0.35 * rng.gaussian();
    ny = Math.max(ny, 0.15);
    // A spill: the ball drops softly a metre or two in front of the keeper, a tap-in chance
    // for whoever follows the shot up.
    const spill = wasShot && rng.chance(this.cfg.spillChance);
    if (spill) {
      nx = -goalSign * 0.85;
      nz = 0.5 * rng.gaussian();
      ny = this.cfg.spillLift;
    }
    const nn = Math.hypot(nx, ny, nz);
    const speed = spill
      ? this.cfg.spillSpeedMin + (this.cfg.spillSpeedMax - this.cfg.spillSpeedMin) * rng.next()
      : rel * (0.3 + 0.15 * rng.next()) + 1.5;
    this.v.set((nx / nn) * speed, (ny / nn) * speed, (nz / nn) * speed);
    ball.kick(this.v);
    possession.recordTouch(gk.id, gk.side);
    possession.ignorePlayer(gk.id, time + 0.35);
    if (wasShot) events.publish('ShotSaved', { goalkeeperId: gk.id, caught: false, speed: rel, diving });
  }
}
