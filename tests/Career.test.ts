import { describe, expect, it } from 'vitest';
import { StreetPlayers, properName } from '../src/application/LocalTeam';
import {
  LADDER, LocalTeam, afterMatch, growthOf, nextMatch, nextSeason, readCareer, rungAt, seasonOver, seasonRecord, setFocus, sign, signingFrom, standings, startCareer, yourPlace, type Career,
} from '../src/application/Career';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { sumOf, type Showing } from '../src/application/Growth';
import { PlayerPool } from '../src/application/PlayerPool';
import { YOU } from '../src/application/Season';
import { emptyPlayerStats } from '../src/domain/rules/PlayerRating';
import { checkTeam, kitsClash } from '../src/domain/rules/RosterRules';

const from = (origin: string) => PlayerPool.find((p) => p.player.origin === origin)!;
const win = (c: Career): Career => sign(afterMatch(c, 2, 1), null);
const five = (rating = 7): Showing[] => Array.from({ length: 5 }, () => ({ rating, stats: { ...emptyPlayerStats(), passesCompleted: 8, tackles: 1 } }));
const play = (c: Career, goals: ReadonlyArray<readonly [number, number]>): Career => goals.reduce((x, [a, b]) => sign(afterMatch(x, a, b, five()), null), c);

describe('Career', () => {
  it('meets every club once a season, never on easier terms than the one before', () => {
    expect([...LADDER.map((r) => r.club)].sort()).toEqual(TeamCatalogue.map((t) => t.abbreviation).sort());
    const order = ['beginner', 'amateur', 'semiPro', 'pro'];
    const levels = LADDER.map((r) => order.indexOf(r.difficulty));
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(checkTeam(LocalTeam, '')).toEqual([]);
  });

  it('moves on whatever the result, with 3, 1 or 0 points', () => {
    let c = startCareer(LocalTeam);
    for (const [gf, ga, points] of [[2, 1, 3], [1, 1, 4], [0, 3, 4]] as const) {
      const at = c.results.length;
      expect(nextMatch(c)!.club).toBe(LADDER[at]!.club);
      c = sign(afterMatch(c, gf, ga), null);
      expect(standings(c).find((r) => r.club === YOU)).toMatchObject({ played: at + 1, points });
    }
    expect(c).toMatchObject({ played: 3, won: 1 });
  });

  it('a win lets you sign one player, of the beaten club only, in his own position', () => {
    expect(signingFrom(afterMatch(startCareer(LocalTeam), 1, 1))).toBeNull();
    const c = afterMatch(startCareer(LocalTeam), 1, 0);
    expect(signingFrom(c)!.abbreviation).toBe('ASN');
    expect(sign(c, from('BSD-10'))).toBe(c); // not the club just beaten
    const signed = sign(c, from('ASN-7'));
    expect(signed.team.players.find((p) => p.role === 'ALA_L')!.origin).toBe('ASN-7');
    expect(signed.team.players).toHaveLength(5);
    expect(checkTeam(signed.team, '')).toEqual([]);
    expect(sign(signed, from('ASN-8'))).toBe(signed); // one signing a win
    expect(LocalTeam.players.some((p) => p.origin)).toBe(false);
  });

  it('after the last match the season is over; the next one keeps the team and is a level harder', () => {
    let c = play(startCareer(LocalTeam), LADDER.map(() => [3, 0] as const));
    expect(seasonOver(c)).toBe(true);
    expect(nextMatch(c)).toBeNull();
    expect(afterMatch(c, 5, 0)).toBe(c);
    expect(seasonRecord(c)).toMatchObject({ season: 1, place: 1, points: 24, won: 8, drawn: 0, lost: 0 });
    const team = c.team;
    c = nextSeason(c);
    expect(c).toMatchObject({ season: 2, results: [], played: 8, won: 8 });
    expect(c.team).toEqual(team);
    expect(c.history).toHaveLength(1);
    expect(LADDER.map((_, i) => rungAt(c, i).difficulty)).toEqual(['amateur', 'amateur', 'semiPro', 'semiPro', 'pro', 'pro', 'pro', 'pro']);
    expect(rungAt({ ...c, season: 9 }, 0).difficulty).toBe('pro');
    expect(nextSeason(c)).toBe(c); // not before it has been played
  });

  it('does not start the next season while a signing is open', () => {
    const c = afterMatch(play(startCareer(LocalTeam), LADDER.slice(1).map(() => [0, 0] as const)), 1, 0);
    expect(seasonOver(c)).toBe(true);
    expect(signingFrom(c)).not.toBeNull();
    expect(nextSeason(c)).toBe(c);
    expect(nextSeason(sign(c, null)).season).toBe(2);
  });

  it('your players grow with a match, keep it, and take it with them when they leave', () => {
    let c = afterMatch(startCareer(LocalTeam), 1, 0, five(8));
    const wing = c.team.players.find((p) => p.role === 'ALA_L')!;
    expect(sumOf(growthOf(c, wing).gained)).toBeGreaterThan(0);
    expect(sumOf(c.lastGains[wing.shirtNumber]!)).toBe(sumOf(growthOf(c, wing).gained));
    c = sign(c, from('ASN-7'));
    const newcomer = c.team.players.find((p) => p.role === 'ALA_L')!;
    expect(sumOf(growthOf(c, newcomer).gained)).toBe(0);
    expect(newcomer.attributes).toEqual(from('ASN-7').player.attributes);
    const pivot = c.team.players.find((p) => p.role === 'PIV')!;
    expect(sumOf(growthOf(c, pivot).gained)).toBeGreaterThan(0);
  });

  it('training can be changed to what makes sense for the player', () => {
    const c = startCareer(LocalTeam);
    expect(growthOf(setFocus(c, 9, 'fitness'), c.team.players[4]!).focus).toBe('fitness');
    expect(setFocus(c, 9, 'keeping')).toBe(c);
    expect(setFocus(c, 77, 'fitness')).toBe(c);
  });

  it('playing as a club leaves that club out', () => {
    const c = startCareer(DefaultHomeTeam);
    expect(c.clubs).not.toContain('MKU');
    expect(c.clubs).toHaveLength(LADDER.length - 1);
    expect(standings(play(c, c.clubs.map(() => [1, 0] as const)))).toHaveLength(LADDER.length);
    expect(startCareer({ ...DefaultHomeTeam, name: '목요풋살' }).clubs).toContain('MKU');
  });

  it('no opponent wears a shirt like yours, whichever club’s colours you wear', () => {
    for (const mine of [LocalTeam, ...TeamCatalogue]) {
      let c = startCareer(mine);
      for (let next = nextMatch(c); next; c = win(c), next = nextMatch(c)) expect(kitsClash(next.team, mine), `${mine.abbreviation} v ${next.club}`).toBe(false);
    }
  });
});

