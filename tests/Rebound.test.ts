import { describe, expect, it } from 'vitest';
import type { IEventPublisher } from '../src/domain/events/EventBus';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { cpuMatch, DT } from './support/TestHarness';

/** Home strikes at the away goal; `parryAgo` seconds earlier the away keeper parried a shot. */
const goalAfterParry = (parryAgo: number | null): boolean | undefined => {
  const { world, coordinator } = cpuMatch(2);
  const home = world.player(2);
  coordinator.stageBall(0, 0, null);
  const awayKeeper = world.away.getPlayers().find((p) => p.isGoalkeeper)!;
  if (parryAgo !== null) {
    (coordinator.events as unknown as IEventPublisher).publish('ShotSaved', { goalkeeperId: awayKeeper.id, caught: false, speed: 12, diving: true });
    for (let i = 0; i < parryAgo / DT; i++) coordinator.step(DT);
    coordinator.stageBall(0, 0, null);
  }
  let rebound: boolean | undefined;
  let scored = false;
  coordinator.events.on('GoalScored', (e) => {
    scored = true;
    rebound = e.rebound;
  });
  const dir = world.home.attackDirection;
  world.possession.recordTouch(home.id, 'home');
  awayKeeper.placeAt(0, 8, 0);
  world.ball.placeAt(dir * (world.pitch.halfLength - 0.6), 0);
  world.ball.kick({ x: dir * 18, y: 0.4, z: 0 } as never);
  for (let i = 0; i < 60; i++) coordinator.step(DT);
  return scored ? rebound : undefined;
};

describe('Rebound goals', () => {
  it('flags a goal that follows a parry within the window, and only then', () => {
    expect(goalAfterParry(0.5)).toBe(true);
    expect(goalAfterParry(null)).toBe(false);
    const cfg = GameplayConfig.goalkeeper as { reboundWindow: number };
    const before = cfg.reboundWindow;
    cfg.reboundWindow = 0.2;
    try {
      expect(goalAfterParry(1)).toBe(false);
    } finally {
      cfg.reboundWindow = before;
    }
  });
});
