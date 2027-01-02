import { GameplayConfig } from '../config/GameplayConfig';
import type { Match } from '../domain/entities/Match';
import type { TeamSide } from '../domain/models/Types';
import type { SimulationWorld } from './SimulationWorld';

/**
 * The clock of a half has run out. Futsal has no stoppage time, but a ball on its way to the goal
 * is waited for, and so is a penalty. This game is a little kinder: a team on the attack may finish
 * it, for a match minute at most. It is over when they lose the ball, or when it goes out.
 */
export class LastAttack {
  private side: TeamSide | null = null;
  private until = 0;
  private live = false;

  constructor(private readonly lasts: number = GameplayConfig.match.lastAttack) {}

  /** Whose it is, once it has begun. */
  get by(): TeamSide | null {
    return this.side;
  }

  reset(): void {
    this.side = null;
    this.live = false;
  }

  /** Asked on every step after the time is up: does play go on? */
  goesOn(world: SimulationWorld, match: Match, time: number): boolean {
    const { ball, possession } = world;
    const shot = match.isBallInPlay && possession.state === 'shot' && ball.speed > 0.3;
    const theirs = match.restart?.side ?? possession.teamInPossession;
    if (this.side === null) {
      // Theirs, and in the other half; or already struck at the goal from anywhere.
      if (theirs === null || (!shot && ball.position.x * world.attackDirection(theirs) < 0)) return false;
      this.side = theirs;
      this.until = time + this.lasts;
    }
    if (match.isBallInPlay) this.live = true;
    else if (this.live) return false; // it went out
    if (theirs !== null && theirs !== this.side) return false;
    return shot ? time < this.until + 3 : time < this.until;
  }
}
