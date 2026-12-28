import type { DifficultyId } from '../config/DifficultyConfig';
import type { Weather } from '../config/WeatherConfig';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { isSamePlayer, kitsClash, repairTeam, signPlayer } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { TeamCatalogue } from './ClubRosters';
import { player } from './DefaultRosters';
import type { PoolPlayer } from './PlayerPool';

/** One opponent of the career, and the terms it is met on. */
export interface Rung {
  readonly club: string;
  readonly difficulty: DifficultyId;
  readonly session: 'day' | 'night';
  readonly weather: Weather;
}

/**
 * The clubs in the order they are met. With equal difficulty they are about equally strong
 * (224 CPU matches), so the climb comes from the difficulty and from the team you start with.
 */
export const LADDER: readonly Rung[] = [
  { club: 'ASN', difficulty: 'beginner', session: 'day', weather: 'clear' },
  { club: 'LVP', difficulty: 'beginner', session: 'night', weather: 'clear' },
  { club: 'MCT', difficulty: 'amateur', session: 'day', weather: 'rain' },
  { club: 'THS', difficulty: 'amateur', session: 'night', weather: 'clear' },
  { club: 'CHS', difficulty: 'semiPro', session: 'night', weather: 'rain' },
  { club: 'BSD', difficulty: 'semiPro', session: 'day', weather: 'clear' },
  { club: 'RML', difficulty: 'pro', session: 'night', weather: 'clear' },
  { club: 'MKU', difficulty: 'pro', session: 'night', weather: 'rain' },
];

export interface Career {
  readonly version: 1;
  readonly team: TeamSetup;
  /** Clubs still to be met and already beaten, in order (your own club, if you play as one, is left out). */
  readonly clubs: readonly string[];
  /** How many of them are beaten. */
  readonly beaten: number;
  /** The club just beaten owes you a player. */
  readonly signing: boolean;
  readonly played: number;
  readonly won: number;
  readonly halfMinutes: number;
}

const clubOf = (abbreviation: string): TeamSetup => TeamCatalogue.find((t) => t.abbreviation === abbreviation)!;

/** The five you start with: local players a step below the clubs, each good at one thing. */
const R = (ko: string, en: string, number: number, role: PlayerSetup['role'], preset: Parameters<typeof player>[4], look: Parameters<typeof player>[5]): PlayerSetup => player(tr(ko, en), tr(ko, en), number, role, preset, look);
export const LocalTeam: TeamSetup = {
  name: tr('동네 FC', 'Backyard FC'),
  abbreviation: 'DNG',
  kit: { primary: 0x9bd53a, secondary: 0x1c1d22, shorts: 0x1c1d22, socks: 0x9bd53a, goalkeeperPrimary: 0xff8c42, goalkeeperSecondary: 0x1c1d22 },
  formationId: '1-2-1',
  players: [
    R('다막아', 'Stoppa', 1, 'GK', 'goalkeeper', { height: 1.82, skin: 1, hair: 0, hairColor: 0, edge: { pac: 75, sho: 60, pas: 77, dri: 65, def: 73, sta: 87, agi: 79, cmp: 75, ftc: 73, wkf: 60, rea: 79, ref: 87, han: 85, pos: 83 } }),
    R('안비켜', 'Budgeless', 4, 'FIX', 'defender', { height: 1.84, skin: 1, hair: 1, hairColor: 0, edge: { pac: 81, sho: 65, pas: 77, dri: 71, def: 91, sta: 89, agi: 75, cmp: 79, ftc: 75, wkf: 63, rea: 83 } }),
    R('오달려', 'Runnalot', 11, 'ALA_L', 'speedster', { height: 1.73, skin: 1, hair: 2, hairColor: 0, foot: 'left', edge: { pac: 92, sho: 73, pas: 75, dri: 81, def: 71, sta: 91, agi: 87, cmp: 71, ftc: 77, wkf: 63, rea: 79 } }),
    R('다줄게', 'Givitaway', 8, 'ALA_R', 'playmaker', { height: 1.75, skin: 1, hair: 4, hairColor: 1, edge: { pac: 79, sho: 75, pas: 92, dri: 83, def: 73, sta: 85, agi: 81, cmp: 85, ftc: 85, wkf: 75, rea: 81 } }),
    R('나한방', 'Wallop', 9, 'PIV', 'finisher', { height: 1.86, skin: 1, hair: 3, hairColor: 0, edge: { pac: 81, sho: 92, pas: 73, dri: 77, def: 65, sta: 83, agi: 75, cmp: 83, ftc: 79, wkf: 71, rea: 77 } }),
  ],
};

