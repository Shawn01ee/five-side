import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import type { CelebrationStyle } from '../src/domain/models/Types';
import { solveLeg } from '../src/rendering/views/PlayerAnimation';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { PlayerView } from '../src/rendering/views/PlayerView';

/** Forward kinematics in the rig's convention: angles from straight down, knee bends back. */
const ankle = (thigh: number, knee: number, T: number, S: number): { forward: number; below: number } => ({
  forward: T * Math.sin(thigh) + S * Math.sin(thigh + knee),
  below: T * Math.cos(thigh) + S * Math.cos(thigh + knee),
});

describe('Leg IK (foot to ball)', () => {
  const T = 0.45;
  const S = 0.44;
  const out: [number, number] = [0, 0];

  it('a target straight below at full length is a straight leg', () => {
    solveLeg(0, T + S, T, S, out);
    expect(out[0]).toBeCloseTo(0, 2);
    expect(out[1]).toBeCloseTo(0, 2);
  });

  it('puts the ankle exactly on reachable targets, with the knee bending backwards', () => {
    for (const [forward, below] of [
      [0.3, 0.7],
      [0.45, 0.55],
      [0.2, 0.5],
      [-0.15, 0.75],
    ] as const) {
      solveLeg(forward, below, T, S, out);
      const a = ankle(out[0], out[1], T, S);
      expect(a.forward).toBeCloseTo(forward, 4);
      expect(a.below).toBeCloseTo(below, 4);
      expect(out[1]).toBeLessThanOrEqual(0);
    }
  });

  it('reaches straight toward targets that are too far', () => {
    solveLeg(2, 2, T, S, out);
    const a = ankle(out[0], out[1], T, S);
    expect(Math.atan2(a.forward, a.below)).toBeCloseTo(Math.PI / 4, 2);
    expect(Math.hypot(a.forward, a.below)).toBeCloseTo(T + S, 2);
  });
});

const makeView = (): PlayerView => new PlayerView(0, {
  height: 1.8,
  skin: 0xb38a6a,
  hair: 0x322525,
  hairStyle: 0,
  jersey: 0x329565,
  sleeve: 0x329565,
  shorts: 0xffffff,
  socks: 0xffffff,
  boots: 0x101010,
  longSleeves: false,
  number: null,
}, new RigMaterialCache(), 1);

