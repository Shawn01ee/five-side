import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { runStride, strideLength } from '../src/domain/models/Gait';
import { createMatchSnapshot, type MatchSnapshotState } from '../src/domain/models/MatchSnapshot';
import { Curve } from '../src/rendering/motion/Curve';
import { footOf, placeFoot, type FootPlace } from '../src/rendering/motion/LegIK';
import { BUILD, Clip, STANDING_HIP, zeroPose } from '../src/rendering/motion/Pose';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { SCENARIOS } from '../src/tools/motion-lab/Scenarios';

const DIMS = { thigh: BUILD.thigh, shin: BUILD.shin, foot: BUILD.foot, hipHeight: STANDING_HIP };
const LOOK = { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, number: null };
const FRAME = 1 / 60;

describe('Key-frame curves', () => {
  const c = new Curve([[0, 0], [0.4, 1], [0.6, 1], [1, -0.5]]);

  it('pass through every key and never beyond their neighbours', () => {
    expect([0, 0.4, 0.6, 1].map((t) => c.at(t))).toEqual([0, 1, 1, -0.5]);
    for (let t = 0; t <= 1; t += 0.01) {
      expect(c.at(t)).toBeLessThanOrEqual(1 + 1e-9);
      expect(c.at(t)).toBeGreaterThanOrEqual(-0.5 - 1e-9);
    }
    expect(c.at(-3)).toBe(0);
    expect(c.at(9)).toBe(-0.5);
  });

  it('a loop joins its end to its beginning without a jump or a corner', () => {
    const loop = new Curve([[0, 0.2], [0.3, 1], [0.7, -1]], true);
    expect(loop.at(1.3)).toBeCloseTo(loop.at(0.3), 9);
    const slope = (t: number): number => (loop.at(t + 1e-4) - loop.at(t - 1e-4)) / 2e-4;
    expect(loop.at(0.9999)).toBeCloseTo(loop.at(0.0001), 2);
    expect(slope(0.999)).toBeCloseTo(slope(0.001), 0);
  });
});

describe('Clips', () => {
  it('are drawn for the right foot and mirrored for the left', () => {
    const clip = new Clip({ thighK: [[0, 0.5]], thighS: [[0, -0.2]], yaw: [[0, 0.3]], chest: [[0, 0.1]], raiseS: [[0, 1]] });
    const right = zeroPose();
    const left = zeroPose();
    clip.over(right, 0, 1, 1);
    clip.over(left, 0, 0, 1);
    expect(right.thigh).toEqual([-0.2, 0.5]);
    expect(left.thigh).toEqual([0.5, -0.2]);
    expect(right.yaw).toBeCloseTo(0.3);
    expect(left.yaw).toBeCloseTo(-0.3);
    // The chest is drawn as it faces, whatever the hips do under it.
    expect(right.yaw + right.twist).toBeCloseTo(0.1);
    expect(left.raise).toEqual([0, 1]);
  });
});

describe('Leg IK in three dimensions', () => {
  it('puts the foot exactly where it should be, whichever way the hips lean and turn', () => {
    const out: FootPlace = { f: 0, s: 0, h: 0, heel: 0 };
    for (const [roll, yaw, pitch] of [[0, 0, 0], [0.2, 0.5, 0], [-0.15, -0.8, 0.1]] as const) {
      for (const place of [
        { f: 0.2, s: 0.1, h: 0, heel: 0 },
        { f: -0.3, s: 0.02, h: 0.02, heel: 0.7 },
        { f: 0.25, s: 0.35, h: 0.1, heel: 0.2 },
        { f: 0.3, s: 0.05, h: 0, heel: -0.2 },
      ]) {
        for (const i of [0, 1] as const) {
          const p = Object.assign(zeroPose(), { roll, yaw, hipPitch: pitch });
          const foot = { ...place, s: i === 0 ? -place.s : place.s };
          placeFoot(p, i, foot, 0.82, DIMS);
          footOf(p, i, 0.82, DIMS, out);
          expect(Math.hypot(out.f - foot.f, out.s - foot.s, out.h - foot.h), `${yaw} ${JSON.stringify(foot)}`).toBeLessThan(0.012);
          expect(p.knee[i]).toBeLessThanOrEqual(0);
        }
      }
    }
  });
});

