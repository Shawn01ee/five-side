import { describe, expect, it } from 'vitest';
import { GameLoop } from '../src/application/GameLoop';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import { GameplayConfig } from '../src/config/GameplayConfig';
import type { MovementParams } from '../src/domain/components/PlayerMovement';
import { PlayerMovement } from '../src/domain/components/PlayerMovement';
import { Vec2 } from '../src/domain/math/Vec';
import { createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { PlayerAttributes } from '../src/domain/models/PlayerAttributes';
import { HumanController } from '../src/simulation/controllers/HumanController';
import { speedProfile } from '../src/simulation/movement/MovementSystem';
import { DT, ScriptedInput, classicMapper, humanMatch } from './support/TestHarness';

describe('Movement', () => {
  it('normalises diagonal keyboard movement', () => {
    const input = new ScriptedInput();
    const controller = new HumanController(input, classicMapper);
    controller.onAttach(0);
    const snapshot = createMatchSnapshot(10);
    input.hold('up', 'right');
    const cmd = controller.decide({ snapshot, self: snapshot.players[0]!, dt: DT, time: 0 });
    expect(cmd.move.length()).toBeCloseTo(1, 6);
    expect(cmd.move.x).toBeCloseTo(Math.SQRT1_2, 6);
    expect(cmd.move.z).toBeCloseTo(-Math.SQRT1_2, 6);
  });

  it('respects acceleration and the speed ceiling', () => {
    const m = new PlayerMovement();
    const params: MovementParams = { acceleration: 12, braking: 20, turnRate: 10 };
    const desired = new Vec2(7, 0);
    m.steer(desired, params, 0.1);
    expect(m.speed).toBeLessThanOrEqual(12 * 0.1 + 1e-9);
    for (let i = 0; i < 300; i++) m.steer(desired, params, DT);
    expect(m.speed).toBeCloseTo(7, 6);
    expect(m.speed).toBeLessThanOrEqual(7 + 1e-9);
  });

  it('a sprinting human player approaches but never exceeds sprint speed', () => {
    const { runtime, input, run } = humanMatch(21);
    input.hold('shortPass');
    run(0.05);
    input.release('shortPass');
    run(0.4);
    const id = runtime.coordinator.snapshot.controlledPlayerId!;
    input.hold('left', 'sprint');
    let maxSpeed = 0;
    for (let i = 0; i < 240; i++) {
      run(DT);
      const p = runtime.coordinator.snapshot.players.find((q) => q.id === runtime.coordinator.snapshot.controlledPlayerId)!;
      if (p.id === id) maxSpeed = Math.max(maxSpeed, p.speed);
    }
    const attrs = new PlayerAttributes(DefaultHomeTeam.players[4]!.attributes);
    const limit = speedProfile(attrs, GameplayConfig.movement).sprint;
    expect(maxSpeed).toBeGreaterThan(limit * 0.6);
    expect(maxSpeed).toBeLessThanOrEqual(limit + 1e-6);
  });

  it('simulates identically regardless of the rendering frame rate', () => {
    const states: string[] = [];
    for (const frames of [[1 / 60], [1 / 144], [1 / 30, 1 / 90, 1 / 240, 0.05]]) {
      const rt = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed: 8 });
      let steps = 0;
      const loop = new GameLoop({
        step: (dt) => {
          if (steps < 600) {
            rt.coordinator.step(dt);
            steps++;
          }
        },
        render: () => undefined,
      });
      for (let i = 0; steps < 600; i++) loop.advance(frames[i % frames.length]!);
      const s = rt.coordinator.snapshot;
      states.push(JSON.stringify([s.ball, s.players.map((p) => [p.x, p.z, p.vx, p.vz]), s.score]));
    }
    expect(states[1]).toBe(states[0]);
    expect(states[2]).toBe(states[0]);
  });

  it('caps catch-up steps after a long frame stall', () => {
    let steps = 0;
    const loop = new GameLoop({ step: () => steps++, render: () => undefined }, DT, 12);
    expect(loop.advance(5)).toBe(12);
    expect(steps).toBe(12);
  });
});
