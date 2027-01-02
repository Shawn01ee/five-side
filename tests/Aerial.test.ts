import { describe, expect, it } from 'vitest';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { Vec2, Vec3 } from '../src/domain/math/Vec';
import { ShootingSystem } from '../src/simulation/actions/ShootingSystem';
import { aerialKindAt } from '../src/simulation/actions/ActionResolver';
import { DT, humanMatch, type HumanMatch } from './support/TestHarness';

interface Scene {
  m: HumanMatch;
  me: Player;
  techniques: Technique[];
  kicks: Array<{ kind: string; speed: number }>;
}

/** The controlled player near goal, everyone else out of the way, a loose ball in the air in front of him. */
const scene = (height: number, ahead = 0.92, facing = 0, fallingSpeed = 0, playerX = 11, toward = 0): Scene => {
  const m = humanMatch(31);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const meId = m.runtime.coordinator.snapshot.controlledPlayerId!;
  const me = w.player(meId);
  for (const p of w.players) if (p !== me) p.placeAt(p.side === 'away' ? 6 : -18, p.side === 'away' ? -9 + p.id * 2 : -9 + p.id, 0);
  w.team('away').getGoalkeeper()?.placeAt(19, 0, Math.PI);
  me.placeAt(playerX, 0, facing);
  w.possession.loseControl();
  w.ball.placeAt(playerX + ahead, 0.2, height);
  if (fallingSpeed || toward) w.ball.kick(new Vec3(-toward, fallingSpeed, 0));
  m.run(DT); // the controller works from the last published snapshot: let it see the ball in the air
  const techniques: Technique[] = [];
  const kicks: Array<{ kind: string; speed: number }> = [];
  m.runtime.coordinator.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  m.runtime.coordinator.events.on('BallKicked', (e) => kicks.push({ kind: e.kind, speed: e.speed }));
  return { m, me, techniques, kicks };
};

/** A ball coming at his head. */
const cross = (height = 1.8): Scene => scene(height, 1.7, 0, 0, 11, 7);

const tap = (m: HumanMatch, ...keys: Parameters<HumanMatch['input']['hold']>): void => {
  m.input.hold(...keys);
  m.run(DT);
  m.input.release(...keys);
};

describe('Volleys and headers', () => {
  it('classifies a strike by the ball height', () => {
    expect(aerialKindAt(0.2)).toBeNull();
    expect(aerialKindAt(0.8)).toBe('volley');
    expect(aerialKindAt(1.5)).toBe('header');
    expect(aerialKindAt(2.6)).toBeNull();
  });

  it('D on a ball in the air at knee height is a volley shot, struck at once', () => {
    const { m, techniques, kicks } = scene(0.8);
    tap(m, 'shoot');
    m.run(0.14);
    expect(techniques).toContain('volley');
    expect(kicks.some((k) => k.kind === 'shot')).toBe(true);
    expect(m.runtime.world.ball.velocity.x).toBeGreaterThan(5); // toward the away goal (+x)
  });

  it('D on a ball at head height is a header, weaker than the volley', () => {
    const volley = scene(0.9);
    tap(volley.m, 'shoot');
    volley.m.run(0.4);
    const header = cross();
    tap(header.m, 'shoot');
    header.m.run(0.4);
    expect(header.techniques).toContain('header');
    expect(header.kicks.find((k) => k.kind === 'shot')!.speed).toBeLessThan(volley.kicks.find((k) => k.kind === 'shot')!.speed * 0.85);
  });

  it('S on a ball in the air is a passing volley or header to a teammate, A a lobbed one', () => {
    const pass = scene(0.9);
    tap(pass.m, 'shortPass');
    pass.m.run(0.4);
    expect(pass.techniques).toContain('volley');
    expect(pass.kicks.some((k) => k.kind === 'pass')).toBe(true);

    const lob = cross(1.7);
    tap(lob.m, 'loftedPass');
    lob.m.run(0.4);
    expect(lob.techniques).toContain('header');
    expect(lob.kicks.some((k) => k.kind === 'lofted')).toBe(true);
  });

  it('Q + D is a chipped volley', () => {
    const { m, techniques, kicks } = scene(0.9);
    tap(m, 'teammate', 'shoot');
    m.run(0.5);
    expect(techniques).toContain('volley');
    expect(kicks.some((k) => k.kind === 'chip')).toBe(true);
  });

  it('a ball too high, or too far away, is not struck', () => {
    const high = scene(2.7);
    tap(high.m, 'shoot');
    high.m.run(0.3);
    expect(high.kicks).toHaveLength(0);
    const far = scene(1.0, 1.7);
    tap(far.m, 'shoot');
    far.m.run(0.3);
    expect(far.techniques).not.toContain('volley');
  });

  it('pressed early he waits for the ball to come down to him, and goes for it when he can reach it', () => {
    const { m, me, techniques } = scene(1.75, 0.9);
    tap(m, 'shoot');
    m.run(0.05);
    expect(me.action.kind).toBe('none'); // his head does not reach a ball that far away
    m.run(0.4);
    expect(techniques).toContain('volley');
  });

  it('shows the header pose while the header is being played', () => {
    const { m } = cross();
    tap(m, 'shoot');
    let seen = false;
    for (let i = 0; i < 40; i++) {
      m.run(DT);
      const snap = m.runtime.coordinator.snapshot;
      if (snap.players.some((p) => p.action === 'kick' && p.kickKind === 'header')) seen = true;
    }
    expect(seen).toBe(true);
  });

  it('volleys and headers are less accurate than a settled shot', () => {
    const spread = (aerial: 'volley' | 'header' | null): number => {
      const m = humanMatch(9);
      const w = m.runtime.world;
      const shooter = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
      for (const p of w.players) if (p !== shooter) p.placeAt(-18, -9 + p.id, 0);
      shooter.placeAt(11, 0, 0);
      const shooting = new ShootingSystem(w);
      const headings: number[] = [];
      for (let i = 0; i < 200; i++) {
        w.ball.placeAt(11.3, 0);
        shooting.execute(shooter, 'normal', 0.6, new Vec2(0, 1), m.runtime.coordinator.snapshot, 10 + i, aerial);
        headings.push(Math.atan2(w.ball.velocity.z, w.ball.velocity.x));
      }
      const mean = headings.reduce((a, b) => a + b, 0) / headings.length;
      return Math.sqrt(headings.reduce((a, b) => a + (b - mean) ** 2, 0) / headings.length);
    };
    const settled = spread(null);
    expect(spread('volley')).toBeGreaterThan(settled * 1.4);
    expect(spread('header')).toBeGreaterThan(settled * 1.2);
  });
});