/** Runs a figure along drawn velocities and records where the balls of its feet are, on the pitch. */
const run = (seconds: number, move: (t: number) => { vx: number; vz: number; facing: number }): { feet: Vector3[][]; view: PlayerView; hips: number[] } => {
  const view = new PlayerView(0, LOOK, new RigMaterialCache(), 1);
  const s = createMatchSnapshot(1);
  const p = s.players[0]!;
  const feet: Vector3[][] = [[], []];
  const hips: number[] = [];
  for (let n = 0; n < seconds / FRAME; n++) {
    const { vx, vz, facing } = move(n * FRAME);
    p.x += vx * FRAME;
    p.z += vz * FRAME;
    Object.assign(p, { vx, vz, facing, speed: Math.hypot(vx, vz) });
    view.update(s, s, 1, FRAME, { x: p.x + 5, y: 0.11, z: p.z });
    view.rig.root.updateMatrixWorld(true);
    view.rig.toes.forEach((g, i) => feet[i]!.push(g.getWorldPosition(new Vector3())));
    hips.push(view.rig.hips.position.y);
  }
  return { feet, view, hips };
};

/** How fast a foot moves while it is on the turf (m/s), after the first second. */
const slip = (feet: Vector3[][]): number => {
  const v: number[] = [];
  for (const path of feet) {
    for (let n = 61; n < path.length; n++) {
      const [a, b] = [path[n - 1]!, path[n]!];
      if (a.y < 0.01 && b.y < 0.01) v.push(Math.hypot(b.x - a.x, b.z - a.z) / FRAME);
    }
  }
  expect(v.length).toBeGreaterThan(20);
  return v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
};

