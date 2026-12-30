import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { LocalTeam, StreetPlayers } from './LocalTeam';
import { TeamCatalogue } from './ClubRosters';
import { SeasonTeams } from './SeasonTeams';

/** A player who can be brought into your own team: one man, as he was at one club or in one season. */
export interface PoolPlayer {
  readonly club: TeamSetup;
  /** The team he comes from: 'RML', or 'RML15' for the side of one season. */
  readonly from: string;
  /** '14-15', for a player of a season team. */
  readonly season: string | null;
  /** The club whose colours he wears (null for a national team). */
  readonly colour: string | null;
  readonly nation: string | null;
  /** Carries `origin`, so the same card is recognised later whatever the language. */
  readonly player: PlayerSetup;
}

/** Countries of the players of the eight clubs, in the order of each team. */
const NATIONS: Readonly<Record<string, readonly string[]>> = {
  MKU: ['NED', 'SRB', 'POR', 'ENG', 'ENG'],
  RML: ['ESP', 'ESP', 'WAL', 'CRO', 'FRA'],
  MCT: ['BRA', 'POR', 'ENG', 'BEL', 'ARG'],
  LVP: ['BRA', 'FRA', 'EGY', 'ARG', 'NED'],
  ASN: ['ESP', 'FRA', 'ENG', 'NOR', 'GER'],
  THS: ['FRA', 'BEL', 'KOR', 'DEN', 'ENG'],
  CHS: ['CZE', 'ENG', 'BEL', 'ENG', 'CIV'],
  BSD: ['ESP', 'ESP', 'ESP', 'ESP', 'ARG'],
};

const withOrigin = (player: PlayerSetup, from: string): PlayerSetup => ({ ...player, origin: `${from}-${player.shirtNumber}` });

/** Every player of the eight clubs, club by club. */
export const ClubPool: readonly PoolPlayer[] = TeamCatalogue.flatMap((club) =>
  club.players.map((player, i) => ({ club, from: club.abbreviation, season: null, colour: club.abbreviation, nation: NATIONS[club.abbreviation]![i]!, player: withOrigin(player, club.abbreviation) })),
);

/** Every player of the season teams and national teams. */
export const SeasonPool: readonly PoolPlayer[] = SeasonTeams.flatMap((t) =>
  t.team.players.map((player, i) => ({ club: t.team, from: t.id, season: t.season, colour: t.colour === t.nations[i] ? null : t.colour, nation: t.nations[i]!, player })),
);

export const PlayerPool: readonly PoolPlayer[] = [...ClubPool, ...SeasonPool];

/** The people from the neighbourhood: they are never on offer, but they belong together. */
export const StreetPool: readonly PoolPlayer[] = StreetPlayers.map((player) => ({ club: LocalTeam, from: LocalTeam.abbreviation, season: null, colour: LocalTeam.abbreviation, nation: null, player }));

const byOrigin = new Map([...PlayerPool, ...StreetPool].map((c) => [c.player.origin!, c]));
const byName = new Map([...ClubPool, ...StreetPool].map((c) => [c.player.name, c]));

/** Which card a player is: by where he came from, or by name when he was never picked (the ready-made teams). Null: a player of your own. */
export const cardOf = (p: PlayerSetup): PoolPlayer | null => (p.origin ? byOrigin.get(p.origin) : byName.get(p.name)) ?? null;

/** The same man, in whichever season: he cannot play beside himself. */
export const samePerson = (a: PlayerSetup, b: PlayerSetup): boolean => (cardOf(a)?.player.name ?? a.name) === (cardOf(b)?.player.name ?? b.name);
