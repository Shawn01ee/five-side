import { describe, expect, it } from 'vitest';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { firstTimeErrorFactor } from '../src/domain/rules/FirstTime';
import type { PlayerId } from '../src/domain/models/Types';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

interface Scene {
  m: HumanMatch;
  a: Player;
  b: Player;
  techniques: Technique[];
  kicks: Array<{ playerId: PlayerId; kind: string }>;
  /** Every player who had the ball under control, in order. */
  owners: PlayerId[];
}

type Switcher = { switchTo(id: PlayerId): void };

/**
 * Two home outfield players, A on the ball and B `gap` metres up the pitch (home attacks +x),
 * the user on A, everyone else far away.
 */
const scene = (ax: number, bx: number, bz = 0): Scene => {
  const m = humanMatch(23);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const home = w.team('home').getPlayers().filter((p) => !p.isGoalkeeper);
  const [a, b] = [home[0]!, home[1]!];
  for (const p of w.players) if (p !== a && p !== b) p.placeAt(p.side === 'away' ? -19 : -16, -8 + p.id * 1.5, 0);
  w.team('away').getGoalkeeper()?.placeAt(19.5, 0, Math.PI);
  a.placeAt(ax, bz, 0);
  b.placeAt(bx, bz, Math.PI);
  const c = m.runtime.coordinator;
  c.stageBall(ax + 0.35, bz, a.id);
  (c as unknown as { sys: { switcher: Switcher } }).sys.switcher.switchTo(a.id);
  m.run(DT);
  const techniques: Technique[] = [];
  const kicks: Array<{ playerId: PlayerId; kind: string }> = [];
  const owners: PlayerId[] = [];
  c.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  c.events.on('BallKicked', (e) => kicks.push({ playerId: e.playerId, kind: e.kind }));
  c.events.on('PossessionChanged', (e) => {
    if (e.ownerId !== null) owners.push(e.ownerId);
  });
  return { m, a, b, techniques, kicks, owners };
};

const tap = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

/** A passes to B along the ground (the arrow points at B). */
const passToB = (s: Scene): void => {
  s.m.input.hold('right');
  tap(s.m, 'shortPass');
  s.m.input.release('right');
  s.m.run(0.15);
};

describe('One-touch pre-input', () => {
  it('the cursor follows the pass, and S pressed while it is on its way plays it first time, without a controlling touch', () => {
    const s = scene(-2, 8);
    const c = s.m.runtime.coordinator;
    passToB(s);
    expect(c.snapshot.controlledPlayerId).toBe(s.b.id);
    expect(c.snapshot.possession.intendedReceiverId).toBe(s.b.id);

    // Long before it arrives (well beyond the old 0.35 s buffer).
    tap(s.m, 'shortPass');
    s.m.run(0.6);
    expect(c.snapshot.oneTouch).toBe('pass');
    expect(s.kicks.filter((k) => k.playerId === s.b.id)).toHaveLength(0);

    s.m.run(1.2);
    expect(s.kicks.some((k) => k.playerId === s.b.id && k.kind === 'pass')).toBe(true);
    expect(s.techniques).toContain('oneTouch');
    expect(s.owners).not.toContain(s.b.id);
    expect(c.snapshot.oneTouch).toBeNull();
  });

  it('the one-touch pass goes on to another teammate, and control follows it again', () => {
    const s = scene(-2, 8);
    const c = s.m.runtime.coordinator;
    passToB(s);
    tap(s.m, 'shortPass');
    s.m.run(1.8);
    const receiver = c.snapshot.possession.intendedReceiverId ?? c.snapshot.possession.ownerId;
    expect(receiver).not.toBeNull();
    expect(receiver).not.toBe(s.b.id);
    expect(s.m.runtime.world.player(receiver!).side).toBe('home');
    expect(c.snapshot.controlledPlayerId).toBe(receiver);
  });

  it('D pressed for an incoming pass in front of goal is a first-time shot', () => {
    const s = scene(4, 12, 1.5);
    passToB(s);
    tap(s.m, 'shoot');
    s.m.run(0.2);
    expect(s.m.runtime.coordinator.snapshot.oneTouch).toBe('shoot');
    s.m.run(1.2);
    expect(s.techniques).toContain('firstTime');
    expect(s.kicks.some((k) => k.playerId === s.b.id && k.kind === 'shot')).toBe(true);
    expect(s.owners).not.toContain(s.b.id);
  });

  it('an interception cancels the press: it is not played on a later ball', () => {
    const s = scene(-2, 8);
    const c = s.m.runtime.coordinator;
    const w = s.m.runtime.world;
    passToB(s);
    tap(s.m, 'shortPass');
    s.m.run(0.2);
    expect(c.snapshot.oneTouch).toBe('pass');

    // An opponent steps in and takes it.
    const thief = w.team('away').getPlayers().find((p) => !p.isGoalkeeper)!;
    thief.placeAt(w.ball.position.x + 0.3, w.ball.position.z, Math.PI);
    c.stageBall(w.ball.position.x, w.ball.position.z, thief.id);
    s.m.run(DT * 2);
    expect(c.snapshot.oneTouch).toBeNull();

    // A loose ball then rolls to B: he controls it, the old press does not fire.
    thief.placeAt(-19, 9, 0);
    c.stageBall(s.b.position.x - 4, s.b.position.z, null);
    w.ball.kick({ x: 6, y: 0, z: 0 } as never);
    s.m.run(1.2);
    expect(s.kicks.filter((k) => k.playerId === s.b.id)).toHaveLength(0);
    expect(s.techniques).not.toContain('oneTouch');
  });

  it('a press for a ball that never reaches him runs out', () => {
    const s = scene(-2, 8);
    const c = s.m.runtime.coordinator;
    const w = s.m.runtime.world;
    passToB(s);
    tap(s.m, 'shortPass');
    s.m.run(0.1);
    expect(c.snapshot.oneTouch).toBe('pass');
    // It is deflected away and rolls out toward the far touchline.
    w.ball.kick({ x: 0, y: 0, z: -9 } as never);
    w.possession.loseControl();
    s.m.run(2.8);
    expect(c.snapshot.oneTouch).toBeNull();
    expect(s.kicks.filter((k) => k.playerId === s.b.id)).toHaveLength(0);
  });

  it('a first-time strike is less accurate the faster the ball and the poorer the first touch', () => {
    expect(firstTimeErrorFactor(0, 0.5)).toBe(1);
    expect(firstTimeErrorFactor(8, 0.5)).toBeGreaterThan(firstTimeErrorFactor(4, 0.5));
    expect(firstTimeErrorFactor(8, 0.3)).toBeGreaterThan(firstTimeErrorFactor(8, 0.9));
  });
});
