import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { cpuMatch, DT } from './support/TestHarness';

/**
 * Home shoots along the ground at the away goal from 12 m; an away outfield player stands
 * `offset` metres to the side of the shot line, 5 m ahead of the ball. Who touched the ball first?
 */
const firstTouch = (offset: number): 'blocked' | 'through' => {
  const { world, coordinator } = cpuMatch(2);
  coordinator.stageBall(0, 0, null);
  const dir = world.home.attackDirection;
  const shooter = world.player(2);
  const keeper = world.away.getPlayers().find((p) => p.isGoalkeeper)!;
  keeper.placeAt(dir * (world.pitch.halfLength - 1), 6, 0);
  for (const p of world.players) if (p.id !== shooter.id && !p.isGoalkeeper) p.placeAt(-dir * 14, -8 + p.id, 0);
  const defender = world.away.getPlayers().find((p) => !p.isGoalkeeper)!;
  const x = dir * 4;
  defender.placeAt(x + dir * 5, offset, Math.PI);
  shooter.placeAt(x - dir * 0.5, 0, dir > 0 ? 0 : Math.PI);
  world.ball.placeAt(x, 0);
  world.possession.release('shot', shooter.id, 'home', coordinator.simulationTime);
  world.ball.kick({ x: dir * 20, y: 0.3, z: 0 } as never);
  for (let i = 0; i < 0.5 / DT; i++) coordinator.step(DT);
  const touch = world.possession.lastTouchSide;
  return touch === 'away' ? 'blocked' : 'through';
};

describe('Shot blocking', () => {
  it('a defender standing in the line of a shot blocks it', () => {
    expect(firstTouch(0.2)).toBe('blocked');
  });

  it('a defender more than half a metre to the side does not reach a fast shot', () => {
    expect(firstTouch(0.9)).toBe('through');
  });

  it('a shot that passes three quarters of a metre from a defender gets by (the receive radius used to block it)', () => {
    expect(firstTouch(0.75)).toBe('through');
    const rec = GameplayConfig.reception as unknown as { shotBlockRadius: number };
    const before = rec.shotBlockRadius;
    rec.shotBlockRadius = 0.72;
    try {
      expect(firstTouch(0.75)).toBe('blocked');
    } finally {
      rec.shotBlockRadius = before;
    }
  });
});
