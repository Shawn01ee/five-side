import { DIFFICULTY_ORDER, type DifficultyId } from '../config/DifficultyConfig';
import type { Weather } from '../config/WeatherConfig';
import type { PlayerSetup, TeamSetup } from '../domain/models/TeamSetup';
import { isSamePlayer, kitsClash, repairTeam, signPlayer } from '../domain/rules/RosterRules';
import { tr } from '../i18n/Language';
import { TeamCatalogue } from './ClubRosters';
import { player } from './DefaultRosters';
import { focusesFor, grow, newGrowth, readGains, readGrowth, type FocusId, type Gains, type PlayerGrowth, type Showing } from './Growth';
import type { PoolPlayer } from './PlayerPool';
import { placeOf, table, YOU, type MatchResult, type TableRow } from './Season';

/** One opponent of the career, and the terms it is met on. */
export interface Rung {
  readonly club: string;
  readonly difficulty: DifficultyId;
  readonly session: 'day' | 'night';
  readonly weather: Weather;
}

/**
 * The clubs in the order they are met in a season, and the first season's terms. With equal difficulty they are about equally strong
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

/** How a finished season went. */
export interface SeasonRecord {
  readonly season: number;
  readonly place: number;
  readonly points: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
}

export interface Career {
  readonly version: 2;
  readonly team: TeamSetup;
  /** The other clubs of the league, in the order you meet them (your own club, if you play as one, is left out). */
  readonly clubs: readonly string[];
  /** Decides the scores of the matches you are not in. */
  readonly seed: number;
  /** The season being played, from 1. */
  readonly season: number;
  /** Your matches this season, in order: results[i] is the one against clubs[i]. */
  readonly results: readonly MatchResult[];
  /** The club just beaten, which owes you a player. */
  readonly signing: string | null;
  /** By shirt number. */
  readonly growth: Readonly<Record<string, PlayerGrowth>>;
  /** What the last match brought each player, by shirt number. */
  readonly lastGains: Readonly<Record<string, Gains>>;
  readonly history: readonly SeasonRecord[];
  /** Over the whole career. */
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

export const startCareer = (team: TeamSetup, seed = 1): Career => ({
  version: 2,
  team,
  clubs: LADDER.map((r) => r.club).filter((c) => !(c === team.abbreviation && clubOf(c).name === team.name)),
  seed,
  season: 1,
  results: [],
  signing: null,
  growth: {},
  lastGains: {},
  history: [],
  played: 0,
  won: 0,
  halfMinutes: 3,
});

export const seasonOver = (c: Career): boolean => c.results.length >= c.clubs.length;

const seasonSeed = (c: Career): number => (c.seed + Math.imul(c.season, 0x27d4eb2f)) >>> 0;

/** The league table as it stands. */
export const standings = (c: Career): TableRow[] => table(c.clubs, c.results, seasonSeed(c));

export const yourPlace = (c: Career): number => placeOf(standings(c), YOU);

/** The terms of the match against the club at `index`: every season is a level harder, up to the hardest. */
export const rungAt = (c: Career, index: number): Rung & { readonly team: TeamSetup } => {
  const rung = LADDER.find((r) => r.club === c.clubs[index])!;
  const level = Math.min(DIFFICULTY_ORDER.length - 1, DIFFICULTY_ORDER.indexOf(rung.difficulty) + c.season - 1);
  return { ...rung, difficulty: DIFFICULTY_ORDER[level]!, team: clubOf(rung.club) };
};

/** The next opponent, in other colours when its kit looks like yours. Null once the season is over. */
export const nextMatch = (c: Career): (Rung & { readonly team: TeamSetup }) | null => {
  if (seasonOver(c)) return null;
  const rung = rungAt(c, c.results.length);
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

export const growthOf = (c: Career, p: PlayerSetup): PlayerGrowth => c.growth[p.shirtNumber] ?? newGrowth(p);

/**
 * A finished match. Whatever the result the season moves on; a win also lets you sign one player
 * of the beaten club. `showings`: how each of your five played, in the order of the team.
 */
export const afterMatch = (c: Career, goalsFor: number, goalsAgainst: number, showings: readonly Showing[] = []): Career => {
  if (seasonOver(c)) return c;
  const won = goalsFor > goalsAgainst;
  const growth: Record<string, PlayerGrowth> = {};
  const lastGains: Record<string, Gains> = {};
  const players = c.team.players.map((p, i) => {
    const showing = showings[i];
    if (!showing) {
      growth[p.shirtNumber] = growthOf(c, p);
      return p;
    }
    const after = grow(p, growthOf(c, p), showing);
    growth[p.shirtNumber] = after.growth;
    lastGains[p.shirtNumber] = after.gains;
    return after.player;
  });
  return {
    ...c,
    team: { ...c.team, players },
    results: [...c.results, { goalsFor, goalsAgainst }],
    signing: won ? c.clubs[c.results.length]! : null,
    growth,
    lastGains,
    played: c.played + 1,
    won: c.won + (won ? 1 : 0),
  };
};

/** What a player trains from now on. */
export const setFocus = (c: Career, shirtNumber: number, focus: FocusId): Career => {
  const p = c.team.players.find((x) => x.shirtNumber === shirtNumber);
  if (!p || !focusesFor(p).includes(focus)) return c;
  return { ...c, growth: { ...c.growth, [shirtNumber]: { ...growthOf(c, p), focus } } };
};

/** On to the next season, once this one is over and nobody is left to sign. The team stays as it is. */
export const nextSeason = (c: Career): Career => {
  if (!seasonOver(c) || c.signing) return c;
  return { ...c, season: c.season + 1, results: [], lastGains: {}, history: [...c.history, seasonRecord(c)] };
};

export const seasonRecord = (c: Career): SeasonRecord => {
  const rows = standings(c);
  const you = rows.find((r) => r.club === YOU)!;
  return { season: c.season, place: placeOf(rows, YOU), points: you.points, won: you.won, drawn: you.drawn, lost: you.lost };
};

/** The club whose player you may sign now, or null. */
export const signingFrom = (c: Career): TeamSetup | null => (c.signing ? clubOf(c.signing) : null);

/** The teammate who makes way: the one in the newcomer's position. */
export const makesWay = (c: Career, newcomer: PlayerSetup): number => c.team.players.findIndex((p) => p.role === newcomer.role);

/** Sign one player of the club just beaten (null: nobody). He replaces the teammate in his position, who takes his progress with him. */
export const sign = (c: Career, choice: PoolPlayer | null): Career => {
  if (!c.signing) return c;
  if (!choice) return { ...c, signing: null };
  if (choice.club.abbreviation !== c.signing || c.team.players.some((p) => isSamePlayer(p, choice.player))) return c;
  const index = makesWay(c, choice.player);
  const newcomer = signPlayer(c.team.players, index, choice.player);
  const leaving = c.team.players[index]!.shirtNumber;
  const without = <T>(r: Readonly<Record<string, T>>): Record<string, T> => Object.fromEntries(Object.entries(r).filter(([k]) => k !== String(leaving)));
  return {
    ...c,
    signing: null,
    team: { ...c.team, players: c.team.players.map((p, i) => (i === index ? newcomer : p)) },
    growth: { ...without(c.growth), [newcomer.shirtNumber]: newGrowth(newcomer) },
    lastGains: without(c.lastGains),
  };
};

const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? Math.min(v, max) : 0);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads a stored career, from this version or the one before seasons. Anything that does not add up means there is none. */
export const readCareer = (raw: unknown): Career | null => {
  if (!isRecord(raw) || (raw.version !== 1 && raw.version !== 2) || !isRecord(raw.team) || !Array.isArray(raw.clubs)) return null;
  const known = LADDER.map((x) => x.club);
  const clubs = raw.clubs.filter((x): x is string => typeof x === 'string' && known.includes(x));
  if (clubs.length === 0 || clubs.length !== raw.clubs.length || new Set(clubs).size !== clubs.length) return null;
  const team = repairTeam(raw.team, LocalTeam).team;
  const base: Career = {
    ...startCareer(team),
    clubs,
    played: count(raw.played, 1e6),
    won: count(raw.won, 1e6),
    halfMinutes: raw.halfMinutes === 2 || raw.halfMinutes === 5 ? raw.halfMinutes : 3,
  };
  if (raw.version === 1) {
    // Before seasons: the clubs beaten so far are this season's wins. Their scores were never kept.
    const beaten = count(raw.beaten, clubs.length);
    return {
      ...base,
      results: Array.from({ length: beaten }, () => ({ goalsFor: 0, goalsAgainst: 0, old: true as const })),
      signing: raw.signing === true && beaten > 0 ? clubs[beaten - 1]! : null,
    };
  }
  const results = (Array.isArray(raw.results) ? raw.results : [])
    .filter(isRecord)
    .slice(0, clubs.length)
    .map((r) => (r.old === true ? { goalsFor: 0, goalsAgainst: 0, old: true as const } : { goalsFor: count(r.goalsFor, 99), goalsAgainst: count(r.goalsAgainst, 99) }));
  const last = results[results.length - 1];
  const won = last !== undefined && ('old' in last || last.goalsFor > last.goalsAgainst);
  const growth = isRecord(raw.growth) ? raw.growth : {};
  const gains = isRecord(raw.lastGains) ? raw.lastGains : {};
  return {
    ...base,
    seed: count(raw.seed, 0xffffffff),
    season: Math.max(1, count(raw.season, 999)),
    results,
    signing: won && raw.signing === clubs[results.length - 1] ? clubs[results.length - 1]! : null,
    growth: Object.fromEntries(team.players.filter((p) => String(p.shirtNumber) in growth).map((p) => [p.shirtNumber, readGrowth(growth[p.shirtNumber], p)])),
    lastGains: Object.fromEntries(team.players.filter((p) => String(p.shirtNumber) in gains).map((p) => [p.shirtNumber, readGains(gains[p.shirtNumber], 98, true)])),
    history: (Array.isArray(raw.history) ? raw.history : []).filter(isRecord).slice(-99).map((h) => ({
      season: count(h.season, 999), place: Math.max(1, count(h.place, clubs.length + 1)), points: count(h.points, 99), won: count(h.won, 99), drawn: count(h.drawn, 99), lost: count(h.lost, 99),
    })),
  };
};
