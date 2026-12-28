import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { TeamCatalogue } from './ClubRosters';

/** A club player who can be brought into your own team. */
export interface PoolPlayer {
  readonly club: TeamSetup;
  /** Carries `origin`, so the same man is recognised later whatever the language. */
  readonly player: PlayerSetup;
}

/** Every player of every club, club by club. */
export const PlayerPool: readonly PoolPlayer[] = TeamCatalogue.flatMap((club) =>
  club.players.map((player) => ({ club, player: { ...player, origin: `${club.abbreviation}-${player.shirtNumber}` } })),
);
