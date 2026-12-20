import { describe, expect, it } from 'vitest';
import type { Technique } from '../src/domain/events/GameEvents';
import type { Player } from '../src/domain/entities/Player';
import { Vec2 } from '../src/domain/math/Vec';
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
const scene = (height: number, ahead = 0.92): Scene => {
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
  me.placeAt(11, 0, 0);
  w.possession.loseControl();
  w.ball.placeAt(11 + ahead, 0.2, height);
  m.run(DT); // the controller works from the last published snapshot: let it see the ball in the air
  const techniques: Technique[] = [];
  const kicks: Array<{ kind: string; speed: number }> = [];
  m.runtime.coordinator.events.on('TechniqueUsed', (e) => techniques.push(e.technique));
  m.runtime.coordinator.events.on('BallKicked', (e) => kicks.push({ kind: e.kind, speed: e.speed }));
  return { m, me, techniques, kicks };
};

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
    const header = scene(1.7);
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

    const lob = scene(1.6);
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

  it('shows the header pose while the header is being played', () => {
    const { m } = scene(1.7);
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
