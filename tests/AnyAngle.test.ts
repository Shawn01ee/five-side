import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Player } from '../src/domain/entities/Player';
import { wrapAngle } from '../src/domain/math/Vec';
import { copyMatchSnapshot, createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { PlayerCommand, type ActionIntent } from '../src/domain/models/PlayerCommand';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { cpuMatch, DT } from './support/TestHarness';

const LOOK = { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, number: null };
const rad = (deg: number): number => (deg * Math.PI) / 180;

interface Strike {
  readonly kind: string;
  /** How far foot or forehead stays from the ball as it is struck (m). */
  readonly gap: number;
  /** The fastest he is seen to turn (rad/s). */
  readonly turn: number;
}

/**
 * He stands (or runs) `facing` degrees off the goal; a ball comes from `from` degrees off his front and would
 * pass `near` metres to his right, `height` up. He wants to strike it as soon as he can.
 */
const strike = (what: 'shoot' | 'pass', height: number, facing: number, near: number, from: number, runs: boolean): Strike | null => {
  const rt = cpuMatch(3);
  const { world: w, coordinator: c } = rt;
  for (let i = 0; i < 400 && c.match.phase !== 'inPlay'; i++) c.step(DT);
  const dir = w.attackDirection('home');
  const f = (dir > 0 ? 0 : Math.PI) + rad(facing);
  const me = w.team('home').getPlayers().find((p) => p.identity.role === 'PIV')!;
  const mate = w.team('home').getPlayers().find((p) => p !== me && !p.isGoalkeeper)!;
  let wants = false;
  const intent = (what === 'shoot' ? { kind: 'shoot', style: 'normal', power: 0.8, aim: null } : { kind: 'pass', style: 'ground', aim: null, targetId: mate.id, andRun: false }) as ActionIntent;
  for (const p of w.players) {
    const cmd = new PlayerCommand();
    (p as unknown as { decide: () => PlayerCommand }).decide = () => {
      cmd.reset();
      if (p !== me) return cmd;
      if (runs) cmd.move.set(Math.cos(f), Math.sin(f));
      if (wants) cmd.action = intent;
      return cmd;
    };
    p.cancelAction();
    if (p !== me) p.placeAt((p.side === 'home' ? -18 : 18.5) * dir, -9 + p.id * 2, 0);
  }
  mate.placeAt(dir * 16, 0, 0);
  me.placeAt(dir * 9 - (runs ? Math.cos(f) * 3 : 0), runs ? -Math.sin(f) * 3 : 0, f);
  w.possession.loseControl();
  w.ball.placeAt(-dir * 15, 9);
  for (let i = 0; i < (runs ? 60 : 12); i++) c.step(DT);

  const T = 0.4;
  const a = f + rad(from);
  const x = me.position.x + me.velocity.x * T + Math.cos(f) * 0.35 - Math.sin(f) * near;
  const z = me.position.z + me.velocity.z * T + Math.sin(f) * 0.35 + Math.cos(f) * near;
  w.possession.release('loose', w.team('away').getPlayers()[1]!.id, 'away', c.simulationTime);
  w.ball.placeAt(x + Math.cos(a) * 7 * T, z + Math.sin(a) * 7 * T, height - 1.5 * T + 0.5 * 9.81 * T * T);
  w.ball.kick({ x: -Math.cos(a) * 7, y: 1.5, z: -Math.sin(a) * 7 } as never);
  return drawn(c, me, () => (wants = true));
};

const drawn = (c: ReturnType<typeof cpuMatch>['coordinator'], me: Player, go: () => void): Strike | null => {
  const view = new PlayerView(me.id, LOOK, new RigMaterialCache(), me.identity.preferredFoot === 'left' ? 0 : 1);
  const [toe, heel] = [new Vector3(), new Vector3()];
  const still = (): MatchSnapshotState => {
    const s = createMatchSnapshot(c.snapshot.players.length);
    copyMatchSnapshot(c.snapshot, s);
    return s;
  };
  let before = still();
  let gap = Infinity;
  let turn = 0;
  let was = Number.NaN;
  for (let i = 1; i < 110; i++) {
    if (i === 12) go();
    c.step(DT);
    const now = still();
    const p = now.players[me.id]!;
    if (p.action === 'kick' && p.actionPhase !== 'windup') return { kind: p.kickKind!, gap: Math.max(0, gap), turn };
    view.update(before, now, 1, DT, now.ball);
    view.rig.root.updateMatrixWorld(true);
    const shown = view.rig.root.rotation.y;
    if (i > 3) turn = Math.max(turn, Math.abs(wrapAngle(shown - was)) / DT);
    was = shown;
    const ball = new Vector3(now.ball.x, now.ball.y, now.ball.z);
    if (p.kickKind === 'header') gap = view.rig.head.getWorldPosition(toe).add(new Vector3(0, 0.1, 0)).distanceTo(ball) - 0.22;
    else {
      gap = Math.min(...([0, 1] as const).map((leg) => {
        view.rig.toes[leg].getWorldPosition(toe);
        view.rig.ankles[leg].getWorldPosition(heel);
        const sole = toe.clone().sub(heel);
        const u = Math.min(1, Math.max(0, ball.clone().sub(heel).dot(sole) / sole.lengthSq()));
        return heel.clone().add(sole.multiplyScalar(u)).distanceTo(ball) - 0.15;
      }));
    }
    before = now;
  }
  return null;
};

describe('A ball in the air, from any side and with the goal at any angle', () => {
  const all: Strike[] = [];
  for (const what of ['shoot', 'pass'] as const)
    for (const height of [0.7, 1, 1.35, 1.65, 1.95])
      for (const facing of [0, 50, 90, 140, -50, -90, -140])
        for (const [near, from, runs] of [[0, 20, false], [0.4, -70, false], [-0.4, 110, true]] as const) {
          const s = strike(what, height, facing, near, from, runs);
          if (s) all.push(s);
        }
  const of = (kind: RegExp): Strike[] => all.filter((s) => kind.test(s.kind));
  const at = (list: readonly Strike[], share: number): number => list.map((s) => s.gap).sort((a, b) => a - b)[Math.floor(share * (list.length - 1))]!;

  it('is struck in all those ways', () => {
    expect(of(/header/).length).toBeGreaterThan(60);
    expect(of(/shot|pass/).length).toBeGreaterThan(40);
    expect(of(/sideVolley/).length).toBeGreaterThan(10);
  });

  it('a header is met with the forehead, wherever the ball is', () => {
    expect(at(of(/header/), 0.5)).toBeLessThan(0.14); // it was 0.57 m: he nodded straight ahead
    expect(at(of(/header/), 1)).toBeLessThan(0.36);
  });

  it('a volley is met with the foot', () => {
    for (const kind of [/shot|pass/, /sideVolley/]) {
      expect(at(of(kind), 0.5)).toBeLessThan(0.06);
      expect(at(of(kind), 1)).toBeLessThan(0.22);
    }
  });

  it('and he turns to it like a man, not like a weathercock', () => {
    expect(Math.max(...all.map((s) => s.turn))).toBeLessThan(18); // headers: it was 31 rad/s
  });
});
