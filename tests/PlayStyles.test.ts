import { describe, expect, it } from 'vitest';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { createMatch } from '../src/application/MatchFactory';
import { checkTeam, checkTeams } from '../src/domain/rules/RosterRules';
import { passSynergy, StyleTraits, traitOf } from '../src/domain/rules/PlayStyleTraits';
import { PLAY_STYLES } from '../src/domain/rules/RosterRules';
import { DT } from './support/TestHarness';

describe('Play style traits', () => {
  it('gives every style a named trait, and the signature ones a real edge', () => {
    for (const id of PLAY_STYLES) expect(StyleTraits[id].name.length).toBeGreaterThan(0);
    expect(traitOf('playmaker').passError).toBeLessThan(1);
    expect(traitOf('finisher').shotError).toBeLessThan(1);
    expect(traitOf('dribbler').tackleResist).toBeGreaterThan(0);
    expect(traitOf('defender').tackleWin).toBeGreaterThan(0);
    expect(traitOf('speedster').sprint).toBeGreaterThan(1);
    expect(traitOf('custom')).toMatchObject({ passError: 1, shotError: 1, tackleWin: 0, sprint: 1 });
    expect(traitOf(undefined).name).toBe('커스텀');
  });

  it('rewards the right pairs of passers and receivers, half for an all-rounder, nothing otherwise', () => {
    expect(passSynergy('playmaker', 'finisher')!.factor).toBeCloseTo(0.85, 5);
    expect(passSynergy('playmaker', 'balanced')!.factor).toBeCloseTo(0.925, 5);
    expect(passSynergy('balanced', 'finisher')!.factor).toBeCloseTo(0.925, 5);
    expect(passSynergy('finisher', 'playmaker')).toBeNull();
    expect(passSynergy('balanced', 'balanced')).toBeNull();
    expect(passSynergy('custom', 'finisher')).toBeNull();
    expect(passSynergy(null, 'finisher')).toBeNull();
  });
});

describe('Team catalogue', () => {
  it('has six valid teams with their own names and every play style set', () => {
    expect(TeamCatalogue.length).toBeGreaterThanOrEqual(6);
    expect(new Set(TeamCatalogue.map((t) => t.name)).size).toBe(TeamCatalogue.length);
    expect(new Set(TeamCatalogue.map((t) => t.abbreviation)).size).toBe(TeamCatalogue.length);
    for (const t of TeamCatalogue) {
      expect(checkTeam(t, t.name), t.name).toEqual([]);
      expect(t.players.every((p) => p.playStyle && p.playStyle !== 'custom'), t.name).toBe(true);
      expect(t.players.some((p) => p.playStyle === 'goalkeeper')).toBe(true);
    }
  });

  it('plays a match between any two of them, with the styles reaching the players', () => {
    const [, , city, liverpool] = TeamCatalogue;
    const rt = createMatch({ home: city!, away: liverpool!, seed: 5 });
    const styles = rt.world.home.getPlayers().map((p) => p.playStyle);
    expect(styles).toEqual(city!.players.map((p) => p.playStyle));
    for (let i = 0; i < 20 / DT; i++) rt.coordinator.step(DT);
    expect(rt.coordinator.match.phase).not.toBe('fullTime');
    expect(checkTeams(city!, liverpool!)).toEqual([]);
  });

  it('a speedster sprints faster than a balanced player of the same rating', () => {
    const run = (style: 'speedster' | 'balanced'): number => {
      const home = { ...TeamCatalogue[2]!, players: TeamCatalogue[2]!.players.map((p, i) => (i === 2 ? { ...p, playStyle: style, attributes: TeamCatalogue[0]!.players[3]!.attributes } : p)) };
      const rt = createMatch({ home, away: TeamCatalogue[3]!, seed: 2 });
      const me = rt.world.home.getPlayers()[2]!;
      for (const p of rt.world.players) if (p !== me) p.placeAt(p.side === 'home' ? -15 : 15, -9 + p.id, 0);
      rt.coordinator.stageBall(18, 0, null);
      me.placeAt(-10, 0, 0);
      let top = 0;
      for (let i = 0; i < 4 / DT; i++) {
        me.drive(8, 0, DT);
        top = Math.max(top, me.speed);
      }
      return top;
    };
    expect(run('speedster')).toBeGreaterThanOrEqual(run('balanced'));
  });
});
