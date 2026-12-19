import { describe, expect, it } from 'vitest';
import { PhysicsConfig } from '../src/config/PhysicsConfig';
import { Ball } from '../src/domain/entities/Ball';
import { Vec3 } from '../src/domain/math/Vec';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import { BallPhysics, type BallContact } from '../src/simulation/physics/BallPhysics';
import { rollingMaxDistance } from '../src/simulation/physics/TrajectorySolver';

const DT = PhysicsConfig.fixedTimeStep;
const R = PhysicsConfig.ball.radius;
const pitch = new PitchGeometry();

const simulate = (ball: Ball, seconds: number, contacts: BallContact[] = []): BallContact[] => {
  const physics = new BallPhysics(pitch);
  for (let t = 0; t < seconds; t += DT) physics.step(ball, DT, contacts);
  return contacts;
};

describe('BallPhysics', () => {
  it('bounces on the ground, never sinks below its radius, then settles into rolling', () => {
    const ball = new Ball(R);
    ball.placeAt(0, 0, 3);
    const physics = new BallPhysics(pitch);
    const contacts: BallContact[] = [];
    let minY = Infinity;
    for (let t = 0; t < 4; t += DT) {
      physics.step(ball, DT, contacts);
      minY = Math.min(minY, ball.position.y);
    }
    expect(minY).toBeGreaterThanOrEqual(R - 1e-9);
    expect(contacts.filter((c) => c.type === 'bounce').length).toBeGreaterThan(1);
    expect(ball.grounded).toBe(true);
    expect(Math.abs(ball.velocity.y)).toBeLessThan(1e-6);
  });

  it('rolls to a stop at the distance predicted by the trajectory solver', () => {
    const ball = new Ball(R);
    ball.placeAt(-15, 0);
    ball.kick(new Vec3(8, 0, 0));
    simulate(ball, 12);
    expect(ball.speed).toBe(0);
    expect(ball.position.x + 15).toBeCloseTo(rollingMaxDistance(8), 1);
  });

  it('rebounds off a goalpost', () => {
    const ball = new Ball(R);
    const postZ = pitch.goalHalfWidth + PhysicsConfig.goal.postRadius;
    ball.placeAt(pitch.halfLength - 3, postZ, 0.5);
    ball.kick(new Vec3(15, 0, 0));
    const contacts = simulate(ball, 1);
    expect(contacts.some((c) => c.type === 'post')).toBe(true);
    // Head-on hit: the ball comes back toward the pitch.
    expect(ball.position.x).toBeLessThan(pitch.halfLength);
  });

  it('does not tunnel through a post at very high speed', () => {
    for (const speed of [25, 35, 45]) {
      const ball = new Ball(R);
      const postZ = pitch.goalHalfWidth + PhysicsConfig.goal.postRadius;
      ball.placeAt(pitch.halfLength - 4, postZ, 0.6);
      ball.kick(new Vec3(speed, 0, 0));
      const contacts = simulate(ball, 0.5);
      expect(contacts.some((c) => c.type === 'post'), `speed ${speed}`).toBe(true);
      expect(ball.position.x, `speed ${speed}`).toBeLessThan(pitch.halfLength);
    }
  });

  it('hits the crossbar instead of passing through it', () => {
    const ball = new Ball(R);
    ball.placeAt(pitch.halfLength - 5, 0, pitch.goalHeight + PhysicsConfig.goal.postRadius);
    ball.kick(new Vec3(30, 0, 0));
    const contacts: BallContact[] = [];
    const physics = new BallPhysics(pitch);
    // One step only: gravity has not yet dropped the ball below the bar.
    for (let i = 0; i < 30; i++) physics.step(ball, DT, contacts);
    expect(contacts.some((c) => c.type === 'crossbar')).toBe(true);
  });

  it('stops inside the net rather than flying through it', () => {
    const ball = new Ball(R);
    ball.placeAt(pitch.halfLength - 6, 0, 0.8);
    ball.kick(new Vec3(28, 1.5, 0));
    const contacts = simulate(ball, 2);
    expect(contacts.some((c) => c.type === 'net')).toBe(true);
    expect(ball.position.x).toBeLessThanOrEqual(pitch.halfLength + pitch.goalDepth);
    expect(ball.position.x).toBeGreaterThan(pitch.halfLength);
  });

  it('rejects non-finite physics results', () => {
    const ball = new Ball(R);
    ball.placeAt(1, 2);
    ball.commitPhysicsStep(new Vec3(Number.NaN, 0, 0), new Vec3(1, 0, 0), new Vec3(), true);
    expect(ball.position.x).toBe(1);
    expect(ball.speed).toBe(0);
  });
});
