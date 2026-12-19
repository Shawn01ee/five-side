import { describe, expect, it } from 'vitest';
import { EventBus } from '../src/domain/events/EventBus';
import { PossessionManager } from '../src/simulation/actions/PossessionManager';
import { cpuMatch, runSteps } from './support/TestHarness';

describe('PossessionManager', () => {
  it('has exactly one owner and hands ownership over cleanly', () => {
    const events = new EventBus();
    const pm = new PossessionManager(events, 10);
    pm.gainControl(2, 'home', 0);
    expect(pm.isOwner(2)).toBe(true);
    pm.gainControl(7, 'away', 1);
    expect(pm.isOwner(7)).toBe(true);
    expect(pm.isOwner(2)).toBe(false);
    expect(pm.ownerSide).toBe('away');
  });

  it('keeps a kicker from touching their own kick for a short window', () => {
    const pm = new PossessionManager(new EventBus(), 10);
    pm.gainControl(3, 'home', 0);
    pm.release('pass', 3, 'home', 1, 4);
    expect(pm.state).toBe('pass');
    expect(pm.teamInPossession).toBe('home');
    expect(pm.canTouch(3, 1.1)).toBe(false);
    expect(pm.canTouch(3, 2)).toBe(true);
    expect(pm.canTouch(4, 1.1)).toBe(true);
  });

  it('reports completed passes only between teammates', () => {
    const events = new EventBus();
    const completed: number[] = [];
    events.on('PassCompleted', (e) => completed.push(e.toId));
    const pm = new PossessionManager(events, 10);
    pm.gainControl(1, 'home', 0);
    pm.release('pass', 1, 'home', 1, 2);
    pm.gainControl(6, 'away', 1.5); // intercepted
    pm.release('pass', 6, 'away', 2, 7);
    pm.gainControl(7, 'away', 2.5); // completed
    events.flush();
    expect(completed).toEqual([7]);
  });

  it('never reports two owners during a simulated match', () => {
    const rt = cpuMatch(5, 20);
    for (let i = 0; i < 120 * 30; i++) {
      rt.coordinator.step(1 / 120);
      const owners = rt.coordinator.snapshot.players.filter((p) => p.hasBall);
      expect(owners.length).toBeLessThanOrEqual(1);
    }
    runSteps(rt, 0);
  });
});
