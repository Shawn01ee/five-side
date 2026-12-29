import { describe, expect, it } from 'vitest';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { wrapAngle } from '../src/domain/math/Vec';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

interface Scene {
  m: HumanMatch;
  owner: Player;
  techniques: Technique[];
  kicks: Array<{ kind: string; speed: number }>;
}

/** Ball at the home pivot's feet in open space, facing +X (toward the away goal). */
const scene = (seed: number, opponentsAway = true): Scene => {
  const m = humanMatch(seed);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const owner = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  if (opponentsAway) for (const p of w.players) if (p !== owner && p.side === 'away') p.placeAt(-19, -9 + p.id, 0);
  owner.placeAt(2, 0, 0);
  w.ball.placeAt(2.3, 0);
  w.possession.gainControl(owner.id, 'home', m.runtime.coordinator.simulationTime);
  m.run(0.1);
  const techniques: Technique[] = [];
  const kicks: Array<{ kind: string; speed: number }> = [];
  m.runtime.coordinator.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  m.runtime.coordinator.events.on('BallKicked', (e) => kicks.push({ kind: e.kind, speed: e.speed }));
  return { m, owner, techniques, kicks };
};

const tap = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

describe('Skill moves and advanced controls', () => {
  it('Shift alone performs a step-over and keeps the ball', () => {
    const { m, owner, techniques } = scene(41);
    tap(m, 'skill');
    m.run(0.6);
    expect(techniques).toEqual(['stepOver']);
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('Shift + forward knocks the ball ahead and bursts after it', () => {
    const { m, owner, techniques } = scene(42);
    const x0 = owner.position.x;
    m.input.hold('right', 'sprint');
    tap(m, 'skill');
    m.run(0.8);
    m.input.release('right', 'sprint');
    expect(techniques).toEqual(['burst']);
    expect(owner.position.x - x0).toBeGreaterThan(3.5);
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('Shift + back drags the ball back and turns the player round', () => {
    const { m, owner, techniques } = scene(43);
    m.input.hold('left');
    tap(m, 'skill');
    m.run(0.5);
    m.input.release('left');
    expect(techniques).toEqual(['dragBack']);
    expect(Math.abs(wrapAngle(owner.facing - Math.PI))).toBeLessThan(0.5);
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('Shift + sideways side-steps with the ball', () => {
    const { m, owner, techniques } = scene(44);
    const z0 = owner.position.z;
    m.input.hold('up');
    tap(m, 'skill');
    m.run(0.4);
    m.input.release('up');
    expect(techniques).toEqual(['sideStep']);
    expect(z0 - owner.position.z).toBeGreaterThan(0.8); // screen up = -Z
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('D then S fakes the shot: no shot is struck and the ball is kept', () => {
    const { m, owner, techniques, kicks } = scene(45);
    m.input.hold('shoot');
    m.run(0.2);
    tap(m, 'shortPass');
    m.input.release('shoot');
    m.run(0.6);
    expect(techniques).toEqual(['fakeShot']);
    expect(kicks).toEqual([]);
    expect(m.runtime.world.possession.ownerId).toBe(owner.id);
  });

  it('Z + S plays a driven pass, harder than a normal one', () => {
    const a = scene(46);
    tap(a.m, 'shortPass');
    a.m.run(0.3);
    const b = scene(46);
    b.m.input.hold('modifier');
    tap(b.m, 'shortPass');
    b.m.run(0.3);
    b.m.input.release('modifier');
    expect(b.techniques).toEqual(['driven']);
    expect(b.kicks[0]!.speed).toBeGreaterThan(a.kicks[0]!.speed * 1.15);
  });

  it('Q + S passes and sends the passer on a forward run', () => {
    const { m, owner, techniques } = scene(47);
    const x0 = owner.position.x;
    m.input.hold('teammate');
    tap(m, 'shortPass');
    m.input.release('teammate');
    m.run(1.6);
    expect(techniques).toEqual(['passAndRun']);
    expect(owner.isHumanControlled).toBe(false);
    expect(owner.position.x - x0).toBeGreaterThan(3);
  });

  it('Q + W plays a lofted through ball', () => {
    const { m, techniques, kicks } = scene(48);
    m.input.hold('teammate');
    tap(m, 'throughPass');
    m.input.release('teammate');
    m.run(0.3);
    // (Struck with the weaker foot when the runner happens to be on that side.)
    expect(techniques.filter((t) => t !== 'weakFoot')).toEqual(['loftedThrough']);
    expect(kicks[0]?.kind).toBe('lofted');
  });

  it('W while defending sends our goalkeeper off the line', () => {
    const m = humanMatch(49);
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const carrier = w.team('away').getOutfieldPlayers()[0]!;
    for (const p of w.players) if (p !== carrier && p.side === 'away') p.placeAt(18, -9 + p.id, 0);
    carrier.placeAt(-12, 1, Math.PI);
    w.ball.placeAt(-12.3, 1);
    w.possession.gainControl(carrier.id, 'away', m.runtime.coordinator.simulationTime);
    m.run(0.1);
    const keeper = w.team('home').getGoalkeeper()!;
    const offLine = (): number => keeper.position.x + w.pitch.halfLength;
    const start = offLine();
    m.input.hold('throughPass');
    // While the opponent still has the ball (a 99-rated carrier shoots quickly from here).
    let moved = 0;
    for (let i = 0; i < 120 && w.possession.ownerSide === 'away'; i++) {
      m.run(DT);
      moved = Math.max(moved, offLine() - start);
    }
    m.input.release('throughPass');
    expect(moved).toBeGreaterThan(0.7);
  });
});
