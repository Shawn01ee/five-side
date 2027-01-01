import { traitOf } from '../../domain/rules/PlayStyleTraits';
import { GameplayConfig } from '../../config/GameplayConfig';
import type { Player } from '../../domain/entities/Player';
import { Vec3, clamp, wrapAngle, type ReadonlyVec2 } from '../../domain/math/Vec';
import type { FoulSeverity, TackleFoulReason } from '../../domain/models/Types';
import type { SimulationWorld } from '../SimulationWorld';
import type { ControlPhaseSource } from './DribblingSystem';

export interface TackleFoul {
  readonly victim: Player;
  readonly spot: ReadonlyVec2;
  readonly reason: TackleFoulReason;
  /** A card follows `reckless` (yellow) and `violent` (red). */
  readonly severity: FoulSeverity;
}

/** First overlap on a moving relative segment, expressed as a fraction of the step. */
const contactTime = (x: number, z: number, dx: number, dz: number, radius: number): number => {
  const ax = x - dx;
  const az = z - dz;
  const c = ax * ax + az * az - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dz * dz;
  const b = ax * dx + az * dz;
  const discriminant = b * b - a * c;
  if (a < 1e-10 || b >= 0 || discriminant < 0) return Infinity;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : Infinity;
};

const fromBehind = (tackler: Player, victim: Player): boolean => {
  const dx = victim.position.x - tackler.position.x;
  const dz = victim.position.z - tackler.position.z;
  return Math.cos(victim.facing) * dx + Math.sin(victim.facing) * dz > 0.6 * Math.hypot(dx, dz);
};

/**
 * Standing and sliding tackles. Success depends on proximity of the tackling foot to
 * the ball, approach angle, timing and attributes — never on mere closeness. Each
 * tackle resolves once during its active window.
 */
export class TacklingSystem {
  private readonly resolved: Uint8Array;
  private readonly ballPlayed: Uint8Array;
  private readonly won: Uint8Array;
  private readonly v = new Vec3();

  constructor(
    private readonly world: SimulationWorld,
    private readonly cfg = GameplayConfig.tackle,
    private readonly phases: ControlPhaseSource | null = null,
  ) {
    this.resolved = new Uint8Array(world.players.length);
    this.ballPlayed = new Uint8Array(world.players.length);
    this.won = new Uint8Array(world.players.length);
  }

  update(tackler: Player, time: number, dt: number): TackleFoul | undefined {
    const action = tackler.action;
    const slide = action.kind === 'slide';
    if ((action.kind !== 'tackle' && !slide) || action.phase !== 'active') {
      // He has it: he runs on to the ball instead of standing there.
      if (this.won[tackler.id] && action.kind === 'tackle') tackler.cancelAction();
      this.won[tackler.id] = 0;
      this.resolved[tackler.id] = 0;
      this.ballPlayed[tackler.id] = 0;
      return;
    }

    const { ball, possession, rng } = this.world;
    const tune = slide ? this.cfg.slide : this.cfg.standing;
    const footReach = slide ? 0.85 : 0.5;
    const fx = tackler.position.x + action.dirX * footReach;
    const fz = tackler.position.z + action.dirZ * footReach;
    const radius = tune.reachBase * 0.55 + tune.reachDefending * tackler.attributes.defending01;
    const foul = this.checkContact(tackler, fx, fz, slide, action.progress * tune.active < dt - 1e-6 ? footReach : 0, dt);
    if (foul) return foul;
    if (this.resolved[tackler.id]) return;
    const d = Math.hypot(ball.position.x - fx, ball.position.z - fz);
    if (d > radius || ball.position.y > 0.7) return;

    this.resolved[tackler.id] = 1;
    const ownerId = possession.ownerId;
    const owner = ownerId !== null && possession.state === 'controlled' ? this.world.player(ownerId) : null;

    if (owner && owner.side !== tackler.side) {
      // Tackling from behind is much less effective.
      const behind = fromBehind(tackler, owner);
      // A dribbler at full tilt, or with the ball tight at his feet, is harder to stop.
      const momentum = clamp(owner.speed / 6.5, 0, 1) * this.cfg.momentumProtection;
      const tight = Math.hypot(ball.position.x - owner.position.x, ball.position.z - owner.position.z) < 0.45 ? this.cfg.tightProtection : 0;
      const phase = this.phases?.controlPhase(owner.id, time) ?? null;
      const phaseMod = phase === 'receiving' ? this.cfg.receivingBonus : phase === 'shielding' ? -this.cfg.shieldingProtection : 0;
      // Mid-roulette his body is between the ball and the tackle.
      const spinning = owner.action.kind === 'skill' && owner.action.skillMove === 'roulette' ? GameplayConfig.skills.rouletteProtection : 0;
      const chance = clamp(
        this.cfg.baseChance + 0.5 * tackler.attributes.defending01 - 0.35 * owner.attributes.dribbling01 + traitOf(tackler.playStyle).tackleWin - traitOf(owner.playStyle).tackleResist + (slide ? 0.08 : 0) - (behind ? 0.25 : 0) - momentum - tight + phaseMod - spinning + this.world.perks.tackleWin(tackler) - this.world.perks.tackleResist(owner),
        0.1,
        0.85,
      );
      if (!rng.chance(chance)) return;
      this.won[tackler.id] = 1;
      this.winBall(tackler, owner, slide, time);
      owner.stumble(this.cfg.victimStumble);
      possession.ignorePlayer(owner.id, time + this.cfg.victimStumble);
      this.world.events.publish('TackleWon', { tacklerId: tackler.id, victimId: owner.id, slide });
      return;
    }
    if (possession.state !== 'gkHeld' && possession.state !== 'dead') this.poke(tackler, slide ? 1 : 0.7, time);
    return undefined;
  }

