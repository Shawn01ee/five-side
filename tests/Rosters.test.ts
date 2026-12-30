import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import type { TeamSetup } from '../src/domain/models/TeamSetup';
import { assignRole, checkTeam, checkTeams, repairTeam } from '../src/domain/rules/RosterRules';
import { LocalRosterRepository, type KeyValueStore } from '../src/infrastructure/LocalRosterRepository';

const defaults = { home: DefaultHomeTeam, away: DefaultAwayTeam };
const KEY = 'five-side.rosters';

class MemoryStore implements KeyValueStore {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

const renamed = (team: TeamSetup, names: readonly string[]): TeamSetup => ({
  ...team,
  name: '목요풋살',
  players: team.players.map((p, i) => ({ ...p, name: names[i] ?? p.name })),
});

describe('Roster storage', () => {
  it('returns the defaults when nothing is stored', () => {
    const repo = new LocalRosterRepository(new MemoryStore(), defaults);
    const loaded = repo.load();
    expect(loaded.recovered).toBe(false);
    expect(loaded.rosters.home.name).toBe(DefaultHomeTeam.name);
  });

  it('saves and loads friends’ names unchanged', () => {
    const store = new MemoryStore();
    const repo = new LocalRosterRepository(store, defaults);
    const home = renamed(DefaultHomeTeam, ['민수', '지훈', '태양', '도윤', '서준']);
    expect(repo.save({ home, away: DefaultAwayTeam })).toBe(true);
    const loaded = new LocalRosterRepository(store, defaults).load();
    expect(loaded.recovered).toBe(false);
    expect(loaded.rosters.home.name).toBe('목요풋살');
    expect(loaded.rosters.home.players.map((p) => p.name)).toEqual(['민수', '지훈', '태양', '도윤', '서준']);
  });

  it('falls back to the defaults on corrupt JSON or an unknown version', () => {
    const store = new MemoryStore();
    store.setItem(KEY, '{not json');
    expect(new LocalRosterRepository(store, defaults).load()).toMatchObject({ recovered: true, rosters: defaults });
    store.setItem(KEY, JSON.stringify({ version: 99, teams: {} }));
    expect(new LocalRosterRepository(store, defaults).load()).toMatchObject({ recovered: true, rosters: defaults });
  });

  it('repairs bad fields one by one and keeps the good ones', () => {
    const store = new MemoryStore();
    const home = renamed(DefaultHomeTeam, ['민수']) as unknown as Record<string, unknown>;
    const players = (home.players as Record<string, unknown>[]).map((p) => ({ ...p }));
    players[1] = { ...players[1], shirtNumber: 'seven', height: 9, attributes: { pac: 500 } };
    store.setItem(KEY, JSON.stringify({ version: 1, teams: { home: { ...home, players, formationId: 'nope' }, away: DefaultAwayTeam } }));
    const loaded = new LocalRosterRepository(store, defaults).load();
    expect(loaded.recovered).toBe(true);
    const p = loaded.rosters.home.players;
    expect(p[0]?.name).toBe('민수');
    expect(p[1]?.shirtNumber).toBe(DefaultHomeTeam.players[1]?.shirtNumber);
    expect(p[1]?.height).toBeLessThanOrEqual(1.95);
    expect(p[1]?.attributes.pac).toBe(94); // 99 on the scale of version 1
    expect(loaded.rosters.home.formationId).toBe(DefaultHomeTeam.formationId);
  });

  it('reads teams from the old scale once, and leaves what was stored alone', () => {
    const store = new MemoryStore();
    const players = DefaultHomeTeam.players.map((p) => ({ ...p, attributes: { ...p.attributes, pac: 95, sho: 80 } }));
    const text = JSON.stringify({ version: 1, teams: { home: { ...DefaultHomeTeam, players }, away: DefaultAwayTeam } });
    store.setItem(KEY, text);
    const repo = new LocalRosterRepository(store, defaults);
    const first = repo.load().rosters;
    expect(first.home.players.map((p) => [p.attributes.pac, p.attributes.sho])).toEqual(Array(5).fill([83, 60]));
    repo.save(first);
    expect(repo.load()).toEqual({ rosters: first, recovered: false });
    expect(store.getItem(KEY)).toBe(text);
  });

  it('never throws when storage is unavailable', () => {
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const repo = new LocalRosterRepository(broken, defaults);
    expect(repo.load().rosters).toBe(defaults);
    expect(repo.save(defaults)).toBe(false);
    expect(new LocalRosterRepository(null, defaults).save(defaults)).toBe(false);
  });
});

describe('Roster rules', () => {
  it('swaps the selected roles without reordering players or changing the saved roster', () => {
    const players = DefaultHomeTeam.players.map((player) => ({ ...player }));
    const keeper = players.find((p) => p.role === 'GK')!;
    const pivot = players.find((p) => p.role === 'PIV')!;
    assignRole(players, pivot, 'GK');
    expect(keeper.role).toBe('PIV');
    expect(pivot.role).toBe('GK');
    expect(players.map((p) => p.name)).toEqual(DefaultHomeTeam.players.map((p) => p.name));
    expect(checkTeam({ ...DefaultHomeTeam, players }, '홈')).toEqual([]);
    assignRole(players, keeper, 'GK');
    expect(players).toEqual(DefaultHomeTeam.players);
  });

  it('accepts the default teams', () => {
    expect(checkTeams(DefaultHomeTeam, DefaultAwayTeam).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('rejects duplicate roles, duplicate numbers and empty names', () => {
    const players = DefaultHomeTeam.players.map((p) => ({ ...p }));
    players[2] = { ...players[2]!, role: 'FIX', shirtNumber: players[1]!.shirtNumber, name: '  ' };
    const errors = checkTeam({ ...DefaultHomeTeam, players }, '홈').map((i) => i.message);
    expect(errors.some((m) => m.includes('픽소'))).toBe(true);
    expect(errors.some((m) => m.includes('등번호'))).toBe(true);
    expect(errors.some((m) => m.includes('이름이 비었습니다'))).toBe(true);
  });

  it('warns when both kits look alike', () => {
    const away = { ...DefaultAwayTeam, kit: { ...DefaultAwayTeam.kit, primary: DefaultHomeTeam.kit.primary } };
    const issues = checkTeams(DefaultHomeTeam, away);
    expect(issues.some((i) => i.level === 'warning')).toBe(true);
    expect(issues.some((i) => i.level === 'error')).toBe(false);
  });

  it('replaces a stored team whose line-up is no longer valid', () => {
    const players = DefaultHomeTeam.players.map((p) => ({ ...p, role: 'GK' }));
    const result = repairTeam({ ...DefaultHomeTeam, players }, DefaultHomeTeam);
    expect(result.repaired).toBe(true);
    expect(result.team).toBe(DefaultHomeTeam);
  });
});
