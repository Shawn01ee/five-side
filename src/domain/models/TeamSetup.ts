import type { TeamKit } from '../entities/Team';
import type { AttributePresetId, AttributeValues } from './PlayerAttributes';
import type { PreferredFoot } from './PlayerIdentity';
import type { PlayerRole } from './Types';

/** Plain data describing one player, as edited by the user and stored on disk. */
export interface PlayerSetup {
  readonly name: string;
  readonly nickname: string;
  readonly shirtNumber: number;
  readonly role: PlayerRole;
  readonly height: number;
  readonly skinTone: number;
  readonly hairStyle: number;
  readonly hairColor: number;
  readonly preferredFoot: PreferredFoot;
  readonly attributes: AttributeValues;
  /** The preset the ratings came from, or 'custom' once edited by hand. */
  readonly playStyle?: AttributePresetId | 'custom';
  /** Which card this is ('THS-7', or 'RML15-7' for a season's), when picked from a team. Gone once renamed: then it is someone else. */
  readonly origin?: string;
  /** Colour of his boots (a keeper: his gloves), when he has been given others than everybody's. Never stored. */
  readonly boots?: number;
}

/** Plain data describing a team. Entities are built from this; the data never holds behaviour. */
export interface TeamSetup {
  readonly name: string;
  readonly abbreviation: string;
  readonly kit: TeamKit;
  readonly formationId: string;
  readonly players: readonly PlayerSetup[];
}
