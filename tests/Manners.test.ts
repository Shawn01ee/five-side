import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { mannerOf, NAMED } from '../src/application/Manners';
import { PlayerPool } from '../src/application/PlayerPool';
import { runStride } from '../src/domain/models/Gait';
import { OwnStride, PLAIN, type RunFormId, type ShotFormId } from '../src/domain/models/Manner';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { Shots } from '../src/rendering/motion/clips';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { DT, humanMatch } from './support/TestHarness';

const LOOK = { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, number: null };
const FRAME = 1 / 60;
const RUNS = Object.keys(OwnStride) as RunFormId[];

/** Two seconds of a straight run: where the feet are, and how far he leans. */
const run = (form: RunFormId, speed: number): { feet: Vector3[][]; lean: number; steps: number; hips: number } => {
  const view = new PlayerView(0, LOOK, new RigMaterialCache(), 1, { run: form, shot: 'drive' });
  const s = createMatchSnapshot(1);
  const p = s.players[0]!;
  Object.assign(p, { vx: speed, vz: 0, facing: 0, speed });
  const feet: Vector3[][] = [[], []];
  let lean = 0;
  let hips = Infinity;
  let steps = 0;
  for (let n = 0; n < 180; n++) {
    p.x += speed * FRAME;
    view.update(s, s, 1, FRAME, { x: p.x + 5, y: 0.11, z: 0 });
    view.rig.root.updateMatrixWorld(true);
    view.rig.toes.forEach((g, i) => feet[i]!.push(g.getWorldPosition(new Vector3())));
    if (n < 60) continue;
    lean -= (view.rig.spine.rotation.z + view.rig.chest.rotation.z) / 120;
    hips = Math.min(hips, view.rig.hips.position.y);
    for (const path of feet) if (path[n]!.y < 0.02 && path[n - 1]!.y >= 0.02) steps++;
  }
  return { feet, lean, steps, hips };
};

/** One shot at a jog, played by the game with the key held this long; then drawn as each man would hit it. */
const shot = (held: number): { frames: MatchSnapshotState[]; me: number; struck: number } => {
  const m = humanMatch(3);
  const { world, coordinator } = m.runtime;
  m.input.hold('shortPass');
  m.run(DT);
  m.input.release('shortPass');
  m.run(0.4);
  const me = world.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  (coordinator as unknown as { sys: { switcher: { switchTo(id: number): void } } }).sys.switcher.switchTo(me.id);
  for (const p of world.players) if (p !== me) p.placeAt(p.side === 'home' ? -18 : 18, -9 + p.id * 2, 0);
  me.placeAt(-2, 0, 0);
  world.ball.placeAt(-1.7, 0);
  world.possession.gainControl(me.id, 'home', coordinator.simulationTime);
  m.input.hold('right');
  m.run(0.5);
  m.input.hold('shoot');
  m.run(held);
  m.input.release('shoot');
  const frames: MatchSnapshotState[] = [];
  let struck = -1;
  for (let i = 0; i < 1.1 / DT; i++) {
    m.run(DT);
    const frame = createMatchSnapshot(world.players.length);
    copyMatchSnapshot(coordinator.snapshot, frame);
    frames.push(frame);
    const p = frame.players[me.id]!;
    if (struck < 0 && p.action === 'kick' && p.actionPhase !== 'windup') struck = i;
  }
  expect(struck).toBeGreaterThan(0);
  return { frames, me: me.id, struck };
};

/** How near the foot comes to the ball, how high it goes after it, both feet off the ground, and the most upright his back is. */
const drawn = (form: ShotFormId, { frames, me, struck }: ReturnType<typeof shot>): { miss: number; high: number; off: number; back: number } => {
  const view = new PlayerView(me, LOOK, new RigMaterialCache(), 1, { run: 'plain', shot: form });
  const [toe, other] = [new Vector3(), new Vector3()];
  const seen = { miss: Infinity, high: 0, off: 0, back: Infinity };
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i]!;
    view.update(frames[i - 1]!, b, 1, DT, b.ball);
    view.rig.root.updateMatrixWorld(true);
    view.rig.toes[view.kickLeg].getWorldPosition(toe);
    view.rig.toes[(1 - view.kickLeg) as 0 | 1].getWorldPosition(other);
    const t = (i - struck) * DT;
    if (Math.abs(t) < 0.03) seen.miss = Math.min(seen.miss, Math.hypot(toe.x - b.ball.x, toe.y - b.ball.y, toe.z - b.ball.z));
    if (t <= 0 || t >= 0.25) continue;
    seen.high = Math.max(seen.high, toe.y);
    seen.off = Math.max(seen.off, Math.min(toe.y, other.y));
    seen.back = Math.min(seen.back, -(view.rig.spine.rotation.z + view.rig.chest.rotation.z));
  }
  return seen;
};
const FORMS = Object.keys(Shots) as ShotFormId[];

