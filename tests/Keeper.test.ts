import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

/** Kick off, then put the ball in the home keeper's hands with the CPU team far away. */
const keeperWithBall = (seed: number): { m: HumanMatch; gk: Player } => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const gk = w.team('home').getPlayers().find((p) => p.isGoalkeeper)!;
  for (const p of w.players) if (p.side === 'away') p.placeAt(14, -8 + p.id * 1.5, Math.PI);
  gk.placeAt(-18, 0, 0);
  w.ball.holdAt(-17.7, 1, 0);
  w.possession.holdByGoalkeeper(gk.id, 'home', m.runtime.coordinator.simulationTime);
  m.run(0.1);
  return { m, gk };
};

const tap = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

describe('Goalkeeper under the user’s control', () => {
  it('hands the keeper to the user while he holds the ball', () => {
    const { m, gk } = keeperWithBall(51);
    expect(m.runtime.coordinator.snapshot.controlledPlayerId).toBe(gk.id);
  });

  it('S rolls the ball out to a teammate, and control follows the ball', () => {
    const { m, gk } = keeperWithBall(52);
    const passes: number[] = [];
    m.runtime.coordinator.events.on('BallKicked', (e) => passes.push(e.playerId));
    m.input.hold('right');
    tap(m, 'shortPass');
    m.run(0.5);
    m.input.release('right');
    expect(passes).toContain(gk.id);
    const w = m.runtime.world;
    const controlled = m.runtime.coordinator.snapshot.controlledPlayerId!;
    expect(w.player(controlled).isGoalkeeper).toBe(false);
    expect(w.player(controlled).side).toBe('home');
  });

  it('cannot carry the ball out of the penalty area in his hands', () => {
    const { m, gk } = keeperWithBall(53);
    m.input.hold('right');
    m.run(2.5);
    m.input.release('right');
    const w = m.runtime.world;
    if (w.possession.state === 'gkHeld') {
      expect(w.pitch.isInPenaltyArea(gk.position, w.ownGoalSign('home'), 0.05)).toBe(true);
    }
  });

  it('releases the ball by itself after four seconds (futsal four-second rule)', () => {
    const { m, gk } = keeperWithBall(54);
    m.run(4.3);
    expect(m.runtime.world.possession.isOwner(gk.id)).toBe(false);
  });
});

describe('Goalkeeper AI', () => {
  it('comes off the line to close down a one-against-one', () => {
    const m = humanMatch(61);
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const striker = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    const keeper = w.team('away').getPlayers().find((p) => p.isGoalkeeper)!;
    for (const p of w.players) if (p !== striker && p !== keeper) p.placeAt(-16, -8 + p.id * 1.6, 0);
    keeper.placeAt(19.3, 0, Math.PI);
    striker.placeAt(10.5, 0.4, 0);
    w.ball.placeAt(10.9, 0.4);
    w.possession.gainControl(striker.id, 'home', c.simulationTime);
    m.input.hold('right');
    let furthestOut = 0;
    let won = false;
    for (let i = 0; i < Math.round(1.6 / DT) && !won; i++) {
      m.run(DT);
      furthestOut = Math.max(furthestOut, w.pitch.halfLength - keeper.position.x);
      won = w.possession.ownerSide === 'away' || (w.possession.lastTouchSide === 'away' && w.possession.state !== 'controlled');
    }
    m.input.release('right');
    // He steps well off the line (or has already won the ball at the striker's feet).
    expect(won || furthestOut > 2.5).toBe(true);
  });
});
