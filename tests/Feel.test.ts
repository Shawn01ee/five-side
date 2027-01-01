import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

const kickOffAndClear = (seed: number): HumanMatch => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  return m;
};

describe('Burst (knock-on)', () => {
  const setUp = (): { m: HumanMatch; owner: Player } => {
    const m = kickOffAndClear(7);
    const w = m.runtime.world;
    const owner = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    for (const p of w.players) if (p !== owner) p.placeAt(p.side === 'away' ? -19 : -18, -9 + p.id, 0);
    owner.placeAt(-4, 0, 0);
    w.ball.placeAt(-3.7, 0);
    w.possession.gainControl(owner.id, 'home', m.runtime.coordinator.simulationTime);
    (m.runtime.coordinator as unknown as { sys: { dribbling: { onGainedControl(id: number, t: number): void } } }).sys.dribbling.onGainedControl(owner.id, m.runtime.coordinator.simulationTime);
    m.run(0.1);
    return { m, owner };
  };

  it('knocks the ball ahead of him and he chases it down, keeping possession throughout', () => {
    const { m, owner } = setUp();
    const w = m.runtime.world;
    m.input.hold('right');
    m.run(0.8);
    m.input.hold('skill');
    m.run(DT);
    m.input.release('skill');
    let maxLead = 0;
    let minLead = Infinity;
    let caughtAt = -1;
    for (let i = 0; i < Math.round(2.2 / DT); i++) {
      m.run(DT);
      const lead = w.ball.position.x - owner.position.x;
      const t = (i + 1) * DT;
      if (t > 0.15 && t < 0.9) minLead = Math.min(minLead, lead);
      maxLead = Math.max(maxLead, lead);
      expect(w.possession.ownerId).toBe(owner.id);
      if (caughtAt < 0 && t > 0.5 && lead < 0.9) caughtAt = t;
    }
    m.input.release('right');
    // He never runs past it, it leads by a visible distance, and a few strides later he is on it again: the court is small.
    expect(minLead).toBeGreaterThan(0.25); // he is on it again within a second, and dribbles on
    expect(maxLead).toBeGreaterThan(0.95);
    expect(maxLead).toBeLessThan(2);
    expect(caughtAt).toBeGreaterThan(0.5);
    expect(caughtAt).toBeLessThan(1.1);
  });

  it('and once he has it the ball is at his feet again, not pulled back from far away', () => {
    const { m, owner } = setUp();
    const w = m.runtime.world;
    m.input.hold('right', 'sprint');
    m.run(0.6);
    m.input.hold('skill');
    m.run(DT);
    m.input.release('skill');
    let farthest = 0;
    let behindest = 0;
    for (let i = 0; i < Math.round(3 / DT); i++) {
      m.run(DT);
      // After the chase (about 1.3 s): the ball stays tight and in front, never trailing behind him.
      if ((i + 1) * DT > 1.5) {
        farthest = Math.max(farthest, Math.hypot(w.ball.position.x - owner.position.x, w.ball.position.z - owner.position.z));
        behindest = Math.min(behindest, w.ball.position.x - owner.position.x);
      }
    }
    m.input.release('right', 'sprint');
    expect(w.possession.ownerId).toBe(owner.id);
    expect(farthest).toBeLessThan(1.1);
    expect(behindest).toBeGreaterThan(-0.3);
  });
});

describe('Receiving a ball in the air', () => {
  const lobTo = (hold: Parameters<HumanMatch['input']['hold']>): { m: HumanMatch; mate: Player; at: number } => {
    const m = kickOffAndClear(72);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const passer = w.team('home').getPlayers().find((p) => p.identity.role === 'FIX')!;
    const mate = w.team('home').getPlayers().find((p) => p.identity.role === 'ALA_L')!;
    for (const p of w.players) if (p.side === 'away') p.placeAt(16, -8 + p.id * 1.5, Math.PI);
    for (const p of w.players) if (p.side === 'home' && p !== passer && p !== mate) p.placeAt(-18, -8 + p.id, 0);
    passer.placeAt(-6, 4, -Math.PI / 2);
    mate.placeAt(-6, -5, Math.PI / 2);
    w.ball.placeAt(-6, 3.6);
    w.possession.gainControl(passer.id, 'home', c.simulationTime);
    (c as unknown as { sys: { dribbling: { onGainedControl(id: number, t: number): void } } }).sys.dribbling.onGainedControl(passer.id, c.simulationTime);
    m.run(0.1);
    m.input.hold('up', 'loftedPass');
    m.run(DT);
    m.input.release('up', 'loftedPass');
    m.input.hold(...hold);
    let at = -1;
    for (let i = 0; i < Math.round(2 / DT) && at < 0; i++) {
      m.run(DT);
      if (w.possession.state === 'controlled' && w.possession.ownerId === mate.id) at = (i + 1) * DT;
    }
    return { m, mate, at };
  };

  it('a lob that reaches the receiver at chest height is controlled, not bounced away', () => {
    const { m, mate, at } = lobTo([]);
    expect(at).toBeGreaterThan(0);
    m.run(1.2);
    const w = m.runtime.world;
    expect(w.possession.ownerId).toBe(mate.id);
    expect(Math.hypot(w.ball.position.x - mate.position.x, w.ball.position.z - mate.position.z)).toBeLessThan(0.8);
  });

  it('the chest control drops it near his feet rather than letting it run away', () => {
    const { m, mate } = lobTo([]);
    const w = m.runtime.world;
    let far = 0;
    for (let i = 0; i < Math.round(1.2 / DT); i++) {
      m.run(DT);
      far = Math.max(far, Math.hypot(w.ball.position.x - mate.position.x, w.ball.position.z - mate.position.z));
    }
    expect(far).toBeLessThan(1.2);
  });

  it('a hard shot at chest height is still too hot to control', () => {
    const m = kickOffAndClear(31);
    const w = m.runtime.world;
    const target = w.team('away').getPlayers().find((p) => p.identity.role === 'FIX')!;
    for (const p of w.players) if (p !== target) p.placeAt(p.side === 'away' ? 18 : -18, -9 + p.id, 0);
    target.placeAt(5, 0, Math.PI);
    w.possession.loseControl();
    w.ball.placeAt(0, 0, 1.2);
    w.ball.kick({ x: 24, y: 0, z: 0 } as never);
    // Run until it reaches him, then look at what happened on contact.
    for (let i = 0; i < Math.round(1 / DT) && Math.hypot(w.ball.position.x - target.position.x, w.ball.position.z - target.position.z) > 0.9; i++) m.run(DT);
    m.run(0.15);
    expect(w.possession.state === 'controlled' && w.possession.ownerId === target.id).toBe(false);
    expect(w.ball.velocity.x).toBeLessThan(2); // it came off him, not through him
  });
});
