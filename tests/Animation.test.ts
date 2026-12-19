import { describe, expect, it } from 'vitest';
import { solveLeg } from '../src/rendering/views/PlayerAnimation';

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
