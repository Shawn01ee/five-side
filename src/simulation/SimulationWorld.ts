import type { Ball } from '../domain/entities/Ball';
import type { Player } from '../domain/entities/Player';
import type { Team } from '../domain/entities/Team';
import type { IEventPublisher } from '../domain/events/EventBus';
import type { IRandom } from '../domain/math/SeededRandom';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import type { AttackDirection, PlayerId, TeamSide } from '../domain/models/Types';
import { emptyCatchPoint, type CatchPoint } from './actions/KeeperHold';
import type { PossessionManager } from './actions/PossessionManager';
import { NO_PERKS, type PerkEffects } from './PerkSystem';

/**
 * The shared simulation aggregate handed to systems through their constructors
 * (explicit dependency injection, no globals). It exposes entities, not rendering.
 */
/** Difficulty's effect on aim: the CPU side's passes and shots, and the user's own player's. */
export interface AimHandicap {
  readonly cpuSide: TeamSide | null;
  readonly cpuAccuracy: number;
  readonly humanAccuracy: number;
}

const NO_HANDICAP: AimHandicap = { cpuSide: null, cpuAccuracy: 1, humanAccuracy: 1 };

export class SimulationWorld {
  readonly players: readonly Player[];
  /** Where the keeper's last catch was made (the held ball eases from there to his hands). */
  readonly keeperCatch: CatchPoint = emptyCatchPoint();

  constructor(
    readonly pitch: PitchGeometry,
    readonly ball: Ball,
    readonly home: Team,
    readonly away: Team,
    readonly possession: PossessionManager,
    readonly rng: IRandom,
    readonly events: IEventPublisher,
    readonly handicap: AimHandicap = NO_HANDICAP,
    /** Team perks at work (rogue run); none in an ordinary match. */
    readonly perks: PerkEffects = NO_PERKS,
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
  /** × aim error for this player's passes and shots (difficulty). 1 for everyone in a fair match. */
  aimErrorScale(p: Player): number {
    const h = this.handicap;
    if (h.cpuSide !== null && p.side === h.cpuSide) return h.cpuAccuracy;
    if (p.isHumanControlled) return h.humanAccuracy;
    return 1;
  }


  attackDirection(side: TeamSide): AttackDirection {
    return this.team(side).attackDirection;
  }

  /** Sign of the goal a side defends (+1 = goal at +X). */
  ownGoalSign(side: TeamSide): 1 | -1 {
    return this.team(side).attackDirection === 1 ? -1 : 1;
  }
}
