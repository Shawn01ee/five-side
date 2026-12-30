import { describe, expect, it } from 'vitest';
import { LADDER, LocalTeam } from '../src/application/Career';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { Focuses, grow, newGrowth, sumOf, type FocusId, type PlayerGrowth } from '../src/application/Growth';
import { fixtures, ordinal, otherScore, placeOf, table, YOU, type MatchResult } from '../src/application/Season';
import type { PlayerSetup } from '../src/domain/models/TeamSetup';
import { emptyPlayerStats, type PlayerMatchStats } from '../src/domain/rules/PlayerRating';

const CLUBS = LADDER.map((r) => r.club);

describe('Season', () => {
  it('everybody meets everybody once, and you meet the clubs in order', () => {
    for (const clubs of [CLUBS, CLUBS.slice(1)]) {
      const met = new Set<string>();
      const last = clubs.length % 2 === 0 ? clubs.length + 1 : clubs.length;
      for (let round = 0; round < last; round++) {
        const day = fixtures(clubs, round);
        const busy = day.flatMap((f) => [f.home, f.away]);
        expect(new Set(busy).size).toBe(busy.length); // nobody twice on a day
        if (round < clubs.length) expect(day[0]).toEqual({ home: YOU, away: clubs[round] });
        for (const f of day) met.add([f.home, f.away].sort().join('-'));
      }
      const teams = clubs.length + 1;
      expect(met.size).toBe((teams * (teams - 1)) / 2);
    }
  });

  it('the table adds up, at every stage and at the end', () => {
    const results: MatchResult[] = [[3, 1], [0, 0], [1, 4], [2, 0], [2, 2], [0, 1], [5, 3], [1, 0]].map(([a, b]) => ({ goalsFor: a!, goalsAgainst: b! }));
    for (let n = 0; n <= results.length; n++) {
      const rows = table(CLUBS, results.slice(0, n), 77);
      const sum = (f: (r: (typeof rows)[number]) => number): number => rows.reduce((a, r) => a + f(r), 0);
      expect(rows).toHaveLength(9);
      expect(sum((r) => r.goalsFor)).toBe(sum((r) => r.goalsAgainst));
      expect(sum((r) => r.won)).toBe(sum((r) => r.lost));
      for (const r of rows) {
        expect(r.points).toBe(3 * r.won + r.drawn);
        expect(r.played).toBe(r.won + r.drawn + r.lost);
        if (n === results.length) expect(r.played).toBe(8);
      }
      for (let i = 1; i < rows.length; i++) expect(rows[i - 1]!.points).toBeGreaterThanOrEqual(rows[i]!.points);
      expect(rows.find((r) => r.club === YOU)!.played).toBe(n);
    }
    const you = table(CLUBS, results, 77).find((r) => r.club === YOU)!;
    expect(you).toMatchObject({ won: 4, drawn: 2, lost: 2, points: 14, goalsFor: 14, goalsAgainst: 11 });
  });

  it('is the same every time it is worked out, and different in another season', () => {
    const at = (seed: number): string => JSON.stringify(table(CLUBS, CLUBS.map(() => ({ goalsFor: 1, goalsAgainst: 1 })), seed));
    expect(at(5)).toBe(at(5));
    expect(at(5)).not.toBe(at(6));
  });

  it('the other scores are believable, and the clubs met later do a little better', () => {
    let goals = 0;
    let n = 0;
    const points = new Map<string, number>();
    for (let seed = 1; seed <= 300; seed++) {
      for (let round = 0; round < 9; round++) {
        for (const f of fixtures(CLUBS, round)) {
          if (f.home === YOU) continue;
          const [a, b] = otherScore(CLUBS, f, seed * 7919, round);
          goals += a + b;
          n++;
          points.set(f.home, (points.get(f.home) ?? 0) + (a > b ? 3 : a === b ? 1 : 0));
          points.set(f.away, (points.get(f.away) ?? 0) + (b > a ? 3 : a === b ? 1 : 0));
        }
      }
    }
    expect(goals / n).toBeGreaterThan(4);
    expect(goals / n).toBeLessThan(5.5);
    expect(points.get(CLUBS[7]!)!).toBeGreaterThan(points.get(CLUBS[0]!)!);
    expect(points.get(CLUBS[0]!)! / 300 / 7).toBeGreaterThan(0.7); // the first is no pushover either
  });

  it('your place, and how it is said in English', () => {
    expect(placeOf(table(CLUBS, CLUBS.map(() => ({ goalsFor: 9, goalsAgainst: 0 })), 3), YOU)).toBe(1);
    expect([1, 2, 3, 4, 9, 11, 12, 21].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '9th', '11th', '12th', '21st']);
  });
});

