import { describe, expect, it } from 'vitest';
import { IdleController } from '../src/application/Tutorial';
import { landingRingScale } from '../src/rendering/views/LandingMarker';
import { DT, humanMatch } from './support/TestHarness';

describe('Ball readability', () => {
  it('the landing marker points at where a lofted pass really comes down', () => {
    const m = humanMatch(23);
    m.input.hold('shortPass');
    m.run(0.02);
    m.input.release('shortPass');
    m.run(0.4);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    const home = w.team('home').getPlayers().filter((p) => !p.isGoalkeeper);
    const [a, b] = [home[0]!, home[1]!];
    for (const p of w.players) {
      if (p === a) continue;
      p.assignController(new IdleController());
      if (p !== b) p.placeAt(p.side === 'away' ? -19 : -16, -8 + p.id * 1.5, 0);
    }
    a.placeAt(-6, 0, 0);
    b.placeAt(8, 3, Math.PI);
    c.stageBall(-5.65, 0, a.id);
    (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(a.id);
    m.run(0.1);
    expect(c.snapshot.landing.active).toBe(false); // on the ground at his feet

    m.input.hold('loftedPass');
    m.run(DT);
    m.input.release('loftedPass');
    m.run(0.15);
    // Nobody under it: the receiver would chest it down before it lands.
    b.placeAt(8, -9, Math.PI);
    // Read the marker once the ball is up, then find where it actually lands.
    let predicted: { x: number; z: number } | null = null;
    let wasHigh = false;
    let landed: { x: number; z: number } | null = null;
    for (let i = 0; i < Math.round(3 / DT) && !landed; i++) {
      m.run(DT);
      const s = c.snapshot;
      if (!predicted && s.ball.y > 1 && s.landing.active) predicted = { x: s.landing.x, z: s.landing.z };
      if (w.ball.position.y > 0.6) wasHigh = true;
      if (wasHigh && w.ball.position.y < 0.15) landed = { x: w.ball.position.x, z: w.ball.position.z };
    }
    expect(predicted).not.toBeNull();
    expect(landed).not.toBeNull();
    expect(Math.hypot(predicted!.x - landed!.x, predicted!.z - landed!.z)).toBeLessThan(0.3);
  });

  it('no marker while the keeper holds the ball', () => {
    const m = humanMatch(4);
    const w = m.runtime.world;
    const c = m.runtime.coordinator;
    m.run(1);
    const gk = w.team('away').getGoalkeeper()!;
    c.stageBall(gk.position.x, gk.position.z, null);
    w.ball.holdAt(gk.position.x, 1.2, gk.position.z);
    w.possession.holdByGoalkeeper(gk.id, 'away', c.simulationTime);
    m.run(DT * 2);
    expect(c.snapshot.possession.state).toBe('gkHeld');
    expect(c.snapshot.landing.active).toBe(false);
  });

  it('the ring tightens as the ball comes down', () => {
    expect(landingRingScale(2)).toBeCloseTo(1.5, 5);
    expect(landingRingScale(0.6)).toBeLessThan(landingRingScale(1.2));
    expect(landingRingScale(0)).toBeCloseTo(0.7, 5);
  });
});
