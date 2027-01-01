import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import type { IPlayerController } from '../src/domain/interfaces/IPlayerController';
import { PlayerCommand } from '../src/domain/models/PlayerCommand';
import { cpuMatch, DT, humanMatch, runSteps } from './support/TestHarness';

/** Sprints in a fixed direction, whatever happens (to barge through a set-piece taker). */
class SprintThrough implements IPlayerController {
  readonly kind = 'ai' as const;
  private readonly cmd = new PlayerCommand();
  constructor(private readonly dx: number, private readonly dz: number) {}
  decide(): PlayerCommand {
    const cmd = this.cmd.reset();
    cmd.move.set(this.dx, this.dz);
    cmd.speedTier = 'sprint';
    return cmd;
  }
  onAttach(): void {}
  onDetach(): void {}
}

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
    for (let i = 0; i < 300 && goals.length === 0; i++) run(DT);
    expect(goals).toEqual([1]);
    expect(c.match.score).toEqual({ home: 1, away: 0 });
    expect(c.match.goals[0]?.scorerId).toBe(striker.id);

    const atGoal = { x: striker.position.x, z: striker.position.z };
    expect(striker.action.kind).toBe('celebrate');
    expect(striker.action.phase).toBe('active');
    expect(striker.action.celebrationStyle).not.toBeNull();
    run(0.7);
    expect(Math.hypot(striker.position.x - atGoal.x, striker.position.z - atGoal.z)).toBeGreaterThan(1.5);
    expect(striker.speed).toBeGreaterThan(2.5);
    run(0.64);
    expect(striker.action.phase).toBe('active');
    expect(striker.speed).toBeGreaterThan(2.5);
    run(0.7);
    expect(striker.action.phase).toBe('recover');
    expect(striker.speed).toBeLessThan(0.1);
    const atGesture = { x: striker.position.x, z: striker.position.z };
    input.hold('left');
    run(1);
    input.release('left');
    expect(striker.position.x).toBeCloseTo(atGesture.x);
    expect(striker.position.z).toBeCloseTo(atGesture.z);

    run(0.25);
    expect(c.match.phase).toBe('kickOff');
    expect(c.snapshot.restart.side).toBe('away');
    expect(goals).toEqual([1]);
  });

  it('turns a scoring player back into the pitch if their run meets the end line', () => {
    const rt = cpuMatch(18);
    const w = rt.world;
    const c = rt.coordinator;
    const striker = w.player(4);
    for (const p of w.players) if (p !== striker) p.placeAt(0, -8 + p.id * 1.6, 0);
    striker.placeAt(19.3, 8.7, 0);
    striker.drive(5, 0, 0);
    c.stageBall(20, 0, null);
    w.possession.release('shot', striker.id, 'home', c.simulationTime);
    w.ball.kick({ x: 21, y: 0, z: 0 });
    c.step(DT);
    expect(c.match.phase).toBe('goal');
    expect(striker.action.dirX).toBeLessThan(0);
    expect(striker.action.dirZ).toBeLessThan(0);
    for (let i = 0; i < 240; i++) {
      c.step(DT);
      expect(w.pitch.isOnPitch(striker.position)).toBe(true);
    }
    expect(striker.position.x).toBeLessThan(18.8);
    expect(striker.position.z).toBeLessThan(8.1);
  });

  it('picks from all three celebrations without repeating the previous goal', () => {
    const goalsFromSeed = (seed: number) => {
      const rt = cpuMatch(seed);
      const { coordinator: c, world: w } = rt;
      const scorer = w.player(4);
      const picks = [];
      for (let goal = 0; goal < 9; goal++) {
        for (const p of w.players) p.placeAt(3 + p.id * 0.6, -8 + p.id * 1.4, 0);
        scorer.placeAt(12, 0, 0);
        c.stageBall(20, 0, null);
        w.possession.release('shot', scorer.id, scorer.side, c.simulationTime);
        w.ball.kick({ x: 21, y: 0, z: 0 });
        c.step(DT);
        expect(c.match.phase).toBe('goal');
        picks.push(c.snapshot.players[scorer.id]!.celebrationStyle);
        runSteps(rt, c.match.goalCelebrationTime + 0.05);
        expect(c.snapshot.players[scorer.id]!.celebrationStyle).toBeNull();
      }
      return picks;
    };
    const picks = goalsFromSeed(71);
    expect(new Set(picks)).toEqual(new Set(['fistPump', 'armsSpread', 'armsUp']));
    expect(picks.every((style, i) => i === 0 || style !== picks[i - 1])).toBe(true);
    expect(goalsFromSeed(71)).toEqual(picks);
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

  it('a teammate running through the set-piece taker cannot push him off the ball', () => {
    // Seen in a CPU match: a team-mate ran across the keeper at a goal clearance, the push
    // moved him 1.5 m off the ball and he swung at thin air until the end of the half.
    const rt = cpuMatch(11);
    const c = rt.coordinator;
    runSteps(rt, 1.5);
    const w = rt.world;
    const keeper = w.team('away').getGoalkeeper()!;
    const goalX = w.ownGoalSign('away') * (w.pitch.halfLength - 1.2);
    c.match.awardRestart('goalClearance', 'away', goalX, 2.5);
    (c as unknown as { sys: { restarts: { beginSetPiece(): void } } }).sys.restarts.beginSetPiece();
    runSteps(rt, 0.95);
    expect(c.snapshot.restart.takerId).toBe(keeper.id);
    const spot = { x: keeper.position.x, z: keeper.position.z };
    const mate = w.team('away').getOutfieldPlayers()[0]!;
    mate.assignController(new SprintThrough(0, -1));
    mate.placeAt(spot.x, spot.z + 1.2, -Math.PI / 2);
    let maxDrift = 0;
    let taken = false;
    c.events.on('BallKicked', (e) => {
      if (e.playerId === keeper.id) taken = true;
    });
    for (let i = 0; i < Math.round(0.4 / DT) && !taken; i++) {
      c.step(DT);
      // He steps round the ball to face his man; what he may not do is be pushed away from it.
      const { ball } = w;
      if (c.match.phase === 'goalClearance') maxDrift = Math.max(maxDrift, Math.abs(Math.hypot(keeper.position.x - ball.position.x, keeper.position.z - ball.position.z) - GameplayConfig.deadBall.behind));
    }
    expect(maxDrift).toBeLessThan(0.05);
    runSteps(rt, 3);
    expect(taken).toBe(true);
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
    for (let i = 0; i < 60 && c.match.half < 2; i++) runSteps(rt, 1); // into the second half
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