describe('Side volleys and overhead kicks', () => {
  it('strikes a falling ball across the body with a side volley while facing sideways', () => {
    const { m, me, techniques } = scene(1.34, 0.83, Math.PI / 2);
    const facing = me.facing;
    tap(m, 'shoot');
    expect(me.action.kickKind).toBe('sideVolley');
    m.run(0.14);
    expect(techniques).toContain('sideVolley');
    expect(m.runtime.world.ball.velocity.x).toBeGreaterThan(5);
    expect(me.facing).toBeCloseTo(facing);
  });

  it('requires Shift + D and kicks over the shoulder only with a valid falling ball', () => {
    const normal = scene(2.10, 0.25, Math.PI, -2.8);
    tap(normal.m, 'shoot');
    normal.m.run(0.2);
    expect(normal.techniques).not.toContain('overhead');

    const { m, me, kicks, techniques } = scene(2.10, 0.25, Math.PI, -2.8);
    const facing = me.facing;
    tap(m, 'skill', 'shoot');
    expect(me.action.kickKind).toBe('overhead');
    m.run(0.23);
    expect(techniques).toEqual(['overhead']);
    expect(kicks).toHaveLength(1);
    expect(m.runtime.world.ball.velocity.x).toBeGreaterThan(8);
    expect(me.facing).toBeCloseTo(facing);
    expect(me.action.isBusy).toBe(true);
    m.run(0.8);
    expect(me.action.isBusy).toBe(false);
  });

  it.each([
    ['facing goal', 2.10, 0.25, 0, -2.8, 11],
    ['outside shooting range', 2.10, 0.25, Math.PI, -2.8, 7],
    ['out of reach', 2.10, 0.85, Math.PI, -2.8, 11],
    ['on a rising ball', 1.55, 0.25, Math.PI, 1.7, 11],
    ['below the contact window', 1.34, 0.25, Math.PI, -0.6, 11],
  ])('leaves the overhead kick unavailable %s', (_label, height, ahead, facing, vy, position) => {
    const { m, me, kicks } = scene(height, ahead, facing, vy, position);
    tap(m, 'skill', 'shoot');
    expect(me.action.kickKind).not.toBe('overhead');
    m.run(0.22);
    expect(kicks).toHaveLength(0);
  });

  it('declines an attempt in a crowded area', () => {
    const { m, me, techniques } = scene(2.10, 0.25, Math.PI, -2.8);
    m.runtime.world.player(6).placeAt(me.position.x + 1.5, me.position.z, 0);
    tap(m, 'skill', 'shoot');
    expect(me.action.kickKind).not.toBe('overhead');
    m.run(0.22);
    expect(techniques).not.toContain('overhead');
  });

  it('checks clearance again at contact and aborts if a defender closes in', () => {
    const { m, me, techniques } = scene(2.10, 0.25, Math.PI, -2.8);
    tap(m, 'skill', 'shoot');
    expect(me.action.kickKind).toBe('overhead');
    m.runtime.world.player(6).placeAt(me.position.x + 0.8, me.position.z + 0.45, 0);
    m.run(0.25);
    expect(techniques).not.toContain('overhead');
  });
});
