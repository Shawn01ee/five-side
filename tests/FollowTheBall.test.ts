import { describe, expect, it } from 'vitest';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { loadControl, saveControl } from '../src/infrastructure/ControlSettings';
import type { JsonSlot } from '../src/infrastructure/JsonSlot';
import { BroadcastCamera, follow } from '../src/rendering/BroadcastCamera';
import { AutoSwitch } from '../src/simulation/controllers/AutoSwitch';
import { DT, humanMatch } from './support/TestHarness';

const C = GameplayConfig.autoSwitch;

/** Ours defend the goal at -x: 1 and 2 left and right at the back, 3 up front; the others have the ball at 6. */
const scene = (): MatchSnapshotState => {
  const s = createMatchSnapshot(10);
  const at: ReadonlyArray<readonly [number, number]> = [[-19, 0], [-8, -6], [-8, 6], [4, 0], [9, 9], [19, 0], [-3, -6], [-3, 7], [6, 0], [8, 4]];
  at.forEach(([x, z], id) => Object.assign(s.players[id]!, { id, side: id < 5 ? 'home' : 'away', x, z, isGoalkeeper: id % 5 === 0 }));
  s.phase = 'inPlay';
  s.ball.x = -2.7;
  s.ball.z = -6;
  Object.assign(s.possession, { state: 'controlled', ownerId: 6, teamInPossession: 'away' });
  return s;
};
/** Asks every step for a while; whom it hands over to, and after how long. */
const ask = (a: AutoSwitch, s: MatchSnapshotState, me: number, seconds = 1, from = 10): { id: number | null; after: number } => {
  for (let t = 0; t < seconds; t += DT) {
    const id = a.next(s, 'home', me, -1, null, from + t);
    if (id !== null) return { id, after: t };
  }
  return { id: null, after: seconds };
};

describe('Control follows the ball', () => {
  it('to the man who can get to it, almost at once; and on with the next pass', () => {
    const s = scene();
    const a = new AutoSwitch();
    const first = ask(a, s, 3);
    expect(first.id).toBe(1);
    expect(first.after).toBeLessThan(0.3);
    a.switched(3, 10);
    // Played across to the man on the other side: our man there takes over while it rolls.
    Object.assign(s.possession, { state: 'pass', ownerId: null, intendedReceiverId: 7 });
    Object.assign(s.ball, { x: -2.9, z: -4, vx: 0, vz: 9 });
    const second = ask(a, s, 1, 2, 10.2);
    expect(second.id).toBe(2);
    expect(second.after).toBeLessThan(C.rest);
  });

  it('not away from a man who is at it, or in a tackle', () => {
    const s = scene();
    Object.assign(s.players[1]!, { x: -4.5, z: -6.4 });
    Object.assign(s.players[3]!, { x: -2.9, z: -5 }); // a little nearer, but the user has him
    expect(ask(new AutoSwitch(), s, 1).id).toBeNull();
    const t = scene();
    t.players[3]!.action = 'slide';
    expect(ask(new AutoSwitch(), t, 3).id).toBeNull();
  });

  it('keeps its hands off for a moment after the user has chosen himself', () => {
    const a = new AutoSwitch();
    a.chosen(10);
    expect(ask(a, scene(), 3, C.hands - 0.05).id).toBeNull();
    expect(ask(a, scene(), 3, 1, 10 + C.hands).id).toBe(1);
  });

  it('or only when the ball changes hands, if the user would rather have that', () => {
    const a = new AutoSwitch();
    a.everyPass = false;
    a.turnover('away', 10);
    expect(ask(a, scene(), 3, 0.3, 10).id).toBe(1);
    a.switched(3, 10.2);
    // Their next pass: nothing; he changes men himself.
    a.turnover('away', 12);
    expect(ask(a, scene(), 3, 2, 12).id).toBeNull();
  });

  it('and the choice is remembered', () => {
    let kept: unknown = null;
    const slot = { read: () => kept, write: (v: unknown) => ((kept = v), true) } as unknown as JsonSlot;
    expect(loadControl(slot)).toEqual({});
    saveControl(slot, { followBall: false });
    expect(loadControl(slot)).toEqual({ followBall: false });
    kept = { followBall: 'yes' };
    expect(loadControl(slot)).toEqual({});
  });

  it('in a match: hardly ever there and back again, and never to the keeper', () => {
    let switches = 0;
    let back = 0;
    for (const seed of [3, 4, 5]) {
      const m = humanMatch(seed);
      const c = m.runtime.coordinator;
      let last = { from: -1 as number | null, at: -9 };
      c.events.on('PlayerSwitched', ({ fromId, toId }) => {
        if (c.snapshot.possession.teamInPossession === 'home' || c.snapshot.phase !== 'inPlay') return;
        switches++;
        if (toId === last.from && c.simulationTime - last.at < 1) back++;
        last = { from: fromId, at: c.simulationTime };
        expect(m.runtime.world.player(toId).isGoalkeeper).toBe(false);
      });
      m.input.hold('shortPass');
      m.run(0.05);
      m.input.release('shortPass');
      m.run(60);
    }
    expect(switches).toBeGreaterThan(5);
    expect(back / switches).toBeLessThan(0.15);
  });
});

describe('The camera follows it', () => {
  it('starts and stops gently, arrives, and does the same at any frame rate', () => {
    const run = (fps: number): { x: number; fastest: number; jump: number } => {
      let [x, v] = [0, 0] as readonly [number, number];
      let fastest = 0;
      let jump = 0;
      for (let t = 0; t < 0.6; t += 1 / fps) {
        const was = v;
        [x, v] = follow(x, v, 10, 0.3, 1 / fps);
        fastest = Math.max(fastest, v);
        jump = Math.max(jump, Math.abs(v - was) * fps);
        expect(x).toBeLessThanOrEqual(10.0001); // no swinging past it
      }
      return { x, fastest, jump };
    };
    expect(run(120).x).toBeGreaterThan(8.5);
    expect(Math.abs(run(30).x - run(120).x)).toBeLessThan(0.35);
  });

  it('a new man under control does not tug at the picture', () => {
    const input = { ballX: 0, ballY: 0.11, ballZ: 0, ballVX: 0, ballVZ: 0, playerX: -9, playerZ: 0 };
    const cam = new BroadcastCamera();
    cam.setAspect(16 / 9);
    cam.snap(input);
    let was = cam.target.x;
    let v = 0;
    let most = 0;
    for (let i = 0; i < 120; i++) {
      cam.update({ ...input, playerX: 9 }, 1 / 60);
      const now = (cam.target.x - was) * 60;
      most = Math.max(most, Math.abs(now - v) * 60);
      v = now;
      was = cam.target.x;
    }
    expect(most).toBeLessThan(130); // 1100 m/s² when it went for it at once
    expect(cam.target.x).toBeCloseTo(9 * 0.35, 1);
  });
});
