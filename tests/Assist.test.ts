import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

const tap = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

describe('Assisted passing and receiving', () => {
  it('a kick-off pass pressed toward goal still finds a teammate', () => {
    const m = humanMatch(71);
    const passes: Array<number | null> = [];
    m.runtime.coordinator.events.on('BallKicked', () => passes.push(m.runtime.world.possession.intendedReceiverId));
    m.input.hold('right');
    tap(m, 'shortPass');
    m.run(0.3);
    m.input.release('right');
    expect(passes.length).toBe(1);
    const receiver = passes[0];
    expect(receiver).not.toBeNull();
    expect(m.runtime.world.player(receiver!).side).toBe('home');
  });

  it('a short pass goes to exactly the highlighted teammate', () => {
    const m = humanMatch(73);
    tap(m, 'shortPass');
    m.run(0.5);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const owner = w.team('home').getPlayers().find((p) => p.identity.role === 'FIX')!;
    owner.placeAt(-6, 0, 0);
    w.ball.placeAt(-5.7, 0);
    w.possession.gainControl(owner.id, 'home', c.simulationTime);
    for (const dir of ['up', 'down', 'right'] as const) {
      m.input.hold(dir);
      m.run(0.1);
      let receiver: number | null = null;
      const off = c.events.on('BallKicked', () => (receiver = w.possession.intendedReceiverId));
      tap(m, 'shortPass');
      // The highlight at the moment of the press: his team-mates keep moving, so it may change before.
      const highlighted = c.snapshot.passPreviewId;
      expect(highlighted).not.toBeNull();
      m.run(0.3);
      off();
      m.input.release(dir);
      expect(receiver).toBe(highlighted);
      // Give the ball back for the next direction.
      owner.placeAt(-6, 0, 0);
      w.ball.placeAt(-5.7, 0);
      w.possession.gainControl(owner.id, 'home', c.simulationTime);
      m.run(0.2);
    }
  });

  it('the receiver meets the pass even while the user holds another direction', () => {
    const m = humanMatch(72);
    tap(m, 'shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const passer = w.team('home').getPlayers().find((p) => p.identity.role === 'FIX')!;
    const mate = w.team('home').getPlayers().find((p) => p.identity.role === 'ALA_L')!;
    for (const p of w.players) if (p.side === 'away') p.placeAt(16, -8 + p.id * 1.5, Math.PI);
    passer.placeAt(-6, 0, -Math.PI / 2);
    mate.placeAt(-6, -8, Math.PI / 2);
    w.ball.placeAt(-6, -0.4);
    w.possession.gainControl(passer.id, 'home', c.simulationTime);
    m.run(0.1);
    // Pass "up" (toward -Z, the teammate), then hold "right" while it travels.
    let kicked = false;
    c.events.on('BallKicked', () => (kicked = true));
    m.input.hold('up');
    tap(m, 'shortPass');
    m.input.release('up');
    m.input.hold('right');
    let received: Player | null = null;
    for (let i = 0; i < Math.round(2 / DT) && !received; i++) {
      m.run(DT);
      if (kicked && w.possession.state === 'controlled' && w.possession.ownerId !== null) received = w.player(w.possession.ownerId);
    }
    expect(received?.id).toBe(mate.id);
    // The held arrow chose the first touch: the ball goes right (+X) off the touch.
    m.run(0.15);
    m.input.release('right');
    expect(w.ball.velocity.x).toBeGreaterThan(0.3);
  });
});

describe('Touch dribbling', () => {
  const setUp = (seed: number): { m: HumanMatch; owner: Player } => {
    const m = humanMatch(seed);
    tap(m, 'shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const owner = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    for (const p of w.players) if (p !== owner) p.placeAt(-19, -9 + p.id * 2, 0);
    owner.placeAt(-6, 0, 0);
    w.ball.placeAt(-5.7, 0);
    w.possession.gainControl(owner.id, 'home', m.runtime.coordinator.simulationTime);
    m.run(0.05);
    return { m, owner };
  };

  it('touches the ball in a stride rhythm rather than towing it every step', () => {
    const { m, owner } = setUp(81);
    const w = m.runtime.world;
    let touches = 0;
    let lastSpeed = Math.hypot(w.ball.velocity.x, w.ball.velocity.z);
    m.input.hold('right');
    for (let i = 0; i < Math.round(2 / DT); i++) {
      m.run(DT);
      const v = Math.hypot(w.ball.velocity.x, w.ball.velocity.z);
      if (v > lastSpeed + 0.15) touches++;
      lastSpeed = v;
    }
    m.input.release('right');
    expect(w.possession.ownerId).toBe(owner.id);
    // Jogging: a touch every ~0.4 s — a handful in two seconds, not one per step.
    expect(touches).toBeGreaterThanOrEqual(3);
    expect(touches).toBeLessThanOrEqual(9);
  });

  it('letting go of the keys after a sprint stops the ball instead of losing it', () => {
    const { m, owner } = setUp(83);
    const w = m.runtime.world;
    m.input.hold('right', 'sprint');
    m.run(1.1);
    m.input.release('right', 'sprint');
    let maxD = 0;
    for (let i = 0; i < Math.round(1.5 / DT); i++) {
      m.run(DT);
      maxD = Math.max(maxD, Math.hypot(w.ball.position.x - owner.position.x, w.ball.position.z - owner.position.z));
    }
    expect(w.possession.ownerId).toBe(owner.id);
    expect(maxD).toBeLessThan(1.3);
    expect(Math.hypot(w.ball.velocity.x, w.ball.velocity.z)).toBeLessThan(0.4);
  });

  it('standing still, the ball rests under the sole', () => {
    const { m, owner } = setUp(82);
    m.input.hold('right');
    m.run(0.8);
    m.input.release('right');
    m.run(1.2);
    const w = m.runtime.world;
    const d = Math.hypot(w.ball.position.x - owner.position.x, w.ball.position.z - owner.position.z);
    expect(w.possession.ownerId).toBe(owner.id);
    expect(d).toBeLessThan(0.45);
    expect(Math.hypot(w.ball.velocity.x, w.ball.velocity.z)).toBeLessThan(0.3);
  });
});

describe('Shooting feel', () => {
  it('a curler (Z+D) bends back toward goal', () => {
    const m = humanMatch(1503);
    tap(m, 'shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const s = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
    const gk = w.team('away').getPlayers().find((p) => p.isGoalkeeper)!;
    for (const p of w.players) if (p !== s && p !== gk) p.placeAt(-16, -8 + p.id * 1.6, 0);
    gk.placeAt(19.2, 0, Math.PI);
    s.placeAt(6.65, -2.5, 0);
    w.ball.placeAt(7, -2.5);
    w.possession.gainControl(s.id, 'home', c.simulationTime);
    let firstVz = Number.NaN;
    let lastVz = Number.NaN;
    let kicked = false;
    c.events.on('BallKicked', (e) => (kicked = e.kind === 'shot'));
    m.input.hold('right');
    m.run(0.1);
    m.input.hold('modifier', 'shoot');
    m.run(0.3);
    m.input.release('shoot');
    for (let i = 0; i < 60; i++) {
      m.run(DT);
      if (i === 30) m.input.release('right', 'modifier');
      if (!kicked || w.possession.state !== 'shot') continue;
      if (Number.isNaN(firstVz)) firstVz = w.ball.velocity.z;
      lastVz = w.ball.velocity.z;
    }
    expect(kicked).toBe(true);
    // Side spin bends the flight: the sideways speed changes markedly in a fraction of a second.
    expect(Math.abs(lastVz - firstVz)).toBeGreaterThan(0.6);
  });
});
