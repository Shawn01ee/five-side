import { describe, expect, it } from 'vitest';
import { humanMatch } from './support/TestHarness';

describe('Controller switching (polymorphism)', () => {
  it('swaps strategies without touching the player entity or its physical state', () => {
    const { runtime, input, run } = humanMatch(9);
    input.hold('shortPass');
    run(0.02);
    input.release('shortPass');
    run(1.2);
    const c = runtime.coordinator;
    const before = c.snapshot.controlledPlayerId!;
    const target = runtime.world.team('home').getOutfieldPlayers().find((p) => p.id !== before)!;
    const entity = runtime.world.player(target.id);
    const pos = { x: entity.position.x, z: entity.position.z, vx: entity.velocity.x, vz: entity.velocity.z, stamina: entity.stamina };

    // Reach the switcher through the coordinator's public behaviour: press S while defending is
    // covered below; here we drive the switch directly to check state preservation.
    (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(target.id);

    expect(runtime.world.player(target.id)).toBe(entity);
    expect(entity.isHumanControlled).toBe(true);
    expect(runtime.world.player(before).isHumanControlled).toBe(false);
    expect(runtime.world.player(before).controller.kind).toBe('ai');
    expect({ x: entity.position.x, z: entity.position.z, vx: entity.velocity.x, vz: entity.velocity.z, stamina: entity.stamina }).toEqual(pos);
    expect(runtime.world.players.filter((p) => p.isHumanControlled)).toHaveLength(1);
  });

  it('keeps exactly one human-controlled player throughout a match', () => {
    const { runtime, input, run } = humanMatch(10, 15);
    const keys = ['shortPass', 'shoot', 'loftedPass', 'throughPass'] as const;
    for (let i = 0; i < 60; i++) {
      const key = keys[i % keys.length]!;
      input.hold(key, i % 2 === 0 ? 'right' : 'up');
      run(0.15);
      input.release(key, 'right', 'up');
      run(0.35);
      expect(runtime.world.players.filter((p) => p.isHumanControlled)).toHaveLength(1);
      const id = runtime.coordinator.snapshot.controlledPlayerId!;
      expect(runtime.world.player(id).side).toBe('home');
      // The keeper is only ever handed to the user while he has the ball.
      if (runtime.world.player(id).isGoalkeeper) expect(runtime.world.possession.isOwner(id)).toBe(true);
    }
  });

  it('S while defending switches to another defender', () => {
    const { runtime, input, run } = humanMatch(12);
    const c = runtime.coordinator;
    // Take the kick-off, then wait for the CPU to win the ball.
    input.hold('shortPass');
    run(0.02);
    input.release('shortPass');
    run(0.5);
    // Hand the ball to a CPU player in midfield (no need to wait for a turnover).
    const w = runtime.world;
    const carrier = w.team('away').getOutfieldPlayers()[0]!;
    carrier.placeAt(2, 3, Math.PI);
    w.ball.placeAt(1.7, 3);
    w.possession.gainControl(carrier.id, 'away', c.simulationTime);
    let switched = false;
    for (let i = 0; i < 40 && !switched; i++) {
      run(0.1);
      if (c.snapshot.possession.teamInPossession !== 'away') continue;
      const before = c.snapshot.controlledPlayerId;
      input.hold('shortPass');
      run(1 / 120);
      input.release('shortPass');
      run(1 / 120);
      switched = c.snapshot.controlledPlayerId !== before;
    }
    expect(switched).toBe(true);
  });
});