describe('Feet on the turf', () => {
  const ways = {
    walking: { vx: 1.4, vz: 0, facing: 0 },
    jogging: { vx: 4, vz: 0, facing: 0 },
    sprinting: { vx: 7, vz: 0, facing: 0 },
    'going sideways': { vx: 0, vz: 2.6, facing: 0 },
    'going backwards': { vx: -2.8, vz: 0, facing: 0 },
  };

  it.each(Object.entries(ways))('a foot on the ground stays where it is: %s', (_, v) => {
    // The figure used to skate at 0.5 to 2 m/s.
    expect(slip(run(3, () => v).feet)).toBeLessThan(0.25);
  });

  it('says when a foot comes down in a run: left and right in turn, as often as he steps, and never while he stands', () => {
    const landings = (speed: number): Array<0 | 1> => {
      const view = new PlayerView(0, LOOK, new RigMaterialCache(), 1);
      const s = createMatchSnapshot(1);
      const p = s.players[0]!;
      const out: Array<0 | 1> = [];
      for (let n = 0; n < 3 / FRAME; n++) {
        p.x += speed * FRAME;
        Object.assign(p, { vx: speed, vz: 0, facing: 0, speed });
        view.update(s, s, 1, FRAME, { x: p.x + 5, y: 0.11, z: 0 });
        if (view.landed === null) continue;
        out.push(view.landed);
        view.rig.root.updateMatrixWorld(true);
        expect(view.rig.toes[view.landed].getWorldPosition(new Vector3()).y).toBeLessThan(0.05);
      }
      return out;
    };
    for (const speed of [3.5, 7]) {
      const heard = landings(speed);
      expect(heard.length).toBeGreaterThan(8);
      expect(heard.length).toBeLessThan(18);
      for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1]);
    }
    expect(landings(0)).toEqual([]);
  });

  it('also in a curve', () => {
    const { feet } = run(4, (t) => ({ vx: 5 * Math.cos(t), vz: 5 * Math.sin(t), facing: t }));
    expect(slip(feet)).toBeLessThan(0.4);
  });

  it('never goes through the turf, and both leave it at a sprint but not at a walk', () => {
    const lowest = (speed: number): number[] => {
      const { feet } = run(3, () => ({ vx: speed, vz: 0, facing: 0 }));
      return feet[0]!.slice(90).map((a, n) => Math.min(a.y, feet[1]![n + 90]!.y));
    };
    const walk = lowest(1.4);
    const sprint = lowest(7);
    expect(Math.min(...walk, ...sprint)).toBeGreaterThan(-0.015);
    expect(Math.max(...walk)).toBeLessThan(0.03);
    expect(sprint.filter((h) => h > 0.03).length / sprint.length).toBeGreaterThan(0.1);
  });

  it('runs tall with the legs wide open, not sitting down with the knees up', () => {
    // What people saw in the first version of these feet: hips low, knees lifted, feet under the body.
    const { feet, view, hips } = run(3, () => ({ vx: 7, vz: 0, facing: 0 }));
    const apart = feet[0]!.slice(60).map((q, n) => Math.abs(q.x - feet[1]![n + 60]!.x));
    expect(Math.max(...apart)).toBeGreaterThan(1.05);
    const jog = run(3, () => ({ vx: 3.8, vz: 0, facing: 0 }));
    expect(Math.max(...jog.feet[0]!.slice(60).map((q, n) => Math.abs(q.x - jog.feet[1]![n + 60]!.x)))).toBeGreaterThan(0.75);
    const tall = view.rig.dims.hipHeight;
    expect(Math.min(...hips.slice(60)) / tall).toBeGreaterThan(0.88);
    expect(Math.max(...hips.slice(60)) / tall).toBeGreaterThan(0.96);
  });

  it('dribbling, a foot that has touched the ball comes down again: he never hangs in the air', () => {
    // It used to go on swinging after the touch, and both feet were up for a whole step.
    for (const id of ['dribble', 'sprint', 'jog']) {
      const rec = SCENARIOS.find((s) => s.id === id)!.record();
      const view = new PlayerView(rec.subjectId, LOOK, new RigMaterialCache(), 1);
      let up = 0;
      let longest = 0;
      for (let n = 0; n + 1 < rec.frames.length; n++) {
        const to = rec.frames[n + 1]!;
        view.update(rec.frames[n]!, to, 1, 1 / 120, to.ball);
        view.rig.root.updateMatrixWorld(true);
        const low = Math.min(...view.rig.toes.map((g) => g.getWorldPosition(new Vector3()).y));
        up = low > 0.03 && to.players[rec.subjectId]!.speed > 2 ? up + 1 : 0;
        longest = Math.max(longest, up / 120);
      }
      expect(longest, id).toBeLessThan(0.13);
    }
  });

  it('runs backwards on its toes without turning round, and shuffles without the legs running ahead', () => {
    const back = run(2, () => ways['going backwards']).feet;
    const across = run(2, () => ways['going sideways']).feet;
    // Sideways the feet travel across the body, not fore and aft as they used to.
    const spread = (f: Vector3[], axis: 'x' | 'z', body: number): number => {
      const rel = f.slice(60).map((q, n) => q[axis] - body * (n + 61) * FRAME);
      return Math.max(...rel) - Math.min(...rel);
    };
    expect(spread(across[0]!, 'z', 2.6)).toBeGreaterThan(spread(across[0]!, 'x', 0));
    expect(spread(back[0]!, 'x', -2.8)).toBeGreaterThan(0.3);
  });

  it('turning on the spot, he picks his feet up instead of spinning on them', () => {
    const { feet, view } = run(3, (t) => ({ vx: 0, vz: 0, facing: Math.min(1.6, Math.max(0, t - 1)) }));
    const lifted = feet.map((path) => Math.max(...path.slice(60).map((q) => q.y)));
    expect(Math.max(...lifted)).toBeGreaterThan(0.03);
    // In the end he stands square again, a foot on each side.
    const [l, r] = feet.map((path) => path.at(-1)!);
    const across = (q: Vector3): number => q.z * Math.cos(1.6) - q.x * Math.sin(1.6);
    expect(across(l!)).toBeLessThan(-0.05);
    expect(across(r!)).toBeGreaterThan(0.05);
    expect(view.animationState).toBe('idle');
  });

  it('put somewhere else (a replay), he stands there at once: no leg is left behind', () => {
    const view = new PlayerView(0, LOOK, new RigMaterialCache(), 1);
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    for (let n = 0; n < 30; n++) view.update(s, s, 1, FRAME);
    p.x = 9;
    for (let n = 0; n < 3; n++) view.update(s, s, 1, FRAME);
    view.rig.root.updateMatrixWorld(true);
    for (const g of view.rig.toes) expect(Math.abs(g.getWorldPosition(new Vector3()).x - 9)).toBeLessThan(0.35);
  });
});

