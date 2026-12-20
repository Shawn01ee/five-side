import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp } from '../../domain/math/Vec';
import type { SimulationWorld } from '../SimulationWorld';
import type { ControlPhaseSource } from './DribblingSystem';

/**
 * Standing and sliding tackles. Success depends on proximity of the tackling foot to
 * the ball, approach angle, timing and attributes — never on mere closeness. Each
 * tackle resolves once during its active window.
 */
export class TacklingSystem {
  private readonly resolved: Uint8Array;
  private readonly v = new Vec3();

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg = GameplayConfig.tackle,
    private readonly phases: ControlPhaseSource | null = null,
  ) {
    this.resolved = new Uint8Array(world.players.length);
  }

  update(tackler: Player, time: number): void {
    const action = tackler.action;
    const slide = action.kind === 'slide';
    if ((action.kind !== 'tackle' && !slide) || action.phase !== 'active') {
      this.resolved[tackler.id] = 0;
      return;
    }
    if (this.resolved[tackler.id]) return;

    const { ball, possession, rng } = this.world;
    const tune = slide ? this.cfg.slide : this.cfg.standing;
    const footReach = slide ? 0.85 : 0.5;
    const fx = tackler.position.x + action.dirX * footReach;
    const fz = tackler.position.z + action.dirZ * footReach;
    const radius = tune.reachBase * 0.55 + tune.reachDefending * tackler.attributes.defending01;
    const d = Math.hypot(ball.position.x - fx, ball.position.z - fz);
    if (d > radius || ball.position.y > 0.7) return;

    this.resolved[tackler.id] = 1;
    const ownerId = possession.ownerId;
    const owner = ownerId !== null && possession.state === 'controlled' ? this.world.player(ownerId) : null;

    if (owner && owner.side !== tackler.side) {
      // Tackling from behind is much less effective.
      const toVictimX = owner.position.x - tackler.position.x;
      const toVictimZ = owner.position.z - tackler.position.z;
      const tl = Math.hypot(toVictimX, toVictimZ) || 1;
      const behind = (Math.cos(owner.facing) * toVictimX + Math.sin(owner.facing) * toVictimZ) / tl > 0.6;
      // A dribbler at full tilt, or with the ball tight at his feet, is harder to stop.
      const momentum = clamp(owner.speed / 6.5, 0, 1) * this.cfg.momentumProtection;
      const tight = Math.hypot(ball.position.x - owner.position.x, ball.position.z - owner.position.z) < 0.45 ? this.cfg.tightProtection : 0;
      const phase = this.phases?.controlPhase(owner.id, time) ?? null;
      const phaseMod = phase === 'receiving' ? this.cfg.receivingBonus : phase === 'shielding' ? -this.cfg.shieldingProtection : 0;
      const chance = clamp(
        this.cfg.baseChance + 0.5 * tackler.attributes.defending01 - 0.35 * owner.attributes.dribbling01 + (slide ? 0.08 : 0) - (behind ? 0.25 : 0) - momentum - tight + phaseMod,
        0.1,
        0.85,
      );
      if (!rng.chance(chance)) return;
      this.poke(tackler, slide ? 1.1 : 0.8);
      owner.stumble(this.cfg.victimStumble);
      possession.ignorePlayer(owner.id, time + this.cfg.victimStumble);
      this.world.events.publish('TackleWon', { tacklerId: tackler.id, victimId: owner.id, slide });
      return;
    }
    if (possession.state !== 'gkHeld' && possession.state !== 'dead') this.poke(tackler, slide ? 1 : 0.7);
  }

  private poke(tackler: Player, strength: number): void {
    const { ball, possession, rng } = this.world;
    const angle = Math.atan2(tackler.action.dirZ, tackler.action.dirX) + 0.45 * rng.gaussian();
    const speed = this.cfg.pokeSpeed * strength * (0.75 + 0.35 * rng.next());
    this.v.set(Math.cos(angle) * speed, 0, Math.sin(angle) * speed);
    ball.kick(this.v);
    possession.recordTouch(tackler.id, tackler.side);
  }
}
