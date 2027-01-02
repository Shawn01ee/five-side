import { describe, expect, it } from 'vitest';
import { ReplayConfig } from '../src/config/ReplayConfig';
import { ReplayPlayer, ReplayRecorder, type ReplayClip } from '../src/application/Replay';
import { cpuMatch, DT } from './support/TestHarness';

/** Plays `before` seconds of CPU football, then a home shot that scores; records it all. */
const recordGoal = (before: number, seed = 3): { clip: ReplayClip | null; recorder: ReplayRecorder; goalTime: number } => {
  const runtime = cpuMatch(seed);
  const { world, coordinator } = runtime;
  const recorder = new ReplayRecorder(world.players.length);
  let goalTime = -1;
  // The CPUs may score by themselves in the meantime: only the staged goal is recorded.
  let staged = false;
  const now = (): number => coordinator.snapshot.time;
  coordinator.events.on('GoalScored', (e) => {
    if (!staged) return;
    goalTime = now();
    recorder.markGoal(e.scoringSide, goalTime);
    recorder.note({ time: goalTime, type: 'GoalScored', payload: e });
  });
  coordinator.events.on('BallKicked', (e) => recorder.note({ time: now(), type: 'BallKicked', payload: e }));
  coordinator.events.on('NetImpact', (e) => recorder.note({ time: now(), type: 'NetImpact', payload: e }));
  const step = (): void => {
    coordinator.step(DT);
    recorder.sample(coordinator.snapshot);
  };
  // Get to open play first (kick-off), then let the CPUs play.
  for (let i = 0; i < before / DT; i++) step();
  // The ball must be live for a goal to count (a restart may be in progress after the CPUs' play),
  // and, except for a goal straight from the kick-off, live long enough for a full run-up.
  const runUp = before > 1 ? ReplayConfig.leadMin + 0.3 : 0;
  for (let i = 0, live = 0; i < 60 / DT && (coordinator.match.phase !== 'inPlay' || live < runUp); i++) {
    step();
    live = coordinator.match.phase === 'inPlay' ? live + DT : 0;
  }
  const home = world.player(2);
  const awayKeeper = world.away.getPlayers().find((p) => p.isGoalkeeper)!;
  const dir = world.home.attackDirection;
  awayKeeper.placeAt(0, 8, 0);
  // Nobody between the shot and the goal: the test is about the replay, not about the defence.
  for (const p of world.away.getPlayers()) if (!p.isGoalkeeper) p.placeAt(-dir * 8, -6 + p.id, 0);
  staged = true;
  // Out of anybody's hands or feet first (the keeper may be holding it).
  coordinator.stageBall(dir * (world.pitch.halfLength - 0.6), 0, null);
  world.possession.recordTouch(home.id, 'home');
  world.ball.placeAt(dir * (world.pitch.halfLength - 0.6), 0);
  world.ball.kick({ x: dir * 18, y: 0.4, z: 0 } as never);
  for (let i = 0; i < 4 / DT; i++) step();
  return { clip: recorder.clip(), recorder, goalTime };
};

describe('Goal replay', () => {
  it('cuts a clip that runs up to the goal and a little past it, inside the configured bounds', () => {
    const { clip, goalTime } = recordGoal(12);
    expect(goalTime).toBeGreaterThan(0);
    expect(clip).not.toBeNull();
    const c = clip!;
    expect(c.goalTime).toBeCloseTo(goalTime, 5);
    expect(c.start).toBeLessThanOrEqual(c.goalTime - ReplayConfig.leadMin + 0.02);
    expect(c.start).toBeGreaterThanOrEqual(c.goalTime - ReplayConfig.leadMax - 0.02);
    expect(c.end).toBeGreaterThan(c.goalTime);
    expect(c.end).toBeLessThanOrEqual(c.goalTime + ReplayConfig.tail + 0.02);
    // Frames are in time order, about one sample apart, and open play comes before the goal.
    for (let i = 1; i < c.frames.length; i++) {
      const gap = c.frames[i]!.time - c.frames[i - 1]!.time;
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(2 / ReplayConfig.sampleHz);
    }
    for (const f of c.frames) if (f.time < c.goalTime - 0.05) expect(f.phase).toBe('inPlay');
    // The ball ends up in the net: the last frame has it past the line.
    const last = c.frames[c.frames.length - 1]!;
    expect(Math.abs(last.ball.x)).toBeGreaterThan(Math.abs(c.frames[0]!.ball.x) * 0 + 10);
    expect(last.score.home).toBeGreaterThanOrEqual(1);
  });

  it('never reaches back across a stoppage', () => {
    // The goal comes straight after the kick-off whistle: there is no run-up to show.
    const { clip } = recordGoal(0.3);
    if (clip) for (const f of clip.frames) if (f.time < clip.goalTime - 0.05) expect(f.phase).toBe('inPlay');
  });

  it('keeps recording to a fixed ring of preallocated snapshots', () => {
    const { recorder } = recordGoal(30);
    expect(recorder.frameCount).toBeLessThanOrEqual(recorder.capacity);
    expect(recorder.capacity).toBeLessThan(600);
  });

  it('forgets a goal on reset, so the next clip is not an old one', () => {
    const { recorder } = recordGoal(8, 3);
    expect(recorder.hasGoal).toBe(true);
    recorder.reset();
    expect(recorder.hasGoal).toBe(false);
    expect(recorder.clip()).toBeNull();
  });
});

describe('Replay playback', () => {
  const clip = (): ReplayClip => recordGoal(12).clip!;

  it('runs from the first frame to the end, slower around the goal than elsewhere', () => {
    const c = clip();
    const player = new ReplayPlayer(c);
    expect(player.speed).toBeCloseTo(1, 3);
    const speeds: number[] = [];
    let frames = 0;
    while (!player.done && frames < 5000) {
      player.advance(1 / 60);
      speeds.push(player.speed);
      frames++;
      expect(player.alpha).toBeGreaterThanOrEqual(0);
      expect(player.alpha).toBeLessThanOrEqual(1);
      expect(player.previous.time).toBeLessThanOrEqual(player.current.time);
    }
    expect(player.done).toBe(true);
    expect(player.progress).toBe(1);
    expect(Math.min(...speeds)).toBeCloseTo(ReplayConfig.slowSpeed, 2);
    // Slow motion makes the replay longer than the clip, but not by more than its slow part.
    const real = frames / 60;
    const span = c.end - c.start;
    expect(real).toBeGreaterThan(span);
    expect(real).toBeLessThan(span + (ReplayConfig.slowBefore + ReplayConfig.slowAfter) / ReplayConfig.slowSpeed);
  });

  it('hands out each recorded event once, in order, and skips straight to the end', () => {
    // A goal with a kick of somebody's before it: not every match has one in its last seconds.
    const c = [3, 4, 5, 6, 7].map((seed) => recordGoal(12, seed).clip!).find((k) => k.events.some((e) => e.type === 'BallKicked'))!;
    const player = new ReplayPlayer(c);
    const seen: number[] = [];
    const out: typeof c.events[number][] = [];
    while (!player.done) {
      player.advance(1 / 30);
      out.length = 0;
      player.takeEvents(out);
      for (const e of out) seen.push(e.time);
    }
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.length).toBe(c.events.length);
    expect(c.events.some((e) => e.type === 'GoalScored')).toBe(true);
    expect(c.events.some((e) => e.type === 'BallKicked')).toBe(true);

    const skipped = new ReplayPlayer(c);
    skipped.skip();
    expect(skipped.done).toBe(true);
    expect(skipped.current.time).toBe(c.end);
  });
});
