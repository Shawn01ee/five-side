import { describe, expect, it } from 'vitest';
import { humanMatch, DT } from './support/TestHarness';

/** A (with the ball) and B alone upfield of him, both standing still; everyone else is out of the way. */
const scene = (bx: number, bz: number) => {
  const m = humanMatch(23);
  m.input.hold('shortPass');
  m.run(0.02);
  m.input.release('shortPass');
  m.run(0.4);
  const w = m.runtime.world;
  const c = m.runtime.coordinator;
  const [a, b] = w.team('home').getPlayers().filter((p) => !p.isGoalkeeper) as [ReturnType<typeof w.player>, ReturnType<typeof w.player>];
  for (const p of w.players) if (p !== a && p !== b) p.placeAt(-18, -8 + p.id * 1.5, 0);
  w.team('away').getGoalkeeper()?.placeAt(19.5, 0, Math.PI);
  a.placeAt(-6, 0, 0);
  b.placeAt(bx, bz, 0);
  c.stageBall(-5.65, 0, a.id);
  (c as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(a.id);
  m.run(DT);
  return { m, a, b, c };
};

describe('Through pass', () => {
  it('the receiver sprints on to it at once and takes it in the space, with no key held', () => {
    const { m, b, c } = scene(3, 1);
    const from = b.position.x;
    let kicked = false;
    c.events.on('BallKicked', () => (kicked = true));
    m.input.hold('right', 'throughPass');
    m.run(0.05);
    m.input.release('right', 'throughPass');
    for (let i = 0; i < 0.5 / DT && !kicked; i++) m.run(DT);
    expect(c.snapshot.possession.intendedReceiverId).toBe(b.id);
    expect(c.snapshot.possession.passInto).not.toBeNull();
    let top = 0;
    let taken = -1;
    for (let i = 0; i < 2.5 / DT && taken < 0; i++) {
      m.run(DT);
      top = Math.max(top, Math.hypot(b.velocity.x, b.velocity.z));
      if (c.snapshot.possession.ownerId === b.id) taken = b.position.x;
    }
    expect(top).toBeGreaterThan(5);
    expect(taken).toBeGreaterThan(from + 1.5);
  });

  it('a ball played into space for nobody in particular still has somebody running for it', () => {
    // The arrow points away from the only teammate, so no receiver fits it.
    const { m, a, c } = scene(-9, 7);
    m.input.hold('right', 'throughPass');
    m.run(0.05);
    m.input.release('right', 'throughPass');
    let kicked = false;
    c.events.on('BallKicked', () => (kicked = true));
    for (let i = 0; i < 0.5 / DT && !kicked; i++) m.run(DT);
    const receiver = c.snapshot.possession.intendedReceiverId;
    expect(receiver).not.toBeNull();
    expect(receiver).not.toBe(a.id);
    expect(m.runtime.world.player(receiver!).side).toBe('home');
    m.run(0.6);
    expect(c.snapshot.players[receiver!]!.speed).toBeGreaterThan(3);

  });
});
