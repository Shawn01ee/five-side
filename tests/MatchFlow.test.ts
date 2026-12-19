import { describe, expect, it } from 'vitest';
import { cpuMatch, humanMatch, runSteps } from './support/TestHarness';

describe('Full match flow', () => {
  it('plays a CPU match from kick-off to full time with consistent scoring', () => {
    const rt = cpuMatch(1, 45);
    const c = rt.coordinator;
    const goals: string[] = [];
    let halfTime = 0;
    let finished = 0;
    c.events.on('GoalScored', (e) => goals.push(e.scoringSide));
    c.events.on('HalfTimeReached', () => halfTime++);
    c.events.on('MatchFinished', () => finished++);
    const firstHalfDirection = rt.world.home.attackDirection;
    let secondHalfDirection = firstHalfDirection;
    let steps = 0;
    while (c.match.phase !== 'fullTime' && steps < 120 * 200) {
      c.step(1 / 120);
      steps++;
      const s = c.snapshot;
      expect(Number.isFinite(s.ball.x + s.ball.y + s.ball.z)).toBe(true);
      if (s.half === 2) secondHalfDirection = rt.world.home.attackDirection;
    }
    expect(c.match.phase).toBe('fullTime');
    expect(halfTime).toBe(1);
    expect(finished).toBe(1);
    expect(secondHalfDirection).toBe(-firstHalfDirection);
    const score = c.match.score;
    expect(goals.filter((g) => g === 'home').length).toBe(score.home);
    expect(goals.filter((g) => g === 'away').length).toBe(score.away);
    expect(c.stats.home.passes + c.stats.away.passes).toBeGreaterThan(10);
    expect(c.stats.home.shots + c.stats.away.shots).toBeGreaterThan(0);
  });

  it('lets the user score: one goal, one event, kick-off to the other team', () => {
    const { runtime, input, run } = humanMatch(2);
    const c = runtime.coordinator;
    const w = runtime.world;
    const goals: number[] = [];
    c.events.on('GoalScored', (e) => goals.push(e.score.home));
    input.hold('shortPass');
    run(0.02);
    input.release('shortPass');
    run(0.5);
    expect(c.match.phase).toBe('inPlay');

    // Arrange a clear chance: striker in front of goal, everyone else far away.
    const striker = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    for (const p of w.players) if (p !== striker) p.placeAt(-16 + p.id * 0.4, -8 + p.id * 1.6, 0);
    striker.placeAt(13.5, 0.5, 0);
    w.ball.placeAt(13.9, 0.5);
    w.possession.gainControl(striker.id, 'home', c.simulationTime);
    run(0.1);
    expect(c.snapshot.controlledPlayerId).toBe(striker.id);

    input.hold('shoot');
    run(0.35);
    input.release('shoot');
    run(2.5);
    expect(goals).toEqual([1]);
    expect(c.match.score).toEqual({ home: 1, away: 0 });
    expect(c.match.goals[0]?.scorerId).toBe(striker.id);

    run(2);
    expect(c.match.phase).toBe('kickOff');
    expect(c.snapshot.restart.side).toBe('away');
    expect(goals).toEqual([1]);
  });

  it('restarts with a kick-in after the ball crosses the touchline', () => {
    const { runtime, input, run } = humanMatch(3);
    const c = runtime.coordinator;
    const w = runtime.world;
    input.hold('shortPass');
    run(0.02);
    input.release('shortPass');
    run(0.4);
    const owner = w.team('away').getOutfieldPlayers()[0]!;
    for (const p of w.players) if (p !== owner) p.placeAt(-10, -5 + p.id, 0);
    owner.placeAt(0, 8, Math.PI / 2);
    w.ball.placeAt(0, 9.2);
    w.possession.release('loose', owner.id, 'away', c.simulationTime);
    w.ball.kick({ x: 0, y: 0, z: 6 });
    run(0.6);
    expect(c.match.phase).toBe('kickIn');
    expect(c.snapshot.restart.side).toBe('home');
    run(1.2);
    expect(c.snapshot.possession.state).toBe('dead');
    expect(c.snapshot.restart.takerReady).toBe(true);
    const taker = c.snapshot.restart.takerId!;
    expect(w.player(taker).side).toBe('home');
    expect(c.snapshot.controlledPlayerId).toBe(taker);
  });

  it('pauses the simulation and resumes it', () => {
    const rt = cpuMatch(4);
    const c = rt.coordinator;
    runSteps(rt, 2);
    const clock = c.match.clockSeconds;
    const ball = { ...c.snapshot.ball };
    c.pause();
    runSteps(rt, 2);
    expect(c.match.clockSeconds).toBe(clock);
    expect(c.snapshot.ball).toEqual(ball);
    c.resume();
    runSteps(rt, 1);
    expect(c.match.clockSeconds).toBeGreaterThan(clock);
  });

  it('a rematch clears score, statistics, ends and possession', () => {
    const rt = cpuMatch(1, 20);
    const c = rt.coordinator;
    runSteps(rt, 30); // into the second half
    expect(c.match.half).toBe(2);
    c.restartMatch();
    expect(c.match.score).toEqual({ home: 0, away: 0 });
    expect(c.match.half).toBe(1);
    expect(c.match.phase).toBe('kickOff');
    expect(c.stats.home.passes + c.stats.away.passes).toBe(0);
    expect(rt.world.home.attackDirection).toBe(1);
    expect(c.snapshot.possession.state).toBe('dead');
    for (const p of rt.world.players) expect(p.stamina).toBe(1);
  });
});
