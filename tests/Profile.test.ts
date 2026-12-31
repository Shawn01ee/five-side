import { describe, expect, it } from 'vitest';
import { AXES, KEPT_MATCHES, addMatch, analyse, emptyProfile, matchesPlayed, readProfile, scoresOf, type MatchRecord, type Profile } from '../src/application/Profile';
import { PlayTally, noPlay, type PlayCounts } from '../src/application/PlayTally';
import { EventBus } from '../src/domain/events/EventBus';
import { DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import { copyMatchSnapshot, createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { DT } from './support/TestHarness';

/** A match of exactly average play at every side. */
const average: PlayCounts = { shots: 100, onTarget: 43, goals: 31, passes: 1000, passesCompleted: 580, chances: 65, losses: 70, tackleTries: 100, tackles: 22 };
const match = (play: Partial<PlayCounts> = {}, more: Partial<MatchRecord> = {}): MatchRecord => ({ at: 1, opponent: 'X', goalsFor: 2, goalsAgainst: 1, difficulty: 'semiPro', career: false, run: false, play: { ...noPlay(), ...play }, ...more });
const profile = (...ms: MatchRecord[]): Profile => ms.reduce(addMatch, emptyProfile());
const score = (c: PlayCounts, id: string): number => scoresOf(c).find((s) => s.axis.id === id)!.score;

describe('Play tally', () => {
  const setup = (mine: number[]) => {
    const bus = new EventBus();
    const tally = new PlayTally(bus, (id) => mine.includes(id));
    const kick = (playerId: number, kind: 'pass' | 'shot'): void => bus.publish('BallKicked', { playerId, kind: kind as never, speed: 10 });
    return { bus, tally, kick };
  };

  it('counts my shots, and a goal or a save once as on target', () => {
    const { bus, tally, kick } = setup([1]);
    kick(1, 'shot');
    bus.publish('ShotSaved', { goalkeeperId: 9, caught: false, speed: 9, diving: true });
    kick(2, 'shot'); // a teammate's rebound is his
    bus.publish('GoalScored', { scoringSide: 'home', scorerId: 2, ownGoal: false, score: { home: 1, away: 0 } });
    kick(1, 'shot');
    bus.publish('GoalScored', { scoringSide: 'home', scorerId: 1, ownGoal: false, score: { home: 2, away: 0 } });
    bus.flush();
    expect(tally.counts).toMatchObject({ shots: 2, onTarget: 2, goals: 1 });
  });

  it('a pass is mine although control has jumped to the receiver; his shot makes it a chance', () => {
    const { bus, tally, kick } = setup([1]);
    kick(1, 'pass');
    bus.publish('PassCompleted', { fromId: 1, toId: 2 });
    kick(2, 'shot');
    kick(1, 'pass');
    bus.publish('PassCompleted', { fromId: 1, toId: 2 });
    kick(2, 'pass'); // passed on: no chance
    kick(1, 'pass'); // never arrives
    kick(7, 'pass');
    bus.publish('PassCompleted', { fromId: 7, toId: 8 }); // theirs
    bus.flush();
    expect(tally.counts).toMatchObject({ passes: 3, passesCompleted: 2, chances: 1, shots: 0 });
  });

  it('counts tackles won, balls lost, and the tackles that missed', () => {
    const { bus, tally } = setup([1]);
    const before = createMatchSnapshot(10);
    const after = createMatchSnapshot(10);
    before.players.forEach((p, i) => (p.id = i));
    after.players.forEach((p, i) => (p.id = i));
    after.players[1]!.action = 'tackle';
    after.players[2]!.action = 'slide';
    tally.afterStep(before, after);
    tally.afterStep(after, after); // still the same tackle
    bus.publish('TackleWon', { tacklerId: 1, victimId: 7, slide: false });
    bus.publish('TackleWon', { tacklerId: 7, victimId: 1, slide: false });
    bus.publish('TackleWon', { tacklerId: 2, victimId: 7, slide: false });
    bus.flush();
    expect(tally.counts).toMatchObject({ tackleTries: 1, tackles: 1, losses: 1 });
  });

  it('agrees with the match statistics when a whole team is counted', () => {
    const rt = createMatch({ home: DefaultHomeTeam, away: DefaultHomeTeam, seed: 11, halfDurationSeconds: 60 });
    const c = rt.coordinator;
    const tally = new PlayTally(c.events, (id) => rt.world.player(id).side === 'home');
    const before = createMatchSnapshot(10);
    for (let i = 0; i < 200 / DT && c.match.phase !== 'fullTime'; i++) {
      copyMatchSnapshot(c.snapshot, before);
      c.step(DT);
      tally.afterStep(before, c.snapshot);
    }
    const t = tally.counts;
    expect({ shots: t.shots, onTarget: t.onTarget, passes: t.passes, passesCompleted: t.passesCompleted, tackles: t.tackles }).toEqual({
      shots: c.stats.home.shots, onTarget: c.stats.home.shotsOnTarget, passes: c.stats.home.passes, passesCompleted: c.stats.home.passesCompleted, tackles: c.stats.home.tackles,
    });
    expect(t.passes).toBeGreaterThan(5);
    expect(t.tackleTries).toBeGreaterThanOrEqual(t.tackles);
  });
});

describe('Profile', () => {
  it('the CPU’s average play scores 50 on every side, and so does no play at all', () => {
    for (const s of scoresOf(average)) expect(s.score, s.axis.id).toBeGreaterThanOrEqual(48);
    for (const s of scoresOf(average)) expect(s.score, s.axis.id).toBeLessThanOrEqual(52);
    expect(scoresOf(noPlay()).map((s) => [s.score, s.enough, s.share])).toEqual(AXES.map(() => [50, false, null]));
  });

  it('better play scores higher, within 0 to 100, and one lucky shot proves nothing', () => {
    expect(score({ ...average, passesCompleted: 800 }, 'pass')).toBeGreaterThan(70);
    expect(score({ ...average, losses: 200 }, 'keep')).toBeLessThan(20);
    expect(score({ ...average, goals: 100, onTarget: 100 }, 'finish')).toBe(100);
    const lucky = scoresOf({ ...noPlay(), shots: 1, onTarget: 1, goals: 1 }).find((s) => s.axis.id === 'finish')!;
    expect(lucky.enough).toBe(false);
    expect(lucky.score).toBeLessThan(65);
  });

  it('adds matches up, keeps the newest first and forgets only the details of old ones', () => {
    let p = profile(match({}, { goalsFor: 1, goalsAgainst: 1 }), match({}, { goalsFor: 0, goalsAgainst: 2 }));
    expect(p).toMatchObject({ won: 0, drawn: 1, lost: 1, goalsFor: 1, goalsAgainst: 3 });
    for (let i = 0; i < KEPT_MATCHES + 5; i++) p = addMatch(p, match({ shots: 1 }, { at: 100 + i }));
    expect(p.recent).toHaveLength(KEPT_MATCHES);
    expect(p.recent[0]!.at).toBe(100 + KEPT_MATCHES + 4);
    expect(p.total.shots).toBe(KEPT_MATCHES + 5);
    expect(matchesPlayed(p)).toBe(KEPT_MATCHES + 7);
  });

  it('names the strongest and weakest side, and stays silent without enough play', () => {
    const said = analyse(profile(match({ ...average, passesCompleted: 850, losses: 200 })));
    expect(said.find((i) => i.kind === 'good')!.title).toContain('패스');
    expect(said.find((i) => i.kind === 'work')!.title).toContain('볼 지키기');
    expect(analyse(profile(match({ shots: 2, onTarget: 2, goals: 2 }))).map((i) => i.kind)).toEqual(['note']);
    expect(analyse(profile(match(average))).map((i) => i.kind)).toEqual(['note']);
  });

  it('compares recent form with the matches before it', () => {
    const poor = match({ ...average, passesCompleted: 400 });
    const good = match({ ...average, passesCompleted: 800 });
    const trend = analyse(profile(poor, poor, good, good, good, good, good)).find((i) => i.kind === 'rise')!;
    expect(trend.title).toContain('패스');
    expect(trend.text).toContain('40%');
    expect(trend.text).toContain('80%');
    expect(analyse(profile(good, good, good)).some((i) => i.kind === 'rise' || i.kind === 'fall')).toBe(false);
  });

  it('comes back from storage as it was; nonsense is an empty profile', () => {
    const p = profile(match(average, { at: 1_798_000_000_000 }), match({}, { career: true, difficulty: 'pro' }));
    expect(readProfile(JSON.parse(JSON.stringify(p)))).toEqual(p);
    for (const bad of [null, 'x', {}, { version: 9 }]) expect(readProfile(bad)).toEqual(emptyProfile());
    const odd = readProfile({ ...p, won: -3, total: { shots: 2, goals: 9, onTarget: 'x' }, recent: [null, 5, {}] });
    expect(odd).toMatchObject({ won: 0, total: { shots: 2, goals: 0, onTarget: 0 } });
    expect(odd.recent).toHaveLength(1);
  });
});
