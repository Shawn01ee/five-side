import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { Vec2 } from '../src/domain/math/Vec';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { evaluatePassOptions } from '../src/simulation/actions/PassingSystem';
import { ShootingSystem } from '../src/simulation/actions/ShootingSystem';
import { DT, humanMatch } from './support/TestHarness';

const place = (s: MatchSnapshotState, id: number, side: 'home' | 'away', x: number, z: number, facing = 0): void => {
  const p = s.players[id]!;
  Object.assign(p, { id, side, x, z, vx: 0, vz: 0, facing, role: id === 0 || id === 5 ? 'GK' : 'FIX', isGoalkeeper: id === 0 || id === 5 });
};

const scenario = (): MatchSnapshotState => {
  const s = createMatchSnapshot(10);
  place(s, 0, 'home', -19, 0);
  place(s, 1, 'home', 0, 0);
  place(s, 2, 'home', 2.5, 0); // nearest, but straight ahead
  place(s, 3, 'home', 0, 9); // wide open, to the passer's right
  place(s, 4, 'home', -3, -9);
  place(s, 5, 'away', 19, 0);
  place(s, 6, 'away', 8, 3);
  place(s, 7, 'away', 10, -3);
  place(s, 8, 'away', 12, 0);
  place(s, 9, 'away', 15, 6);
  return s;
};

describe('Passing', () => {
  it('follows the user direction rather than the nearest teammate', () => {
    const s = scenario();
    const query = { snapshot: s, passer: s.players[1]!, style: 'ground' as const, attackDirection: 1 as const, halfLength: 20, halfWidth: 10 };
    expect(evaluatePassOptions({ ...query, aim: new Vec2(0, 1) })?.receiverId).toBe(3);
    expect(evaluatePassOptions({ ...query, aim: new Vec2(0, -1) })?.receiverId).toBe(4);
  });

  it('the man the arrow is on is the one meant: covered, running across, or with the keeper behind him', () => {
    const query = (s: MatchSnapshotState) => ({ snapshot: s, passer: s.players[1]!, style: 'ground' as const, attackDirection: 1 as const, halfLength: 20, halfWidth: 10, aim: new Vec2(0, 1) });
    const covered = scenario();
    place(covered, 6, 'away', 0.2, 4.5); // in the way to player 3
    place(covered, 2, 'home', 5, 8); // free, 32 degrees off the arrow
    expect(evaluatePassOptions(query(covered))?.receiverId).toBe(3);
    const across = scenario();
    Object.assign(across.players[3]!, { vx: -7, vz: 0 }); // where he is now, not where he will be in a second
    place(across, 2, 'home', 4, 9);
    expect(evaluatePassOptions(query(across))?.receiverId).toBe(3);
    const keeper = scenario();
    place(keeper, 0, 'home', -1.2, 7); // nearly as near the arrow as the man who is meant
    place(keeper, 3, 'home', 0.6, 9);
    expect(evaluatePassOptions(query(keeper))?.receiverId).toBe(3);
  });

  it('a lofted pass goes to the man with the ring as well', () => {
    for (const seed of [4, 9, 12]) {
      const { runtime, input, run } = humanMatch(seed);
      const c = runtime.coordinator;
      input.hold('shortPass');
      run(0.05);
      input.release('shortPass');
      for (let i = 0; i < 6 / DT && !(c.snapshot.phase === 'inPlay' && c.snapshot.possession.ownerId === c.snapshot.controlledPlayerId); i++) run(DT);
      input.hold('up', 'loftedPass');
      run(0.1);
      const ring = c.snapshot.passPreviewId;
      input.release('loftedPass');
      let to: number | null = null;
      for (let i = 0; i < 0.5 / DT && to === null; i++) {
        run(DT);
        if (c.snapshot.possession.state === 'pass') to = c.snapshot.possession.intendedReceiverId;
      }
      expect(ring).not.toBeNull();
      expect(to).toBe(ring);
    }
  });

  it('penalises lanes that an opponent can cut out', () => {
    const s = scenario();
    place(s, 6, 'away', 0.2, 4.5); // stands in the lane to player 3
    const plan = evaluatePassOptions({ snapshot: s, passer: s.players[1]!, aim: null, style: 'ground', attackDirection: 1, halfLength: 20, halfWidth: 10 });
    expect(plan?.receiverId).not.toBe(3);
  });

  it('releases the ball only at the strike moment of the kick animation', () => {
    const { runtime, input, run } = humanMatch(4);
    const c = runtime.coordinator;
    const kicked: number[] = [];
    c.events.on('BallKicked', (e) => kicked.push(e.playerId));
    const taker = c.snapshot.controlledPlayerId!;
    input.hold('shortPass');
    run(DT);
    input.release('shortPass');
    const windupSteps = Math.round(GameplayConfig.passing.windup / DT);
    run(DT * (windupSteps - 2));
    expect(c.snapshot.players[taker]!.action).toBe('kick');
    expect(Math.hypot(c.snapshot.ball.vx, c.snapshot.ball.vz)).toBe(0);
    run(DT * 4);
    expect(Math.hypot(c.snapshot.ball.vx, c.snapshot.ball.vz)).toBeGreaterThan(3);
    expect(kicked).toEqual([taker]);
    expect(c.snapshot.phase).toBe('inPlay');
  });

  it('clamps shot power into the configured speed range', () => {
    const { runtime } = humanMatch(6);
    const w = runtime.world;
    const shooting = new ShootingSystem(w);
    const shooter = w.player(4);
    const speeds: number[] = [];
    for (const power of [-3, 0, 0.5, 1, 9]) {
      shooter.placeAt(10, 0, 0);
      w.ball.placeAt(10.4, 0);
      w.possession.gainControl(shooter.id, 'home', 0);
      shooting.execute(shooter, 'normal', power, null, runtime.coordinator.snapshot, 0);
      speeds.push(w.ball.speed);
    }
    const max = GameplayConfig.shooting.speedMax * 1.05;
    for (const s of speeds) expect(s).toBeLessThanOrEqual(max);
    expect(speeds[0]).toBeCloseTo(speeds[1]!, 1); // below minimum → minimum
    expect(speeds[3]).toBeCloseTo(speeds[4]!, 1); // above 1 → 1
    expect(speeds[3]!).toBeGreaterThan(speeds[0]!);
  });
});