export const startCareer = (team: TeamSetup): Career => ({
  version: 1,
  team,
  clubs: LADDER.map((r) => r.club).filter((c) => !(c === team.abbreviation && clubOf(c).name === team.name)),
  beaten: 0,
  signing: false,
  played: 0,
  won: 0,
  halfMinutes: 3,
});

export const isChampion = (c: Career): boolean => c.beaten >= c.clubs.length;

/** The terms of the match against the club at `index`. */
export const rungAt = (c: Career, index: number): Rung & { readonly team: TeamSetup } => {
  const rung = LADDER.find((r) => r.club === c.clubs[index])!;
  return { ...rung, team: clubOf(rung.club) };
};

/** The next opponent, in other colours when its kit looks like yours. Null once every club is beaten. */
export const nextMatch = (c: Career): (Rung & { readonly team: TeamSetup }) | null => {
  if (isChampion(c)) return null;
  const rung = rungAt(c, c.beaten);
  return { ...rung, team: changeStrip(rung.team, c.team) };
};

const changeStrip = (away: TeamSetup, mine: TeamSetup): TeamSetup => {
  if (!kitsClash(away, mine)) return away;
  const strips = [
    { primary: away.kit.secondary, secondary: away.kit.primary },
    { primary: 0xf4f3ec, secondary: 0x1c1d22 },
    { primary: 0x2a2f6a, secondary: 0xf4f3ec },
  ];
  const kits = strips.map((s) => ({ ...away, kit: { ...away.kit, ...s, shorts: s.primary, socks: s.primary } }));
  return kits.find((t) => !kitsClash(t, mine)) ?? away;
};

/** A finished match. Only a win opens the next club (a draw after extra time does not). */
export const afterMatch = (c: Career, goalsFor: number, goalsAgainst: number): Career => {
  if (isChampion(c)) return c;
  const won = goalsFor > goalsAgainst;
  return { ...c, played: c.played + 1, won: c.won + (won ? 1 : 0), beaten: c.beaten + (won ? 1 : 0), signing: won };
};

/** The club whose player you may sign now, or null. */
export const signingFrom = (c: Career): TeamSetup | null => (c.signing && c.beaten > 0 ? rungAt(c, c.beaten - 1).team : null);

/** The teammate who makes way: the one in the newcomer's position. */
export const makesWay = (c: Career, newcomer: PlayerSetup): number => c.team.players.findIndex((p) => p.role === newcomer.role);

/** Sign one player of the club just beaten (null: nobody). He replaces the teammate in his position. */
export const sign = (c: Career, choice: PoolPlayer | null): Career => {
  if (!c.signing) return c;
  if (!choice) return { ...c, signing: false };
  if (choice.club.abbreviation !== c.clubs[c.beaten - 1] || c.team.players.some((p) => isSamePlayer(p, choice.player))) return c;
  const index = makesWay(c, choice.player);
  const newcomer = signPlayer(c.team.players, index, choice.player);
  return { ...c, signing: false, team: { ...c.team, players: c.team.players.map((p, i) => (i === index ? newcomer : p)) } };
};

/** Reads a stored career. Anything that does not add up means there is none. */
export const readCareer = (raw: unknown): Career | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || typeof r.team !== 'object' || r.team === null || !Array.isArray(r.clubs)) return null;
  const known = LADDER.map((x) => x.club);
  const clubs = r.clubs.filter((x): x is string => typeof x === 'string' && known.includes(x));
  if (clubs.length === 0 || clubs.length !== r.clubs.length || new Set(clubs).size !== clubs.length) return null;
  const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);
  const beaten = count(r.beaten, clubs.length);
  return {
    version: 1,
    team: repairTeam(r.team, LocalTeam).team,
    clubs,
    beaten,
    signing: r.signing === true && beaten > 0,
    played: count(r.played, 1e6),
    won: count(r.won, 1e6),
    halfMinutes: r.halfMinutes === 2 || r.halfMinutes === 5 ? r.halfMinutes : 3,
  };
};