describe('A stored career', () => {
  const stored = (c: unknown): unknown => JSON.parse(JSON.stringify(c));

  it('comes back as it was, in the middle of a season and with a signing open', () => {
    let c = play(startCareer(LocalTeam, 4242), LADDER.map(() => [2, 1] as const));
    c = afterMatch(setFocus(nextSeason(c), 9, 'fitness'), 3, 0, five());
    expect(c.signing).toBe('ASN');
    expect(readCareer(stored(c))).toEqual(c);
    expect(yourPlace(readCareer(stored(c))!)).toBe(yourPlace(c));
    expect(readCareer(stored(sign(c, from('ASN-29'))))).toEqual(sign(c, from('ASN-29')));
  });

  it('from before seasons goes on where it was: beaten clubs are wins, the team and the record stay', () => {
    const old = { version: 1, team: LocalTeam, clubs: LADDER.map((r) => r.club), beaten: 3, signing: true, played: 7, won: 3, halfMinutes: 2 };
    const c = readCareer(stored(old))!;
    expect(c).toMatchObject({ version: 3, season: 1, played: 7, won: 3, halfMinutes: 2, signing: 'MCT' });
    expect(c.team.players.map((p) => p.name)).toEqual(LocalTeam.players.map((p) => p.name));
    expect(nextMatch(c)!.club).toBe(LADDER[3]!.club);
    expect(standings(c).find((r) => r.club === YOU)).toMatchObject({ played: 3, won: 3, points: 9 });
    expect(standings(c).find((r) => r.club === 'ASN')!.lost).toBeGreaterThan(0);
    expect(readCareer(stored(c))).toEqual(c);
    // Every club beaten: that was a season.
    const done = readCareer(stored({ ...old, beaten: 8, signing: false }))!;
    expect(seasonOver(done)).toBe(true);
    expect(nextSeason(done).season).toBe(2);
  });

  it('that makes no sense is no career, and odd values are put right', () => {
    const c = sign(afterMatch(startCareer(LocalTeam), 3, 0, five()), from('ASN-29'));
    for (const bad of [null, 1, 'x', {}, { ...c, version: 4 }, { ...c, clubs: [] }, { ...c, clubs: ['XXX'] }, { ...c, clubs: ['ASN', 'ASN'] }, { ...c, team: null }]) expect(readCareer(bad)).toBeNull();
    const odd = readCareer({ ...c, season: -3, halfMinutes: 'x', signing: 'RML', results: [{ goalsFor: 'a', goalsAgainst: -2 }, 7], growth: { 4: { focus: 'juggling', carry: { sho: 9 }, gained: { sho: 1.5, pas: 4 } }, 55: {} }, history: 'none' })!;
    expect(odd).toMatchObject({ season: 1, halfMinutes: 3, signing: null, results: [{ goalsFor: 0, goalsAgainst: 0 }], history: [] });
    expect(odd.growth).toEqual({ 4: { focus: 'defending', carry: {}, gained: { pas: 4 } } });
  });
});

describe('Ratings saved on the old scale', () => {
  it('are read on the new one, once', () => {
    const c = startCareer(LocalTeam);
    const old = (pac: number) => ({ ...c, version: 2, team: { ...c.team, players: c.team.players.map((p) => ({ ...p, attributes: { ...p.attributes, pac } })) } });
    const now = readCareer(JSON.parse(JSON.stringify(old(95))))!;
    expect(now.team.players.map((p) => p.attributes.pac)).toEqual(Array(5).fill(83));
    expect(readCareer(JSON.parse(JSON.stringify(now)))).toEqual(now);
  });
});

describe('names of the local players', () => {
  it('are all different', () => {
    expect(new Set(StreetPlayers.map((p) => p.name)).size).toBe(StreetPlayers.length);
  });

  it('replace the old nicknames in a saved career, and leave a name you gave yourself', () => {
    const c = startCareer(LocalTeam);
    const named = (i: number, name: string, nickname: string) => ({ ...c.team.players[i]!, name, nickname });
    const players = [named(0, '다막아', '다막아'), named(1, 'Budgeless', '캡틴'), named(2, '우리형', '우리형'), c.team.players[3]!, c.team.players[4]!];
    const now = readCareer(JSON.parse(JSON.stringify({ ...c, team: { ...c.team, players } })))!.team.players;
    expect(now.slice(0, 3).map((p) => [p.name, p.nickname])).toEqual([[LocalTeam.players[0]!.name, LocalTeam.players[0]!.nickname], [LocalTeam.players[1]!.name, '캡틴'], ['우리형', '우리형']]);
    expect(StreetPlayers.map(properName)).toEqual(StreetPlayers);
  });
});