const by = (role: string): PlayerSetup => LocalTeam.players.find((p) => p.role === role)!;
const season = (p: PlayerSetup, rating: number, stats: Partial<PlayerMatchStats> = {}, focus?: FocusId, matches = 8): { player: PlayerSetup; growth: PlayerGrowth } => {
  let player = p;
  let growth = { ...newGrowth(p), ...(focus ? { focus } : {}) };
  for (let i = 0; i < matches; i++) ({ player, growth } = grow(player, growth, { rating, stats: { ...emptyPlayerStats(), ...stats } }));
  return { player, growth };
};
const average = (p: PlayerSetup): number => (p.attributes.pac + p.attributes.sho + p.attributes.pas + p.attributes.dri + p.attributes.def) / 5;

describe('Growth', () => {
  it('playing better brings more, and even a poor match brings something', () => {
    const at = [3, 6, 7.5, 9].map((r) => sumOf(season(by('PIV'), r).growth.gained));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBeGreaterThan(0);
    expect(at[3]).toBeGreaterThan(1.5 * at[1]!);
  });

  it('half goes to the training chosen, the rest to what he did in the match', () => {
    const pivot = by('PIV');
    const shooting = season(pivot, 7, {}, 'shooting').player.attributes;
    const passing = season(pivot, 7, {}, 'passing').player.attributes;
    expect(passing.pas - pivot.attributes.pas).toBeGreaterThan(2 * (shooting.pas - pivot.attributes.pas));
    const tackler = season(pivot, 7, { tackles: 5 }, 'passing').player.attributes;
    expect(tackler.def).toBeGreaterThan(passing.def);
  });

  it('a keeper grows as a keeper, and nobody else does', () => {
    const keeper = season(by('GK'), 7, { saves: 4 });
    for (const k of Focuses.keeping.keys) expect(keeper.player.attributes[k]).toBeGreaterThan(by('GK').attributes[k]);
    const fixo = season(by('FIX'), 7);
    for (const k of Focuses.keeping.keys) expect(fixo.player.attributes[k]).toBe(by('FIX').attributes[k]);
  });

  it('a local player closes in on the club players, who hardly grow, and nobody passes 99', () => {
    const club = TeamCatalogue[0]!.players.find((p) => p.role === 'PIV')!;
    const local = by('PIV');
    const gapBefore = average(club) - average(local);
    const localAfter = season(local, 7, { goals: 1, shotsOnTarget: 2, passesCompleted: 8 }, undefined, 24).player;
    const clubAfter = season(club, 7, { goals: 1, shotsOnTarget: 2, passesCompleted: 8 }, undefined, 24).player;
    expect(average(clubAfter) - average(localAfter)).toBeLessThan(gapBefore * 0.7);
    const legend = season(local, 10, { goals: 3 }, undefined, 400);
    for (const v of Object.values(legend.player.attributes)) expect(v).toBeLessThanOrEqual(99);
    expect(legend.player.attributes.sho).toBe(99);
  });

  it('what is shown as gained is exactly what the ratings went up by', () => {
    const before = by('ALA_L');
    const { player, growth } = season(before, 7.4, { passesCompleted: 11, tackles: 2 }, undefined, 13);
    const up = Object.entries(player.attributes).reduce((a, [k, v]) => a + v - before.attributes[k as keyof typeof before.attributes], 0);
    expect(sumOf(growth.gained)).toBe(up);
    for (const c of Object.values(growth.carry)) expect(c).toBeLessThan(1);
  });
});
