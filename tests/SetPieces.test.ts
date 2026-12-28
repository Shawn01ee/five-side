import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import type { RestartType } from '../src/domain/models/MatchSnapshot';
import { classicMapper, DT, ScriptedInput } from './support/TestHarness';

interface Inner {
  sys: { match: { awardRestart(type: RestartType, side: 'home' | 'away', x: number, z: number): boolean }; restarts: { beginSetPiece(): void } };
}

/** The user's team gets a restart at (u, z), and he takes his time over it. */
const restart = (type: RestartType, u: number, z: number, seed = 3) => {
  const input = new ScriptedInput();
  const rt = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, human: { side: 'home', input, directionMapper: classicMapper }, seed });
  const c = rt.coordinator;
  const run = (seconds: number, each?: () => void): void => {
    for (let i = 0; i < seconds / DT; i++) {
      c.step(DT);
      input.endStep();
      each?.();
    }
  };
  // Take the kick-off, then wait for open play.
  for (let i = 0; i < 40 && c.snapshot.phase !== 'inPlay'; i++) {
    input.hold('shortPass');
    run(0.05);
    input.release('shortPass');
    run(0.25);
  }
  const dir = c.snapshot.attackDirection.home;
  const { match, restarts } = (c as unknown as Inner).sys;
  expect(match.awardRestart(type, 'home', u * dir, z)).toBe(true);
  restarts.beginSetPiece();
  for (let i = 0; i < 5 / DT && !c.snapshot.restart.takerReady; i++) run(DT);
  run(4.5); // everybody has got there, even from the other end
  const mates = () => c.snapshot.players.filter((p) => p.side === 'home' && !p.isGoalkeeper && p.id !== c.snapshot.restart.takerId);
  return { rt, c, input, run, mates, dir };
};

const CASES: ReadonlyArray<readonly [RestartType, number, number]> = [
  ['corner', 20, 10],
  ['corner', 20, -10],
  ['kickIn', -8, 10],
  ['kickIn', 2, -10],
  ['kickIn', 15, 10],
];

describe('Set pieces', () => {
  it('nobody stands and waits while the user takes his time over a restart', () => {
    for (const [type, u, z] of CASES) {
      const { c, run, mates } = restart(type, u, z);
      const path = new Map<number, number>();
      run(3, () => {
        for (const p of mates()) path.set(p.id, (path.get(p.id) ?? 0) + p.speed * DT);
      });
      expect(c.snapshot.restart.takerReady).toBe(true);
      for (const [id, metres] of path) expect(metres, `${type} at ${u}: player ${id}`).toBeGreaterThan(1.5);
    }
  });

  it('somebody is always short of the ball, inside the five metres opponents must keep', () => {
    for (const [type, u, z] of CASES) {
      const { c, run, mates } = restart(type, u, z);
      run(3, () => {
        const { spotX, spotZ } = c.snapshot.restart;
        expect(Math.min(...mates().map((p) => Math.hypot(p.x - spotX, p.z - spotZ))), type).toBeLessThan(5);
      });
    }
  });

  it('with no arrow held the pass goes to an open man, and arrives', () => {
    for (const [type, u, z] of CASES) {
      const { c, input, run } = restart(type, u, z);
      let completed = false;
      c.events.on('PassCompleted', () => (completed = true));
      input.hold('shortPass');
      run(0.05);
      input.release('shortPass');
      run(1.5);
      expect(completed, `${type} at ${u}, ${z}`).toBe(true);
    }
  });

  it('a short pass to the far post is lifted over the defender in the way, and reaches the runner', () => {
    for (const z of [10, -10]) {
      const { rt, c, input, run, mates } = restart('corner', 20, z);
      const far = [...mates()].sort((a, b) => (z > 0 ? a.z - b.z : b.z - a.z))[0]!;
      const kinds: string[] = [];
      let taken: number | null = null;
      c.events.on('BallKicked', (e) => kinds.push(e.kind));
      input.hold(z > 0 ? 'up' : 'down', 'shortPass');
      run(0.05);
      input.release('shortPass');
      run(0.05);
      input.release('up', 'down');
      run(2.2, () => {
        const { state, ownerId } = c.snapshot.possession;
        if (kinds.length > 0 && c.snapshot.phase === 'inPlay' && state === 'controlled') taken ??= ownerId;
      });
      expect(kinds[0]).toBe('lofted');
      expect(taken).toBe(far.id);
      expect(rt.world.player(far.id).side).toBe('home');
    }
  });

  it('the keeper sets himself for where a cross comes down, not for the ball on its way', () => {
    const { c, input, run } = restart('corner', 20, 10);
    let landing: number | null = null;
    let keeperZ = 0;
    input.hold('up', 'loftedPass');
    run(0.05);
    input.release('loftedPass');
    run(0.05);
    input.release('up');
    run(1.1, () => {
      if (!c.snapshot.landing.active) return;
      landing = c.snapshot.landing.z;
      keeperZ = c.snapshot.players.find((p) => p.side === 'away' && p.isGoalkeeper)!.z;
    });
    // The corner is on the +z side and the ball comes down beyond the middle: he must not be drawn to the near post.
    expect(landing).not.toBeNull();
    expect(landing!).toBeLessThan(1);
    expect(keeperZ).toBeLessThan(0.4);
  });

  it('away from their goal one man stays behind the ball', () => {
    for (const u of [-8, 2]) {
      const { run, mates, dir } = restart('kickIn', u, 10);
      run(3, () => expect(Math.min(...mates().map((p) => p.x * dir))).toBeLessThan(u));
    }
  });
});