describe('Strikes', () => {
  /** Runs up at `speed` and strikes; reports the moment the simulation lets the ball go. */
  const strike = (speed: number, leg: 0 | 1, kind: MatchSnapshotState['players'][0]['kickKind'], side: number): { gap: number; plant: number; backswing: number } => {
    const view = new PlayerView(0, LOOK, new RigMaterialCache(), leg);
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    const go = (progress: number, ball: { x: number; y: number; z: number }): void => {
      p.x += speed * FRAME;
      p.vx = p.speed = speed;
      p.actionProgress = progress;
      view.update(s, s, 1, FRAME, ball);
    };
    const total = 40 * FRAME * speed;
    const ball = { x: total + 0.36, y: 0.11, z: side };
    for (let n = 0; n < 32; n++) go(0, ball);
    p.action = 'kick';
    p.kickKind = kind;
    p.actionDirX = 1;
    p.actionPhase = 'windup';
    let backswing = 0;
    const support: Vector3[] = [];
    for (let n = 1; n <= 8; n++) {
      go(n / 8, ball);
      view.rig.root.updateMatrixWorld(true);
      backswing = Math.min(backswing, view.rig.thighs[leg].rotation.z);
      support.push(view.rig.toes[1 - leg]!.getWorldPosition(new Vector3()));
    }
    const boot = view.rig.toes[leg].getWorldPosition(new Vector3());
    return { gap: Math.hypot(boot.x - ball.x, boot.z - ball.z), plant: support.at(-1)!.distanceTo(support.at(-3)!) / (2 * FRAME), backswing };
  };

  it.each([0, 1.5, 3, 5])('the boot is at the ball when it leaves, running up at %d m/s', (speed) => {
    for (const leg of [0, 1] as const) {
      const right = leg === 1 ? 1 : -1;
      expect(strike(speed, leg, 'shot', 0.06 * right).gap, `leg ${leg}`).toBeLessThan(0.24);
      expect(strike(speed, leg, 'pass', 0.06 * right).gap, `leg ${leg}`).toBeLessThan(0.24);
    }
  });

  it('the other foot is planted for it, and a shot is swung further than a pass', () => {
    expect(strike(3, 1, 'shot', 0.06).plant).toBeLessThan(0.9);
    expect(strike(3, 1, 'shot', 0.06).backswing).toBeLessThan(strike(3, 1, 'pass', 0.06).backswing - 0.15);
  });
});

describe('Stride', () => {
  it('lengthens with speed; with the ball it keeps the rhythm of the touches', () => {
    expect(runStride(7, false)).toBeGreaterThan(runStride(3, false) + 0.8);
    expect(runStride(0.7, false)).toBeLessThan(strideLength(0.7) * 0.9);
    expect(runStride(4, true)).toBe(strideLength(4));
  });
});