describe('Aerial kick poses', () => {

  it('leans the whole body back, boots above the hips, then lands and recovers', () => {
    const v = makeView();
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    p.action = 'kick';
    p.kickKind = 'overhead';
    const ball = { x: -0.22, y: 1.7, z: 0 };
    for (let i = 0; i <= 8; i++) {
      p.actionProgress = i / 8;
      v.update(s, s, 1, 0.015, ball);
    }
    expect(v.rig.hips.rotation.z).toBeGreaterThan(1.1);
    const foot = v.rig.ankles[1].getWorldPosition(new Vector3());
    expect(foot.y).toBeGreaterThan(v.rig.hips.position.y + 0.5);
    expect(Math.abs(foot.x - ball.x)).toBeLessThan(0.2);

    p.actionPhase = 'recover';
    for (let i = 0; i <= 16; i++) {
      p.actionProgress = i / 40;
      v.update(s, s, 1, 0.018, ball);
    }
    expect(v.rig.hips.position.y).toBeLessThan(0.5);
    for (let i = 17; i <= 40; i++) {
      p.actionProgress = i / 40;
      v.update(s, s, 1, 0.018, ball);
    }
    expect(v.rig.hips.rotation.z).toBeCloseTo(0, 1);
    expect(v.rig.hips.position.y).toBeGreaterThan(0.85);
  });

  it('meets a header with the head: crouching to a low ball, springing up to a high one', () => {
    const headY = (ballY: number): { head: number; hips: number } => {
      const v = makeView();
      const s = createMatchSnapshot(1);
      const p = s.players[0]!;
      p.action = 'kick';
      p.kickKind = 'header';
      const ball = { x: 0.35, y: ballY, z: 0 };
      // The strike is released at the end of the 0.05 s windup: that is the moment of contact.
      for (let i = 0; i <= 12; i++) {
        p.actionProgress = i / 12;
        v.update(s, s, 1, 0.02, ball);
      }
      v.rig.root.updateMatrixWorld(true);
      return { head: v.rig.head.getWorldPosition(new Vector3()).y, hips: v.rig.hips.position.y };
    };
    const chest = headY(1.3);
    const level = headY(1.65);
    const high = headY(2.05);
    // The head is brought to the ball at each height (it used to stay at about 1.7 m, so a chest-high ball was "headed" with the chest).
    expect(Math.abs(chest.head - 1.3)).toBeLessThan(0.3);
    expect(Math.abs(level.head - 1.65)).toBeLessThan(0.3);
    expect(Math.abs(high.head - 2.05)).toBeLessThan(0.3);
    expect(chest.head).toBeLessThan(level.head - 0.15);
    expect(high.head).toBeGreaterThan(level.head + 0.1);
    expect(high.hips).toBeGreaterThan(chest.hips);
  });

  it('a keeper meets a ball with his hands: arms up for a high one, a crouch for a low one, the arms closing round it at the chest', () => {
    const pose = (ballForward: number, ballHeight: number): { apart: number; knee: number; hips: number } => {
      const v = makeView();
      const s = createMatchSnapshot(1);
      const p = s.players[0]!;
      p.isGoalkeeper = true;
      p.hasBall = true;
      s.possession.state = 'gkHeld';
      // The ball is at (ballForward, ballHeight) in front of him: it is rendered where the simulation put it.
      for (let i = 0; i < 40; i++) v.update(s, s, 1, 0.02, { x: ballForward, y: ballHeight, z: 0 });
      v.rig.root.updateMatrixWorld(true);
      // How far the further hand is from the middle of the ball.
      const ball = new Vector3(ballForward, ballHeight, 0);
      const apart = Math.max(...v.rig.wrists.map((w) => w.localToWorld(new Vector3(0, -0.045, 0)).distanceTo(ball)));
      return { apart, knee: v.rig.knees[0].rotation.z, hips: v.rig.hips.position.y };
    };
    const chest = pose(0.3, 1.0);
    const high = pose(0.5, 2.0);
    const low = pose(0.5, 0.2);
    // Both hands are on the ball at every height, not at a fixed angle in front of him.
    for (const [name, held] of Object.entries({ chest, high, low })) expect(held.apart, name).toBeLessThan(0.2);
    expect(low.knee).toBeLessThan(chest.knee - 0.4);
    expect(low.hips).toBeLessThan(chest.hips - 0.1);
  });

  it('a tackler puts his foot to the ball and goes down on the other leg', () => {
    const v = makeView();
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    v.update(s, s, 1, 0.02);
    const standing = v.rig.hips.position.y;
    p.action = 'tackle';
    p.actionPhase = 'active';
    p.actionProgress = 0.6;
    for (let i = 0; i < 30; i++) v.update(s, s, 1, 0.02, { x: 0.8, y: 0.11, z: 0 });
    v.rig.root.updateMatrixWorld(true);
    const foot = v.rig.ankles[1].getWorldPosition(new Vector3());
    expect(Math.hypot(foot.x - 0.8, foot.z)).toBeLessThan(0.35);
    expect(foot.y).toBeLessThan(0.3);
    expect(v.rig.hips.position.y).toBeLessThan(standing - 0.05);
  });

  it('a slide is made on the ground, hips on the turf and the leading leg along it', () => {
    const v = makeView();
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    p.action = 'slide';
    p.actionPhase = 'active';
    p.actionProgress = 0.6;
    for (let i = 0; i < 40; i++) v.update(s, s, 1, 0.02);
    v.rig.root.updateMatrixWorld(true);
    const foot = v.rig.ankles[1].getWorldPosition(new Vector3());
    expect(v.rig.hips.position.y).toBeLessThan(0.25);
    expect(foot.x).toBeGreaterThan(0.6);
    expect(foot.y).toBeLessThan(0.3);
    expect(foot.y).toBeGreaterThan(-0.05);
  });

  it('a side volley: the far leg comes round on to the ball, the trunk falls away from it', () => {
    for (const goal of [1, -1] as const) {
      const v = makeView();
      const s = createMatchSnapshot(1);
      const p = s.players[0]!;
      const far = goal > 0 ? 0 : 1;
      const ball = { x: 0.55, y: 1, z: -0.1 * goal };
      for (let i = 0; i <= 18; i++) {
        if (i === 1) Object.assign(p, { action: 'kick', kickKind: 'sideVolley', actionDirX: 0, actionDirZ: goal });
        p.actionProgress = i / 18;
        v.update(s, s, 1, 0.009, ball);
      }
      v.rig.root.updateMatrixWorld(true);
      const foot = v.rig.ankles[far].getWorldPosition(new Vector3());
      expect(v.kickLeg).toBe(far);
      expect(Math.hypot(foot.x - ball.x, foot.y - ball.y, foot.z - ball.z)).toBeLessThan(0.24);
      expect(v.rig.hips.rotation.x * goal).toBeGreaterThan(0.1); // over the standing leg
      expect(v.rig.ankles[1 - far]!.getWorldPosition(new Vector3()).y).toBeLessThan(0.2);
    }
  });

});

describe('Running celebrations', () => {
  const styles: readonly CelebrationStyle[] = ['fistPump', 'armsSpread', 'armsUp'];

  it.each(styles)('keeps both legs running through %s', (style) => {
    const v = makeView();
    const s = createMatchSnapshot(1);
    const p = s.players[0]!;
    p.action = 'celebrate';
    p.actionPhase = 'active';
    p.celebrationStyle = style;
    p.speed = 3.5;
    let leftForward = false;
    let rightForward = false;
    for (let i = 0; i <= 56; i++) {
      p.x = i * 3.5 / 60;
      p.actionProgress = i / 112;
      v.update(s, s, 1, 1 / 60);
      const left = v.rig.thighs[0].rotation.z;
      const right = v.rig.thighs[1].rotation.z;
      leftForward ||= left > 0.3 && right < -0.3;
      rightForward ||= right > 0.3 && left < -0.3;
    }
    expect(leftForward).toBe(true);
    expect(rightForward).toBe(true);

    const [left, right] = v.rig.shoulders.map((arm) => Math.abs(arm.rotation.x));
    if (style === 'fistPump') {
      expect(left).toBeLessThan(0.25);
      expect(right).toBeGreaterThan(1.6);
    } else if (style === 'armsSpread') {
      expect(left).toBeCloseTo(1.46, 1);
      expect(right).toBeCloseTo(1.46, 1);
    } else {
      expect(left).toBeGreaterThan(2.4);
      expect(right).toBeGreaterThan(2.4);
    }

    p.speed = 0;
    p.actionPhase = 'recover';
    for (let i = 0; i <= 24; i++) v.update(s, s, 1, 1 / 60);
    expect(v.rig.shoulders.every((arm) => Math.abs(arm.rotation.x) < 0.2)).toBe(true);
  });
});
