import { describe, expect, it } from 'vitest';
import type { ControlAction } from '../src/domain/interfaces/IHumanInput';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { DT, humanMatch } from './support/TestHarness';

const LOOK = { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, numberTexture: null };

interface Moment {
  readonly time: number;
  readonly speed: number;
  readonly facing: number;
  readonly kicking: boolean;
  readonly frame: MatchSnapshotState;
}

/** He sprints to the right with the ball in open space, and kicks without letting go of the run. Time 0 is the start of the kick. */
const kickOnTheRun = (key: ControlAction, aim?: ControlAction): Moment[] => {
  const m = humanMatch(3);
  const { world, coordinator } = m.runtime;
  m.input.hold('shortPass');
  m.run(DT);
  m.input.release('shortPass');
  m.run(0.4);
  const me = world.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  (coordinator as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(me.id);
  for (const p of world.players) if (p !== me) p.placeAt(p.side === 'home' ? -18 : 18, -9 + p.id * 2, 0);
  me.placeAt(-9, 0, 0);
  world.ball.placeAt(-8.7, 0);
  world.possession.gainControl(me.id, 'home', coordinator.simulationTime);
  m.input.hold('right', 'sprint');
  m.run(0.85);
  if (aim) m.input.hold(aim);
  m.run(0.05);
  m.input.hold(key);
  m.run(0.05);
  m.input.release(key);
  const all: Moment[] = [];
  let began = -1;
  for (let i = 0; i < 1.2 / DT; i++) {
    m.run(DT);
    if (aim && i === 4) m.input.release(aim);
    const frame = createMatchSnapshot(world.players.length);
    copyMatchSnapshot(coordinator.snapshot, frame);
    const s = frame.players[me.id]!;
    if (began < 0 && s.action === 'kick') began = i;
    all.push({ time: i * DT, speed: s.speed, facing: s.facing, kicking: s.action === 'kick', frame });
  }
  expect(began).toBeGreaterThanOrEqual(0);
  return all.map((a) => ({ ...a, time: a.time - began * DT }));
};
const slowest = (all: readonly Moment[]): number => Math.min(...all.filter((a) => a.time >= 0 && a.time < 0.6).map((a) => a.speed));

describe('One movement runs into the next', () => {
  it('a pass, a cross or a shot on the run is one of his strides: he does not stop for it', () => {
    for (const [key, keeps] of [['shortPass', 0.85], ['loftedPass', 0.8], ['shoot', 0.72]] as const) {
      const all = kickOnTheRun(key);
      const before = all[0]!.speed;
      expect(before, key).toBeGreaterThan(6);
      expect(slowest(all) / before, key).toBeGreaterThan(keeps);
    }
  });

  it('passing to the side he runs on with his body half open, instead of turning to it and back', () => {
    const all = kickOnTheRun('shortPass', 'down');
    const turned = Math.max(...all.filter((a) => a.time >= 0 && a.time < 0.5).map((a) => Math.abs(a.facing)));
    expect(turned).toBeGreaterThan(0.4);
    expect(turned).toBeLessThan(1.25);
    expect(slowest(all)).toBeGreaterThan(4.5);
  });

  it('the strike swings on into the next stride after the kick is over', () => {
    const all = kickOnTheRun('shoot');
    const id = all[0]!.frame.players.findIndex((p) => p.action === 'kick' || p.id === 4);
    const view = new PlayerView(id, LOOK, new RigMaterialCache(), 1);
    const arms: Array<readonly [time: number, out: number]> = [];
    let over = Infinity;
    for (let i = 1; i < all.length; i++) {
      const at = all[i]!;
      view.update(all[i - 1]!.frame, at.frame, 1, DT, at.frame.ball);
      if (at.time > 0.1 && !at.kicking) over = Math.min(over, at.time);
      arms.push([at.time, Math.max(Math.abs(view.rig.shoulders[0].rotation.x), Math.abs(view.rig.shoulders[1].rotation.x))]);
    }
    const out = (from: number, to: number): number => Math.max(...arms.filter(([t]) => t >= from && t < to).map(([, a]) => a));
    // The game is done with the kick, his arms are still out for it (a runner's are at 0.2); a moment later he runs as before.
    expect(out(over, over + 0.06)).toBeGreaterThan(0.3);
    expect(out(over + 0.2, over + 0.6)).toBeLessThan(0.25);
  });

  it('he is firm all the same: set for the strike when the foot meets the ball, and his trunk does not rock afterwards', () => {
    for (const key of ['shortPass', 'loftedPass', 'shoot'] as const) {
      const all = kickOnTheRun(key);
      const id = all[0]!.frame.players.findIndex((p) => p.action === 'kick' || p.id === 4);
      const view = new PlayerView(id, LOOK, new RigMaterialCache(), 1);
      const inside = (view as unknown as { animation: { current: { lean: number; twist: number }; target: { lean: number; twist: number } } }).animation;
      let strike = Infinity;
      let turns = 0;
      let way = 0;
      let extreme = 0;
      for (let i = 1; i < all.length; i++) {
        const at = all[i]!;
        view.update(all[i - 1]!.frame, at.frame, 1, DT, at.frame.ball);
        const me = at.frame.players[id]!;
        const { lean, twist } = inside.current;
        if (strike === Infinity && me.action === 'kick' && me.actionPhase !== 'windup') {
          strike = at.time;
          extreme = lean;
          expect(Math.abs(lean - inside.target.lean) + Math.abs(twist - inside.target.twist), key).toBeLessThan(0.12);
        }
        if (at.time < strike || at.time > strike + 0.6) continue;
        // Leaning forward and back again by more than 3 degrees counts as a turn.
        if ((way >= 0 && lean > extreme) || (way <= 0 && lean < extreme)) {
          way = Math.sign(lean - extreme);
          extreme = lean;
        } else if (Math.abs(lean - extreme) > 0.06) {
          turns++;
          way = Math.sign(lean - extreme);
          extreme = lean;
        }
      }
      expect(strike).toBeLessThan(0.2);
      expect(turns, key).toBeLessThanOrEqual(2);
    }
  });
});
