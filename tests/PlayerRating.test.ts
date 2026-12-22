import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/domain/events/EventBus';
import { emptyPlayerStats, ratePlayer, type PlayerMatchStats } from '../src/domain/rules/PlayerRating';
import { MatchStats } from '../src/application/MatchStats';
import { cpuMatch, DT } from './support/TestHarness';

const s = (o: Partial<PlayerMatchStats>): PlayerMatchStats => ({ ...emptyPlayerStats(), ...o });
const draw = { goalsFor: 1, goalsAgainst: 1 };

describe('Player rating', () => {
  it('is 6.0 for an unremarkable draw and stays within 3–10', () => {
    expect(ratePlayer(s({}), { role: 'PIV', ...draw })).toBe(6);
    expect(ratePlayer(s({ goals: 9 }), { role: 'PIV', goalsFor: 9, goalsAgainst: 0 })).toBe(10);
    expect(ratePlayer(s({ red: true, ownGoals: 3, fouls: 9 }), { role: 'FIX', goalsFor: 0, goalsAgainst: 6 })).toBe(3);
  });

  it('rewards goals, assists, saves and tackles; punishes fouls, cards and own goals', () => {
    const base = ratePlayer(s({}), { role: 'ALA_L', ...draw });
    const r = (o: Partial<PlayerMatchStats>) => ratePlayer(s(o), { role: 'ALA_L', ...draw });
    expect(r({ goals: 1 })).toBeGreaterThan(base + 1);
    expect(r({ assists: 1 })).toBeGreaterThan(base + 0.6);
    expect(r({ saves: 3 })).toBeGreaterThan(base + 0.8);
    expect(r({ tackles: 2 })).toBeGreaterThan(base + 0.4);
    expect(r({ fouls: 2, yellow: 1 })).toBeLessThan(base - 0.8);
    expect(r({ red: true })).toBeLessThan(base - 1.5);
    expect(r({ ownGoals: 1 })).toBeLessThan(base - 0.9);
  });

  it('judges passing by completion against 60 %, only from four passes', () => {
    const r = (passes: number, done: number) => ratePlayer(s({ passes, passesCompleted: done }), { role: 'FIX', ...draw });
    expect(r(3, 0)).toBe(6);
    expect(r(20, 19)).toBe(6.3);
    expect(r(20, 6)).toBe(5.8);
    expect(r(60, 60)).toBe(6.6); // capped
  });

  it('counts a win and a loss, and goals conceded against a keeper and a fixo only', () => {
    const base = (role: 'GK' | 'FIX' | 'PIV', goalsFor: number, goalsAgainst: number) => ratePlayer(s({}), { role, goalsFor, goalsAgainst });
    expect(base('PIV', 2, 1)).toBeGreaterThan(base('PIV', 1, 1));
    expect(base('PIV', 0, 1)).toBeLessThan(base('PIV', 1, 1));
    expect(base('GK', 0, 5)).toBeLessThan(base('PIV', 0, 5) - 1);
    expect(base('FIX', 0, 5)).toBeLessThan(base('PIV', 0, 5) - 0.4);
  });
});

describe('Per-player match stats', () => {
  it('credits a goal, and the assist to the player whose completed pass led to it', () => {
    const events = new EventBus();
    const stats = new MatchStats(events, (id) => (id < 5 ? 'home' : 'away'));
    events.publish('BallKicked', { playerId: 1, kind: 'pass', speed: 8 });
    events.publish('PassCompleted', { fromId: 1, toId: 2 });
    events.publish('BallKicked', { playerId: 2, kind: 'shot', speed: 20 });
    events.publish('GoalScored', { scoringSide: 'home', scorerId: 2, ownGoal: false, score: { home: 1, away: 0 } });
    events.flush();
    expect(stats.playerStats(2)).toMatchObject({ goals: 1, shots: 1, shotsOnTarget: 1 });
    expect(stats.playerStats(1)).toMatchObject({ assists: 1, passes: 1, passesCompleted: 1 });
  });

  it('gives no assist when another player touched the ball in between, or for an own goal', () => {
    const events = new EventBus();
    const stats = new MatchStats(events, (id) => (id < 5 ? 'home' : 'away'));
    events.publish('PassCompleted', { fromId: 1, toId: 2 });
    events.publish('BallKicked', { playerId: 7, kind: 'pass', speed: 8 });
    events.publish('GoalScored', { scoringSide: 'home', scorerId: 2, ownGoal: false, score: { home: 1, away: 0 } });
    events.publish('PassCompleted', { fromId: 3, toId: 4 });
    events.publish('GoalScored', { scoringSide: 'home', scorerId: 8, ownGoal: true, score: { home: 2, away: 0 } });
    events.flush();
    expect(stats.playerStats(1).assists).toBe(0);
    expect(stats.playerStats(3).assists).toBe(0);
    expect(stats.playerStats(8).ownGoals).toBe(1);
  });

  it('records a whole CPU match per player, adding up to the team totals', () => {
    const { coordinator, world } = cpuMatch(4);
    for (let i = 0; i < 120 / DT; i++) coordinator.step(DT);
    const st = coordinator.stats;
    for (const side of ['home', 'away'] as const) {
      const mine = world.players.filter((p) => p.side === side).map((p) => st.playerStats(p.id));
      const sum = (k: keyof PlayerMatchStats) => mine.reduce((n, p) => n + Number(p[k]), 0);
      expect(sum('shots')).toBe(st[side].shots);
      expect(sum('passes')).toBe(st[side].passes);
      expect(sum('tackles')).toBe(st[side].tackles);
      expect(sum('saves')).toBe(st[side].saves);
    }
  });
});