  private checkContact(tackler: Player, fx: number, fz: number, slide: boolean, extension: number, dt: number): TackleFoul | undefined {
    const { ball, pitch, players } = this.world;
    const foul = this.cfg.foul;
    const action = tackler.action;
    const dx = tackler.velocity.x * dt + action.dirX * extension;
    const dz = tackler.velocity.z * dt + action.dirZ * extension;
    const ballTime = ball.position.y <= 0.7
      ? contactTime(fx - ball.position.x, fz - ball.position.z, dx - ball.velocity.x * dt, dz - ball.velocity.z * dt, foul.ballContactRadius)
      : Infinity;
    const bodyRadius = slide ? foul.slideContactRadius : foul.standingContactRadius;
    const ballGap = Math.hypot(fx - ball.position.x, fz - ball.position.z);
    let earliest = Infinity;
    let decision: TackleFoul | undefined;
    for (const victim of players) {
      if (victim.side === tackler.side) continue;
      const dvx = tackler.velocity.x - victim.velocity.x;
      const dvz = tackler.velocity.z - victim.velocity.z;
      const closing = dvx * action.dirX + dvz * action.dirZ;
      if (closing < foul.minClosingSpeed) continue;
      const hit = contactTime(fx - victim.position.x, fz - victim.position.z, dx - victim.velocity.x * dt, dz - victim.velocity.z * dt, bodyRadius);
      if (hit >= earliest) continue;

      const behind = fromBehind(tackler, victim);
      const dangerous = slide && (closing >= foul.excessiveSlideSpeed || (behind && closing >= foul.recklessSlideSpeed));
      const late = !this.ballPlayed[tackler.id] && hit < ballTime && (slide || ballGap > foul.standingLateBallGap);
      if (!dangerous && !late) continue;
      const spot = { x: victim.position.x - victim.velocity.x * dt * (1 - hit), z: victim.position.z - victim.velocity.z * dt * (1 - hit) };
      if (!pitch.isOnPitch(spot)) continue;
      earliest = hit;
      // A slide from behind at full tilt is violent (red); any other dangerous or from-behind
      // tackle is reckless (yellow); a standing tackle, however late, is an ordinary foul.
      const violent = slide && behind && closing >= foul.excessiveSlideSpeed;
      decision = {
        victim,
        spot,
        reason: behind ? 'fromBehind' : dangerous ? 'dangerousSlide' : 'lateContact',
        severity: violent ? 'violent' : slide && (dangerous || behind) ? 'reckless' : 'minor',
      };
    }
    if (ballTime !== Infinity) this.ballPlayed[tackler.id] = 1;
    return decision;
  }

  /**
   * A tackle won: he takes the ball past the man and not through him, a little ahead of himself, so
   * that he is the one who runs on to it.
   */
  private winBall(tackler: Player, victim: Player, slide: boolean, time: number): void {
    const { dirX, dirZ } = tackler.action;
    const ahead = Math.atan2(dirZ, dirX);
    const man = wrapAngle(Math.atan2(victim.position.z - tackler.position.z, victim.position.x - tackler.position.x) - ahead);
    const past = Math.abs(man) < this.cfg.pastMan ? (man >= 0 ? man - this.cfg.pastMan : man + this.cfg.pastMan) : 0;
    const angle = ahead + past + 0.2 * this.world.rng.gaussian();
    const along = tackler.velocity.x * Math.cos(angle) + tackler.velocity.z * Math.sin(angle);
    this.play(tackler, angle, Math.max(this.cfg.winSpeed * (slide ? 1.25 : 1), along + this.cfg.pokeAhead), time);
  }

  private poke(tackler: Player, strength: number, time: number): void {
    const { rng } = this.world;
    const angle = Math.atan2(tackler.action.dirZ, tackler.action.dirX) + 0.45 * rng.gaussian();
    // Off his foot and away from him: he has to go and get it like anybody else.
    const along = tackler.velocity.x * Math.cos(angle) + tackler.velocity.z * Math.sin(angle);
    const speed = Math.max(this.cfg.pokeSpeed * strength * (0.75 + 0.35 * rng.next()), along + this.cfg.pokeAhead);
    this.play(tackler, angle, speed, time);
  }

  /** His foot on the ball: it is off and away, and not his again for a moment. */
  private play(tackler: Player, angle: number, speed: number, time: number): void {
    const { ball, possession } = this.world;
    this.ballPlayed[tackler.id] = 1;
    this.v.set(Math.cos(angle) * speed, 0, Math.sin(angle) * speed);
    ball.kick(this.v);
    possession.recordTouch(tackler.id, tackler.side);
    possession.ignorePlayer(tackler.id, time + this.cfg.pokeFree);
  }
}