describe('Everybody runs and shoots his own way', () => {
  it('every name in the lists is somebody, and he keeps his way in every team and season', () => {
    const names = new Set(PlayerPool.map((c) => c.player.name));
    expect(NAMED.filter((n) => !names.has(n))).toEqual([]);
    for (const name of NAMED) {
      const ways = new Set(PlayerPool.filter((c) => c.player.name === name).map((c) => mannerOf(c.player).run));
      expect(ways.size, name).toBe(1);
    }
  });

  it('there are men of every kind, and keepers are left alone', () => {
    const all = PlayerPool.filter((c) => c.player.role !== 'GK').map((c) => mannerOf(c.player));
    for (const form of RUNS) expect(all.filter((m) => m.run === form).length, form).toBeGreaterThan(5);
    for (const form of FORMS) expect(all.filter((m) => m.shot === form).length, form).toBeGreaterThan(3);
    for (const c of PlayerPool) if (c.player.role === 'GK') expect(mannerOf(c.player)).toEqual(PLAIN);
  });

  it.each(RUNS)('%s: no foot slides on the turf or goes through it, and he does not sit down', (form) => {
    for (const speed of [4, 7]) {
      const { feet, hips } = run(form, speed);
      const slid: number[] = [];
      for (const path of feet) for (let n = 61; n < path.length; n++) if (path[n]!.y < 0.01 && path[n - 1]!.y < 0.01) slid.push(path[n]!.distanceTo(path[n - 1]!) / FRAME);
      slid.sort((a, b) => a - b);
      expect(slid[slid.length >> 1]!, `${speed}`).toBeLessThan(0.25);
      expect(Math.min(...feet.flat().map((f) => f.y))).toBeGreaterThan(-0.02);
      expect(hips).toBeGreaterThan(0.8);
    }
  });

  it('they can be told apart: short quick steps or long ones, upright or bent forward', () => {
    const [plain, quick, glide, tall, power] = (['plain', 'quick', 'glide', 'tall', 'power'] as const).map((f) => run(f, 7)) as [ReturnType<typeof run>, ReturnType<typeof run>, ReturnType<typeof run>, ReturnType<typeof run>, ReturnType<typeof run>];
    expect(quick.steps).toBeGreaterThan(plain.steps);
    expect(glide.steps).toBeLessThan(plain.steps);
    expect(tall.lean).toBeLessThan(plain.lean - 0.1);
    expect(power.lean).toBeGreaterThan(plain.lean + 0.08);
  });

  it('with the ball everybody keeps time with his touches', () => {
    for (const form of RUNS) expect(runStride(6, true, OwnStride[form])).toBe(runStride(6, true));
    expect(runStride(1.5, false, OwnStride.quick)).toBe(runStride(1.5, false));
  });

  it('each shot meets the same ball with the foot and goes on in its own way, no further than a footballer does', () => {
    const hard = shot(0.55);
    const seen = Object.fromEntries(FORMS.map((f) => [f, drawn(f, hard)])) as Record<ShotFormId, ReturnType<typeof drawn>>;
    for (const form of FORMS) {
      expect(seen[form].miss, form).toBeLessThan(0.3);
      // The foot no higher than his thigh, off the ground no longer than in a stride, and running again in under half a second.
      expect(seen[form].high, form).toBeLessThan(0.75);
      expect(seen[form].off, form).toBeLessThan(0.3);
      expect(Shots[form].lasts ?? 0.43, form).toBeLessThan(0.47);
    }
    expect(seen.snap.high).toBeLessThan(seen.drive.high - 0.1);
    expect(seen.hammer.high).toBeGreaterThan(seen.drive.high);
    expect(seen.punch.back).toBeLessThan(seen.drive.back);
  });

  it('a soft shot is a small movement, a hard one a big one', () => {
    for (const form of ['drive', 'hammer'] as const) expect(drawn(form, shot(0.1)).high, form).toBeLessThan(drawn(form, shot(0.55)).high - 0.1);
  });
});
