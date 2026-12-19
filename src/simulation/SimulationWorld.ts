import type { Ball } from '../domain/entities/Ball';
import type { Player } from '../domain/entities/Player';
import type { Team } from '../domain/entities/Team';
import type { IEventPublisher } from '../domain/events/EventBus';
import type { IRandom } from '../domain/math/SeededRandom';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import type { AttackDirection, PlayerId, TeamSide } from '../domain/models/Types';
import type { PossessionManager } from './actions/PossessionManager';

/**
 * The shared simulation aggregate handed to systems through their constructors
 * (explicit dependency injection, no globals). It exposes entities, not rendering.
 */
export class SimulationWorld {
  readonly players: readonly Player[];

  constructor(
    readonly pitch: PitchGeometry,
    readonly ball: Ball,
    readonly home: Team,
    readonly away: Team,
    readonly possession: PossessionManager,
    readonly rng: IRandom,
    readonly events: IEventPublisher,
  ) {
    const all = [...home.getPlayers(), ...away.getPlayers()].sort((a, b) => a.id - b.id);
    all.forEach((p, i) => {
      if (p.id !== i) throw new Error(`Player ids must be contiguous from 0 (found ${p.id} at ${i})`);
    });
    this.players = all;
  }

  team(side: TeamSide): Team {
    return side === 'home' ? this.home : this.away;
  }

  player(id: PlayerId): Player {
    const p = this.players[id];
    if (!p) throw new Error(`Unknown player ${id}`);
    return p;
  }

  attackDirection(side: TeamSide): AttackDirection {
    return this.team(side).attackDirection;
  }

  /** Sign of the goal a side defends (+1 = goal at +X). */
  ownGoalSign(side: TeamSide): 1 | -1 {
    return this.team(side).attackDirection === 1 ? -1 : 1;
  }
}
