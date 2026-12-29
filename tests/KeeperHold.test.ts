import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/entities/Player';
import { KEEPER_CATCH_EASE, keeperHoldPoint, type CatchPoint } from '../src/simulation/actions/KeeperHold';

const keeper = (action: Partial<Player['action']>): Player =>
  ({ position: { x: 18, z: 0 }, facing: Math.PI, identity: { preferredFoot: 'right' }, action: { kind: 'none', phase: 'windup', progress: 0, dirX: 0, dirZ: 1, height: 0.5, ...action } }) as unknown as Player;

const point = (gk: Player, caught: CatchPoint, time: number): { x: number; y: number; z: number } => {
  const out = { x: 0, y: 0, z: 0 };
  keeperHoldPoint(gk, caught, time, out);
  return out;
};

describe('Where a caught ball is held', () => {
  const low: CatchPoint = { x: 17.2, y: 0.2, z: 0.3, at: 10 };

  it('starts where it was caught and arrives in the hands over the next moments, not at once', () => {
    const gk = keeper({});
    const start = point(gk, low, 10);
    expect(start.y).toBeCloseTo(0.2, 2);
    expect(start.x).toBeCloseTo(17.2, 2);
    const mid = point(gk, low, 10 + KEEPER_CATCH_EASE / 2);
    expect(mid.y).toBeGreaterThan(0.3);
    expect(mid.y).toBeLessThan(0.9);
    const done = point(gk, low, 10 + KEEPER_CATCH_EASE + 0.01);
    expect(done.y).toBeCloseTo(1.0, 2);
    expect(done.x).toBeCloseTo(18 + Math.cos(Math.PI) * 0.3, 2);
  });

  it('a keeper on the ground after a dive holds it near the ground in front of him, and brings it up as he gets up', () => {
    const caught: CatchPoint = { x: 18, y: 0.5, z: 0.5, at: 10 };
    const flying = point(keeper({ kind: 'dive', phase: 'active', progress: 0.9, dirZ: 1, height: 0.5 }), caught, 11);
    expect(flying.y).toBeLessThan(0.7);
    expect(flying.z).toBeGreaterThan(0.3); // out in the dive direction
    const lying = point(keeper({ kind: 'dive', phase: 'recover', progress: 0.1, dirZ: 1 }), caught, 11.3);
    expect(lying.y).toBeLessThan(0.45);
    const up = point(keeper({ kind: 'dive', phase: 'recover', progress: 1, dirZ: 1 }), caught, 11.6);
    expect(up.y).toBeCloseTo(1.0, 1);
    expect(up.z).toBeCloseTo(0, 1);
  });

  it('rolled out or kicked long, it travels from the chest to where it is let go, with no jump', () => {
    const settled: CatchPoint = { x: 17, y: 1, z: 0, at: -1 };
    for (const kickKind of ['throw', 'lofted'] as const) {
      let last = point(keeper({}), settled, 20);
      for (let i = 0; i <= 29; i++) {
        const now = point(keeper({ kind: 'kick', kickKind, phase: 'windup', progress: i / 29 }), settled, 20 + i / 120);
        expect(Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z), `${kickKind} at ${i}`).toBeLessThan(0.16);
        last = now;
      }
      // The strike places it 0.45 m in front of him, on the ground.
      expect(last.y).toBeLessThan(0.2);
      expect(18 - last.x).toBeCloseTo(0.45, 1);
      expect(Math.abs(last.z)).toBeLessThan(0.2);
    }
  });
});
