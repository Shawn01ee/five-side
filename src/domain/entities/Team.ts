import type { Formation } from '../models/Formation';
import type { AttackDirection, TeamSide } from '../models/Types';
import type { Player } from './Player';

export interface TeamKit {
  readonly primary: number;
  readonly secondary: number;
  readonly shorts: number;
  readonly socks: number;
  readonly goalkeeperPrimary: number;
  readonly goalkeeperSecondary: number;
}

export interface TeamParams {
  readonly side: TeamSide;
  readonly name: string;
  readonly abbreviation: string;
  readonly kit: TeamKit;
  readonly formation: Formation;
  readonly attackDirection: AttackDirection;
}

/** A side: its identity, kit, formation, roster and current attacking direction. */
export class Team {
  readonly side: TeamSide;
  readonly name: string;
  readonly abbreviation: string;
  readonly kit: TeamKit;
  readonly formation: Formation;
  private readonly roster: Player[] = [];
  private _attackDirection: AttackDirection;
  private readonly initialDirection: AttackDirection;

  constructor(params: TeamParams) {
    this.side = params.side;
    this.name = params.name.trim().slice(0, 24) || (params.side === 'home' ? 'Home' : 'Away');
    this.abbreviation = (params.abbreviation.trim().slice(0, 3) || this.name.slice(0, 3)).toUpperCase();
    this.kit = params.kit;
    this.formation = params.formation;
    this._attackDirection = params.attackDirection;
    this.initialDirection = params.attackDirection;
  }

  get attackDirection(): AttackDirection {
    return this._attackDirection;
  }

  addPlayer(player: Player): void {
    if (player.side !== this.side) throw new Error(`Player ${player.id} belongs to ${player.side}, not ${this.side}`);
    if (this.roster.includes(player)) return;
    this.roster.push(player);
  }

  getPlayers(): readonly Player[] {
    return this.roster;
  }

  getGoalkeeper(): Player | undefined {
    return this.roster.find((p) => p.isGoalkeeper);
  }

  getOutfieldPlayers(): Player[] {
    return this.roster.filter((p) => !p.isGoalkeeper);
  }

  switchEnds(): void {
    this._attackDirection = this._attackDirection === 1 ? -1 : 1;
  }

  resetEnds(): void {
    this._attackDirection = this.initialDirection;
  }
}
