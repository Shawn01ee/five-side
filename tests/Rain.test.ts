import { describe, expect, it } from 'vitest';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { createMatch } from '../src/application/MatchFactory';
import type { Weather } from '../src/config/WeatherConfig';
import { Ball } from '../src/domain/entities/Ball';
import { Vec2, Vec3 } from '../src/domain/math/Vec';
import { PitchGeometry } from '../src/domain/models/PitchGeometry';
import { predictPlaneCrossing } from '../src/simulation/ai/GoalkeeperPrediction';
import { BallPhysics, type BallContact } from '../src/simulation/physics/BallPhysics';
import { predictBallPosition } from '../src/simulation/physics/SpatialQueries';
import { DT } from './support/TestHarness';

const snap = (b: Ball) => ({ x: b.position.x, y: b.position.y, z: b.position.z, vx: b.velocity.x, vy: b.velocity.y, vz: b.velocity.z, grounded: b.grounded, wet: b.wet });

/** Rolls a ball along +x from x = -15 and returns it after `seconds`. */
const roll = (wet: boolean, speed: number, seconds: number): Ball => {
  const ball = new Ball(0.11, wet);
  const physics = new BallPhysics(new PitchGeometry());
  ball.placeAt(-15, 0);
  ball.kick(new Vec3(speed, 0, 0));
  const contacts: BallContact[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) physics.step(ball, DT, contacts);
  return ball;
};

describe('Rain: the ball', () => {
  it('skids on further and keeps its pace on a wet court', () => {
    const dry = roll(false, 10, 1.5);
    const wet = roll(true, 10, 1.5);
    expect(wet.position.x - dry.position.x).toBeGreaterThan(0.8);
    expect(wet.speed).toBeGreaterThan(dry.speed + 0.8);
  });

  it('comes up lower off the bounce', () => {
    const peak = (wet: boolean): number => {
      const ball = new Ball(0.11, wet);
      const physics = new BallPhysics(new PitchGeometry());
      ball.placeAt(0, 0, 2);
      const contacts: BallContact[] = [];
      let best = 0;
      for (let i = 0; i < 2 / DT; i++) {
        physics.step(ball, DT, contacts);
        if (contacts.length === 1) best = Math.max(best, ball.position.y);
      }
      return best;
    };
    expect(peak(true)).toBeLessThan(peak(false) * 0.75);
  });

  it('is read correctly by the players and the keepers, wet or dry', () => {
    for (const wet of [false, true]) {
      const start = new Ball(0.11, wet);
      start.placeAt(-15, 0);
      start.kick(new Vec3(12, 0, 0));
      // Settle one step so the ball counts as rolling, then predict 1.2 s ahead.
      new BallPhysics(new PitchGeometry()).step(start, DT, []);
      const guess = predictBallPosition(snap(start), 1.2, new Vec2());
      const real = roll(wet, 12, 1.2 + DT);
      expect(Math.abs(guess.x - real.position.x)).toBeLessThan(0.15);
      const crossing = predictPlaneCrossing(snap(start), real.position.x, 3)!;
      expect(Math.abs(crossing.time - 1.2)).toBeLessThan(0.05);
    }
  });
});

describe('Rain: the players', () => {
  const match = (weather?: Weather) => createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed: 4, ...(weather ? { weather } : {}) });

  it('take longer to stop, and a sliding tackle carries further', async () => {
    const { MovementSystem } = await import('../src/simulation/movement/MovementSystem');
    const { movementFor } = await import('../src/config/WeatherConfig');
    const { PlayerCommand } = await import('../src/domain/models/PlayerCommand');
    const run = (weather: Weather): { stop: number; slide: number } => {
      const rt = match(weather);
      const movement = new MovementSystem(rt.pitch, movementFor(weather));
      const p = rt.world.player(2);
      const go = (cmd: InstanceType<typeof PlayerCommand>, seconds: number): void => {
        for (let i = 0; i < seconds / DT; i++) {
          p.updateAction(DT);
          movement.update([p], [undefined, undefined, cmd] as never, null, DT);
        }
      };
      const sprint = new PlayerCommand();
      sprint.move.set(1, 0);
      sprint.speedTier = 'sprint';
      p.placeAt(-15, 0, 0);
      go(sprint, 1.2);
      const from = p.position.x;
      go(new PlayerCommand(), 1);
      const stop = p.position.x - from;
      p.placeAt(-10, 0, 0);
      p.startTackle(true, 1, 0, 7.6, { windup: 0.08, active: 0.38, recover: 0.7 });
      go(new PlayerCommand(), 1);
      return { stop, slide: p.position.x + 10 };
    };
    const dry = run('clear');
    const wet = run('rain');
    expect(wet.stop).toBeGreaterThan(dry.stop * 1.2);
    expect(wet.slide).toBeGreaterThan(dry.slide * 1.1);
  });

  it('a clear match is the default and is exactly the match it was; rain plays a different one, the same every time', () => {
    const play = (weather?: Weather): string => {
      const rt = match(weather);
      for (let i = 0; i < 40 / DT; i++) rt.coordinator.step(DT);
      return JSON.stringify([rt.world.ball.position, rt.world.players.map((p) => p.position)]);
    };
    expect(play()).toBe(play('clear'));
    expect(play('rain')).toBe(play('rain'));
    expect(play('rain')).not.toBe(play('clear'));
    expect(match('rain').coordinator.snapshot.ball.wet).toBe(true);
    expect(match().coordinator.snapshot.ball.wet).toBe(false);
  });
});
