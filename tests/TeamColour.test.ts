import { describe, expect, it } from 'vitest';
import { TeamCatalogue } from '../src/application/ClubRosters';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { LocalTeam } from '../src/application/LocalTeam';
import { PlayerPool, SeasonPool } from '../src/application/PlayerPool';
import { SeasonTeams } from '../src/application/SeasonTeams';
import { COLOUR_BONUS, teamColours, withColours } from '../src/application/TeamColour';
import type { PlayerSetup, TeamSetup } from '../src/domain/models/TeamSetup';
import { checkTeam, signPlayer } from '../src/domain/rules/RosterRules';

const from = (origin: string): PlayerSetup => PlayerPool.find((p) => p.player.origin === origin)!.player;
/** The local five with these cards in the first outfield places. */
const squad = (...origins: string[]): TeamSetup => {
  let players: readonly PlayerSetup[] = LocalTeam.players;
  origins.forEach((o, i) => {
    const at = from(o).role === 'GK' ? 0 : i + 1;
    const p = signPlayer(players, at, from(o));
    players = players.map((x, j) => (j === at ? p : x));
  });
  return { ...LocalTeam, players };
};
const bonusOf = (t: TeamSetup, id: string): number => teamColours(t.players).find((c) => c.id === id && c.kind !== 'complete')?.bonus ?? 0;

describe('Season teams', () => {
  it('are valid sides of five, each with a country for every player', () => {
    expect(SeasonTeams.length).toBeGreaterThanOrEqual(20);
    expect(new Set(SeasonTeams.map((t) => t.id)).size).toBe(SeasonTeams.length);
    for (const t of SeasonTeams) {
      expect(checkTeam(t.team, t.id), t.id).toEqual([]);
      expect(t.nations, t.id).toHaveLength(5);
      expect(t.id, t.id).toMatch(/^[A-Z]{3}\d{2}$/);
    }
  });

  it('the same man is not the same card: his ratings change with the season', () => {
    const ronaldu = ['MKU-7', 'RML15-7', 'POR16-7'].map((o) => from(o));
    expect(new Set(ronaldu.map((p) => p.name)).size).toBe(1);
    expect(new Set(ronaldu.map((p) => JSON.stringify(p.attributes))).size).toBe(3);
    const messh = SeasonPool.filter((c) => c.player.name === from('BSD-10').name);
    expect(messh.length).toBeGreaterThanOrEqual(3);
    expect(from('PSG23-30').attributes.pac).toBeLessThan(from('BSD15-10').attributes.pac);
  });
});

describe('Team colours', () => {
  it('two of a club light it up, and every one more makes it stronger', () => {
    expect(bonusOf(squad('RML15-7'), 'RML')).toBe(0);
    expect(bonusOf(squad('RML15-7', 'RML02-5'), 'RML')).toBe(COLOUR_BONUS[2]);
    expect(bonusOf(squad('RML15-7', 'RML02-5', 'RML-11'), 'RML')).toBe(COLOUR_BONUS[3]);
    const steps = [2, 3, 4, 5].map((n) => COLOUR_BONUS[n]!);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('a country counts across clubs and seasons, and beside the club', () => {
    const t = squad('THS-7', 'KOR02-21', 'KOR22-18');
    expect(bonusOf(t, 'KOR')).toBe(COLOUR_BONUS[3]);
    expect(bonusOf(squad('RML15-7', 'POR16-20'), 'POR')).toBe(COLOUR_BONUS[2]);
  });

  it('only those who share it get better, on its own ratings, and never beyond 99', () => {
    const t = squad('KOR02-21', 'KOR02-6');
    const after = withColours(t);
    const korea = teamColours(t.players).find((c) => c.id === 'KOR')!;
    t.players.forEach((p, i) => {
      const local = teamColours(t.players).filter((c) => c.id !== 'KOR' && c.members.includes(i));
      for (const k of korea.keys) {
        const extra = local.filter((c) => c.keys.includes(k)).reduce((a, c) => a + c.bonus, 0);
        const own = korea.members.includes(i) ? korea.bonus : 0;
        if (p.role !== 'GK') expect(after.players[i]!.attributes[k]).toBe(Math.min(99, p.attributes[k] + own + extra));
      }
    });
    expect(t.players[1]!.attributes).toEqual(from('KOR02-21').attributes); // the squad itself stays as it was
    for (const s of SeasonTeams) for (const p of withColours(s.team).players) for (const v of Object.values(p.attributes)) expect(v).toBeLessThanOrEqual(99);
  });

  it('a keeper gets better at keeping', () => {
    const t = SeasonTeams.find((s) => s.id === 'KOR02')!.team;
    expect(withColours(t).players[0]!.attributes.han).toBeGreaterThan(t.players[0]!.attributes.han);
    expect(withColours(t).players[0]!.attributes.pac).toBe(t.players[0]!.attributes.pac);
  });

  it('every ready-made side is a complete side, and so are five friends of your own', () => {
    for (const t of [...TeamCatalogue, LocalTeam, ...SeasonTeams.map((s) => s.team)]) expect(teamColours(t.players).some((c) => c.kind === 'complete'), t.name).toBe(true);
    const friends = { ...DefaultHomeTeam, players: DefaultHomeTeam.players.map((p, i) => ({ ...p, name: `친구${i}` })) };
    const colours = teamColours(friends.players);
    expect(colours.map((c) => c.id)).toContain('OWN');
    expect(colours.some((c) => c.kind === 'complete')).toBe(true);
    expect(teamColours(squad('RML15-7').players).some((c) => c.kind === 'complete')).toBe(false);
  });
});
