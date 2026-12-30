import { SeededRandom } from '../domain/math/SeededRandom';

/** Your own team in the table and the fixtures. */
export const YOU = 'YOU';

/** One of your league matches. `old`: a win carried over from before scores were kept. */
export interface MatchResult {
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly old?: true;
}

export interface TableRow {
  readonly club: string;
  readonly played: number;
  readonly won: number;
  readonly drawn: number;
  readonly lost: number;
  readonly goalsFor: number;
  readonly goalsAgainst: number;
  readonly points: number;
}

export interface Fixture {
  readonly home: string;
  readonly away: string;
}

/**
 * Everybody meets everybody once, by the circle method: in round r you meet clubs[r], so the
 * order of `clubs` is the order you play them in. With an odd number of teams one of them rests
 * each round, and the last round is your own.
 */
export const fixtures = (clubs: readonly string[], round: number): Fixture[] => {
  const ring: Array<string | null> = clubs.length % 2 === 0 ? [...clubs, null] : [...clubs];
  const n = ring.length;
  const out: Fixture[] = [];
  const add = (home: string | null, away: string | null): void => {
    if (home !== null && away !== null) out.push({ home, away });
  };
  add(YOU, ring[round % n]!);
  for (let k = 1; k <= (n - 1) / 2; k++) add(ring[(round + k) % n]!, ring[(round - k + n) % n]!);
  return out;
};

const rounds = (clubs: readonly string[]): number => (clubs.length % 2 === 0 ? clubs.length + 1 : clubs.length);

/** Goals of an average side in a match, and how much the strongest club's place on the list is worth (log scale). */
const GOALS = 2.3;
const EDGE = 0.45;

/**
 * The score of a match you are not in: drawn at random, a little in favour of the club you meet
 * later. Nothing is played. The same season always gives the same scores, so none are stored.
 */
export const otherScore = (clubs: readonly string[], fixture: Fixture, seed: number, round: number): readonly [number, number] => {
  const at = (club: string): number => clubs.indexOf(club) / Math.max(1, clubs.length - 1);
  const rng = new SeededRandom((seed ^ Math.imul(round + 1, 0x9e3779b1) ^ Math.imul(clubs.indexOf(fixture.home) + 1, 0x85ebca6b)) >>> 0);
  const goals = (mean: number): number => {
    // Knuth's Poisson draw.
    const limit = Math.exp(-mean);
    let n = 0;
    for (let p = rng.next(); p > limit && n < 12; p *= rng.next()) n++;
    return n;
  };
  const edge = (at(fixture.home) - at(fixture.away)) * EDGE;
  return [goals(GOALS * Math.exp(edge)), goals(GOALS * Math.exp(-edge))];
};

/** The table after your matches so far: every other club has played the same rounds. */
export const table = (clubs: readonly string[], results: readonly MatchResult[], seed: number): TableRow[] => {
  type Row = { -readonly [K in keyof TableRow]: TableRow[K] };
  const rows = new Map<string, Row>();
  for (const club of [YOU, ...clubs]) rows.set(club, { club, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, points: 0 });
  const note = (club: string, goalsFor: number, goalsAgainst: number, won = goalsFor > goalsAgainst, lost = goalsFor < goalsAgainst): void => {
    const row = rows.get(club)!;
    row.played++;
    row.goalsFor += goalsFor;
    row.goalsAgainst += goalsAgainst;
    if (won) row.won++;
    else if (lost) row.lost++;
    else row.drawn++;
    row.points += won ? 3 : lost ? 0 : 1;
  };
  // Your last match is also the last day for the clubs that rested before.
  const until = results.length >= clubs.length ? rounds(clubs) : results.length;
  for (let round = 0; round < until; round++) {
    for (const f of fixtures(clubs, round)) {
      if (f.home === YOU) {
        const r = results[round]!;
        note(YOU, r.goalsFor, r.goalsAgainst, r.old || r.goalsFor > r.goalsAgainst);
        note(f.away, r.goalsAgainst, r.goalsFor, undefined, r.old || r.goalsAgainst < r.goalsFor);
      } else {
        const [a, b] = otherScore(clubs, f, seed, round);
        note(f.home, a, b);
        note(f.away, b, a);
      }
    }
  }
  const order = [YOU, ...clubs];
  return [...rows.values()].sort(
    (a, b) =>
      b.points - a.points ||
      b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) ||
      b.goalsFor - a.goalsFor ||
      order.indexOf(a.club) - order.indexOf(b.club),
  );
};

export const placeOf = (rows: readonly TableRow[], club: string): number => rows.findIndex((r) => r.club === club) + 1;

/** 1st, 2nd, 3rd (for the English text). */
export const ordinal = (n: number): string => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
