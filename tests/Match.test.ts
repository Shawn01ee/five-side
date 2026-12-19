import { describe, expect, it } from 'vitest';
import { Match } from '../src/domain/entities/Match';

const timing = { halfDurationSeconds: 10, displayMinutesPerHalf: 20, goalCelebrationTime: 2, halfTimeDuration: 1 };
const tick = (m: Match, seconds: number): string[] => {
  const transitions: string[] = [];
  for (let t = 0; t < seconds - 1e-9; t += 0.01) {
    const r = m.tick(0.01);
    if (r) transitions.push(r);
  }
  return transitions;
};

describe('Match state machine', () => {
  it('only runs the clock in live phases and scales the display clock', () => {
    const m = new Match(timing, 'home');
    tick(m, 3);
    expect(m.clockSeconds).toBe(0); // kick-off not taken yet
    m.startPlay();
    tick(m, 5);
    expect(m.clockSeconds).toBeCloseTo(5, 5);
    expect(m.displayMinutes).toBeCloseTo(10, 3);
  });

  it('pauses and resumes without advancing time', () => {
    const m = new Match(timing, 'home');
    m.startPlay();
    tick(m, 2);
    m.pause();
    tick(m, 5);
    expect(m.clockSeconds).toBeCloseTo(2, 5);
    m.resume();
    tick(m, 1);
    expect(m.clockSeconds).toBeCloseTo(3, 5);
  });

  it('goes to half-time, starts the second half with the other side, then full time', () => {
    const m = new Match(timing, 'home');
    m.startPlay();
    expect(tick(m, 10.05)).toContain('halfTimeReached');
    expect(m.phase).toBe('halfTime');
    expect(tick(m, 1.05)).toContain('secondHalfStart');
    expect(m.half).toBe(2);
    expect(m.restart?.side).toBe('away');
    m.startPlay();
    expect(tick(m, 10.05)).toContain('fullTimeReached');
    expect(m.phase).toBe('fullTime');
  });

  it('records a goal once and rejects goals when the ball is not live', () => {
    const m = new Match(timing, 'home');
    expect(m.recordGoal('home', 1, 'A', false)).toBe(false); // still kick-off
    m.startPlay();
    expect(m.recordGoal('home', 1, 'A', false)).toBe(true);
    expect(m.recordGoal('home', 1, 'A', false)).toBe(false); // already celebrating
    expect(m.score).toEqual({ home: 1, away: 0 });
    expect(m.goals).toHaveLength(1);
    expect(tick(m, 2.05)).toContain('goalCelebrationOver');
  });

  it('awards restarts only from open play', () => {
    const m = new Match(timing, 'home');
    expect(m.awardRestart('kickIn', 'away', 3, 10)).toBe(false);
    m.startPlay();
    expect(m.awardRestart('kickIn', 'away', 3, 10)).toBe(true);
    expect(m.phase).toBe('kickIn');
    expect(m.isRestartPhase).toBe(true);
  });

  it('restartMatch clears score, goals, clock and half', () => {
    const m = new Match(timing, 'home');
    m.startPlay();
    m.recordGoal('away', 7, 'B', false);
    tick(m, 3);
    m.restartMatch();
    expect(m.score).toEqual({ home: 0, away: 0 });
    expect(m.goals).toHaveLength(0);
    expect(m.clockSeconds).toBe(0);
    expect(m.half).toBe(1);
    expect(m.phase).toBe('kickOff');
  });
});
