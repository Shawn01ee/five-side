import { describe, expect, it } from 'vitest';
import type { ControlAction } from '../src/domain/interfaces/IHumanInput';
import type { Player } from '../src/domain/entities/Player';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

/** Kick off, then hand the ball to the home pivot in open space with everyone else far away. */
const setUp = (seed = 31): { m: HumanMatch; owner: Player } => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const owner = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  for (const p of w.players) if (p !== owner) p.placeAt(-19, -9 + p.id * 2, 0);
  owner.placeAt(4, 0, 0);
  w.ball.placeAt(4.3, 0);
  w.possession.gainControl(owner.id, 'home', m.runtime.coordinator.simulationTime);
  m.run(0.05);
  return { m, owner };
};

const relBall = (m: HumanMatch, owner: Player): { x: number; z: number; d: number } => {
  const b = m.runtime.world.ball.position;
  const x = b.x - owner.position.x;
  const z = b.z - owner.position.z;
  return { x, z, d: Math.hypot(x, z) };
};

const steer = (m: HumanMatch, keys: ControlAction[], seconds: number, each: () => void): void => {
  m.input.hold(...keys);
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    m.run(DT);
    each();
  }
  m.input.release(...keys);
};

describe('Close-control dribbling (foot-driven carry)', () => {
  it('keeps the ball at the feet through a zig-zag without losing it', () => {
    const { m, owner } = setUp();
    let max = 0;
    let sum = 0;
    let n = 0;
    const sample = (): void => {
      const r = relBall(m, owner);
      max = Math.max(max, r.d);
      sum += r.d;
      n++;
      expect(m.runtime.world.possession.ownerId).toBe(owner.id);
    };
    steer(m, ['right'], 0.6, sample);
    steer(m, ['up'], 0.4, sample);
    steer(m, ['left'], 0.5, sample);
    steer(m, ['down'], 0.5, sample);
    steer(m, ['right', 'down'], 0.4, sample);
    expect(sum / n).toBeLessThan(0.6);
    expect(max).toBeLessThan(1.0);
  });

  it('the ball follows a 90° turn within a quarter of a second', () => {
    const { m, owner } = setUp(32);
    steer(m, ['right'], 0.7, () => undefined);
    m.input.hold('up');
    let followed = -1;
    for (let i = 0; i < 60 && followed < 0; i++) {
      m.run(DT);
      const r = relBall(m, owner);
      // Screen up = -Z: the ball should sit ahead of the body in the new direction.
      if (-r.z / Math.max(r.d, 1e-6) > 0.5) followed = (i + 1) * DT;
    }
    m.input.release('up');
    expect(followed).toBeGreaterThan(0);
    expect(followed).toBeLessThan(0.25);
  });

  it('carries the ball further ahead when sprinting, with periodic knock-ons', () => {
    const { m, owner } = setUp(33);
    let jog = 0;
    let jogN = 0;
    steer(m, ['right'], 0.8, () => {
      jog += relBall(m, owner).d;
      jogN++;
    });
    let sprint = 0;
    let sprintN = 0;
    steer(m, ['right', 'sprint'], 1.2, () => {
      sprint += relBall(m, owner).d;
      sprintN++;
    });
    expect(sprint / sprintN).toBeGreaterThan((jog / jogN) * 1.3);
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('keeps the ball through a sharp turn at full sprint', () => {
    const { m, owner } = setUp(35);
    m.input.hold('right', 'sprint');
    m.run(1.0);
    m.input.release('right');
    m.input.hold('left');
    let max = 0;
    for (let i = 0; i < 120; i++) {
      m.run(DT);
      max = Math.max(max, relBall(m, owner).d);
    }
    m.input.release('left', 'sprint');
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
    expect(max).toBeLessThan(0.9);
  });

  it('C shields the ball on the far side from a nearby opponent', () => {
    const { m, owner } = setUp(34);
    const w = m.runtime.world;
    const defender = w.team('away').getOutfieldPlayers()[0]!;
    defender.placeAt(owner.position.x + 1.2, owner.position.z, Math.PI);
    m.input.hold('precise');
    m.run(0.25);
    const r = relBall(m, owner);
    m.input.release('precise');
    // The defender is at +X; the ball should be on the -X side of the body.
    expect(r.x).toBeLessThan(0);
  });
});
