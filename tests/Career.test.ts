import { describe, expect, it } from 'vitest';
import { LADDER, LocalTeam, afterMatch, isChampion, nextMatch, readCareer, sign, signingFrom, startCareer, type Career } from '../src/application/Career';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { PlayerPool } from '../src/application/PlayerPool';
import { checkTeam, kitsClash } from '../src/domain/rules/RosterRules';

const from = (origin: string) => PlayerPool.find((p) => p.player.origin === origin)!;
const win = (c: Career): Career => sign(afterMatch(c, 2, 1), null);

describe('Career', () => {
  it('meets every club once, never on easier terms than the one before', () => {
    expect([...LADDER.map((r) => r.club)].sort()).toEqual(TeamCatalogue.map((t) => t.abbreviation).sort());
    const order = ['beginner', 'amateur', 'semiPro', 'pro'];
    const levels = LADDER.map((r) => order.indexOf(r.difficulty));
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
    expect(checkTeam(LocalTeam, '')).toEqual([]);
  });

  it('only a win opens the next club; a draw or a defeat is played again', () => {
    const c = startCareer(LocalTeam);
    const first = nextMatch(c)!.club;
    for (const [gf, ga] of [[1, 1], [0, 3]] as const) {
      const after = afterMatch(c, gf, ga);
      expect(nextMatch(after)!.club).toBe(first);
      expect(signingFrom(after)).toBeNull();
      expect(after).toMatchObject({ played: 1, won: 0, beaten: 0 });
    }
    const after = afterMatch(c, 1, 0);
    expect(after).toMatchObject({ played: 1, won: 1, beaten: 1 });
    expect(signingFrom(after)!.abbreviation).toBe(first);
    expect(nextMatch(after)!.club).toBe(LADDER[1]!.club);
  });

  it('a win lets you sign one player, of the beaten club only, in his own position', () => {
    const c = afterMatch(startCareer(LocalTeam), 1, 0);
    expect(sign(c, from('BSD-10'))).toBe(c); // not the club just beaten
    const signed = sign(c, from('ASN-7'));
    expect(signed.team.players.find((p) => p.role === 'ALA_L')!.origin).toBe('ASN-7');
    expect(signed.team.players).toHaveLength(5);
    expect(checkTeam(signed.team, '')).toEqual([]);
    expect(sign(signed, from('ASN-8'))).toBe(signed); // one signing a win
    expect(LocalTeam.players.some((p) => p.origin)).toBe(false);
  });

  it('beating every club ends it, and nothing after that counts', () => {
    let c = startCareer(LocalTeam);
    for (let i = 0; i < LADDER.length; i++) c = win(c);
    expect(isChampion(c)).toBe(true);
    expect(nextMatch(c)).toBeNull();
    expect(afterMatch(c, 5, 0)).toBe(c);
  });

  it('playing as a club leaves that club out', () => {
    const c = startCareer(DefaultHomeTeam);
    expect(c.clubs).not.toContain('MKU');
    expect(c.clubs).toHaveLength(LADDER.length - 1);
    expect(startCareer({ ...DefaultHomeTeam, name: '목요풋살' }).clubs).toContain('MKU');
  });

  it('no opponent wears a shirt like yours, whichever club’s colours you wear', () => {
    for (const mine of [LocalTeam, ...TeamCatalogue]) {
      let c = startCareer(mine);
      for (let next = nextMatch(c); next; c = win(c), next = nextMatch(c)) expect(kitsClash(next.team, mine), `${mine.abbreviation} v ${next.club}`).toBe(false);
    }
  });

  it('comes back from storage as it was, and nonsense is no career', () => {
    const c = sign(afterMatch(startCareer(LocalTeam), 3, 0), from('ASN-29'));
    expect(readCareer(JSON.parse(JSON.stringify(c)))).toEqual(c);
    for (const bad of [null, 1, 'x', {}, { ...c, version: 2 }, { ...c, clubs: [] }, { ...c, clubs: ['XXX'] }, { ...c, clubs: ['ASN', 'ASN'] }, { ...c, team: null }]) expect(readCareer(bad)).toBeNull();
    expect(readCareer({ ...c, beaten: 99, halfMinutes: 'x' })).toMatchObject({ beaten: LADDER.length, halfMinutes: 3 });
    expect(readCareer({ ...c, beaten: 0, signing: true })!.signing).toBe(false);
  });
});
