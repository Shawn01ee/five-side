import { describe, expect, it } from 'vitest';
import { cpuMatch, DT } from './support/TestHarness';
import { Match, type MatchTiming, type MatchTransition } from '../src/domain/entities/Match';
import { createMatch } from '../src/application/MatchFactory';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';

const timing = (extra: number): MatchTiming => ({
  halfDurationSeconds: 10,
  displayMinutesPerHalf: 20,
  goalCelebrationTime: 3.2,
  halfTimeDuration: 4,
  extraHalfDurationSeconds: extra,
  displayMinutesPerExtraHalf: 5,
});

/** Plays a match to the end (kicking off whenever the match waits for it) and lists every transition. */
const play = (match: Match, goalsAt: ReadonlyArray<number> = []): MatchTransition[] => {
  const seen: MatchTransition[] = [];
  let t = 0;
  for (let i = 0; i < 20000 && match.phase !== 'fullTime'; i++) {
    if (match.phase === 'kickOff') match.startPlay();
    if (goalsAt.includes(i)) match.recordGoal('home', null, '', false);
    const transition = match.tick(0.01);
    if (transition === 'goalCelebrationOver') match.beginKickOff('away'); // the coordinator's job
    if (transition) seen.push(transition);
    t += 0.01;
  }
  expect(t).toBeLessThan(200);
  return seen;
};

describe('Extra time', () => {
  it('a level match with extra time plays two shorter halves, then ends', () => {
    const match = new Match(timing(5));
    const seen = play(match);
    expect(seen).toEqual(['halfTimeReached', 'secondHalfStart', 'extraTimeReached', 'extraHalfStart', 'halfTimeReached', 'extraHalfStart', 'fullTimeReached']);
    expect(match.half).toBe(4);
    expect(match.phase).toBe('fullTime');
    expect(match.clockSeconds).toBeCloseTo(5, 1);
  });

  it('a match without extra time ends level after the second half, as it always did', () => {
    const seen = play(new Match(timing(0)));
    expect(seen).toEqual(['halfTimeReached', 'secondHalfStart', 'fullTimeReached']);
  });

  it('a match that is not level after the second half ends there', () => {
    const match = new Match(timing(5));
    // a goal in the first half
    const seen = play(match, [100]);
    expect(seen).toContain('fullTimeReached');
    expect(seen).not.toContain('extraTimeReached');
    expect(match.half).toBe(2);
  });

  it('shows extra-time minutes after the regulation 40', () => {
    const match = new Match(timing(5));
    let atStartOfExtra = -1;
    let atEnd = -1;
    for (let i = 0; i < 20000 && match.phase !== 'fullTime'; i++) {
      if (match.phase === 'kickOff') match.startPlay();
      const transition = match.tick(0.01);
      if (transition === 'extraHalfStart' && match.half === 3) atStartOfExtra = match.displayMinutes;
    }
    atEnd = match.displayMinutes;
    expect(atStartOfExtra).toBeCloseTo(40, 0);
    expect(atEnd).toBeCloseTo(50, 0);
  });

  it('a rematch starts again from the first half', () => {
    const match = new Match(timing(5));
    play(match);
    match.restartMatch();
    expect(match.half).toBe(1);
    expect(match.phase).toBe('kickOff');
  });
});

describe('Extra time in a played match', () => {
  it('announces extra time, switches ends for each extra half, and finishes once', () => {
    // Very short halves make a level score likely; take the first seed that is level after regulation.
    for (let seed = 1; seed <= 40; seed++) {
      const rt = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed, halfDurationSeconds: 6, extraTime: true });
      const c = rt.coordinator;
      const log: string[] = [];
      c.events.on('HalfTimeReached', () => log.push('half'));
      c.events.on('SecondHalfStarted', () => log.push('second'));
      c.events.on('ExtraTimeReached', () => log.push('extra?'));
      c.events.on('ExtraTimeStarted', (e) => log.push(`extra${e.half}`));
      c.events.on('MatchFinished', () => log.push('end'));
      const dirs: number[] = [];
      c.events.on('ExtraTimeStarted', () => dirs.push(rt.world.attackDirection('home')));
      for (let i = 0; i < 80 / DT && c.match.phase !== 'fullTime'; i++) c.step(DT);
      expect(c.match.phase).toBe('fullTime');
      if (!log.includes('extra?')) continue;
      expect(log).toEqual(['half', 'second', 'extra?', 'extra3', 'half', 'extra4', 'end']);
      expect(dirs.length).toBe(2);
      expect(dirs[0]).not.toBe(dirs[1]);
      return;
    }
    throw new Error('no seed was level after regulation');
  });

  it('is off unless the match asks for it (tests, self-play and the menu background match end as before)', () => {
    const rt = cpuMatch(1, 6);
    for (let i = 0; i < 40 / DT && rt.coordinator.match.phase !== 'fullTime'; i++) rt.coordinator.step(DT);
    expect(rt.coordinator.match.half).toBe(2);
  });
});
