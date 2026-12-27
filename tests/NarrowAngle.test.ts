import { describe, expect, it } from 'vitest';
import { ShootingSystem } from '../src/simulation/actions/ShootingSystem';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { cpuMatch, DT } from './support/TestHarness';

/**
 * Home player alone with the ball `toLine` metres from the goal line and `wide` metres off the
 * goal's centre, away keeper in play; he shoots at the far post, full power. Share of goals.
 */
const goalRate = (toLine: number, wide: number, seeds = 40): number => {
  let goals = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const { world, coordinator } = cpuMatch(seed);
    const shooting = new ShootingSystem(world);
    for (let i = 0; i < 20 / DT && coordinator.match.phase !== 'inPlay'; i++) coordinator.step(DT);
    for (let i = 0; i < 0.3 / DT; i++) coordinator.step(DT);
    const dir = world.home.attackDirection;
    const me = world.player(2);
    for (const p of world.players) if (p !== me && !p.isGoalkeeper) p.placeAt(-dir * 10, -8 + p.id, 0);
    const side = seed % 2 ? 1 : -1;
    const x = dir * (world.pitch.halfLength - toLine);
    const z = side * wide;
    me.placeAt(x, z, Math.atan2(-z, dir * 2));
    world.possession.gainControl(me.id, 'home', coordinator.simulationTime);
    world.ball.placeAt(x + dir * 0.3, z, 0.11);
    let scored = false;
    const off = coordinator.events.on('GoalScored', () => {
      scored = true;
    });
    shooting.execute(me, 'normal', 1, { x: dir, z: -side } as never, coordinator.snapshot, coordinator.simulationTime);
    for (let i = 0; i < 2.5 / DT; i++) coordinator.step(DT);
    off();
    if (scored) goals++;
  }
  return goals / seeds;
};

describe('Shots from a tight angle', () => {
  it('(the test itself is sensitive) with the narrow-angle rule off, the sliver shot goes in', () => {
    const cfg = GameplayConfig.shooting as unknown as { narrowAngle: number };
    const before = cfg.narrowAngle;
    cfg.narrowAngle = 0.1205; // the aimed paths below all cross at more than this: the rule never applies
    try {
      expect(goalRate(1.0, 3.5)).toBeGreaterThan(0.5);
    } finally {
      cfg.narrowAngle = before;
    }
  });

  it('almost never go in when the goal is a sliver (it was every time at 1 m off the line, 3.5 m wide)', () => {
    expect(goalRate(1.0, 3.5)).toBeLessThan(0.2);
    expect(goalRate(0.4, 3.5)).toBeLessThan(0.1);
    expect(goalRate(0.4, 2.2)).toBeLessThan(0.15);
  });

  it('are not affected when the goal is open (the same as with the rule off)', () => {
    const cfg = GameplayConfig.shooting as unknown as { narrowAngle: number };
    const on = [goalRate(5, 1.0), goalRate(3.0, 1.5)];
    const before = cfg.narrowAngle;
    cfg.narrowAngle = 0.1205;
    let off: number[];
    try {
      off = [goalRate(5, 1.0), goalRate(3.0, 1.5)];
    } finally {
      cfg.narrowAngle = before;
    }
    expect(Math.abs(on[0]! - off[0]!)).toBeLessThan(0.08);
    expect(Math.abs(on[1]! - off[1]!)).toBeLessThan(0.08);
    expect(on[0]).toBeGreaterThan(0.4);
  });
});
