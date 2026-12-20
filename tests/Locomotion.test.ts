import { describe, expect, it } from 'vitest';
import { createMatch } from '../src/application/MatchFactory';
import { DefaultAwayTeam, DefaultHomeTeam } from '../src/application/DefaultRosters';
import { GameplayConfig } from '../src/config/GameplayConfig';
import { wrapAngle } from '../src/domain/math/Vec';
import { bodyHeading, bodyTurnRate, directionalSpeedFactor } from '../src/domain/rules/Locomotion';

const body = GameplayConfig.movement;

describe('Body-relative running rules', () => {
  it('forward is full speed, sideways and backward are slower, and it never speeds up with the angle', () => {
    expect(directionalSpeedFactor(0, body)).toBe(1);
    expect(directionalSpeedFactor(0.3, body)).toBe(1);
    expect(directionalSpeedFactor(Math.PI / 2, body)).toBeCloseTo(body.lateralSpeedFactor, 6);
    expect(directionalSpeedFactor(Math.PI, body)).toBeCloseTo(body.backwardSpeedFactor, 6);
    expect(directionalSpeedFactor(-Math.PI, body)).toBeCloseTo(body.backwardSpeedFactor, 6);
    let last = 1;
    for (let a = 0; a <= Math.PI; a += 0.05) {
      const f = directionalSpeedFactor(a, body);
      expect(f).toBeLessThanOrEqual(last + 1e-9);
      last = f;
    }
    // Symmetric left and right.
    expect(directionalSpeedFactor(1.2, body)).toBeCloseTo(directionalSpeedFactor(-1.2, body), 9);
  });

  it('turning is quick standing and slower the faster he runs', () => {
    const standing = bodyTurnRate(12, 0, 7.5, body);
    const jog = bodyTurnRate(12, 3.7, 7.5, body);
    const sprint = bodyTurnRate(12, 7.5, 7.5, body);
    expect(standing).toBe(12);
    expect(jog).toBeLessThan(standing);
    expect(sprint).toBeLessThan(jog);
    expect(sprint).toBeCloseTo(12 * (1 - body.turnSpeedLoss), 6);
    // At top sprint the body turns well under 360°/s (a sprinter cannot pivot).
    expect((sprint * 180) / Math.PI).toBeLessThan(360);
  });

  it('he looks where he wants when slow and faces where he runs when fast', () => {
    const look = 0;
    const travel = Math.PI; // running the other way
    expect(bodyHeading(look, travel, 0.5, body)).toBeCloseTo(look, 6);
    expect(bodyHeading(look, travel, body.travelFacingFull + 0.1, body)).toBeCloseTo(travel, 6);
    const between = bodyHeading(0, Math.PI / 2, (body.travelFacingFrom + body.travelFacingFull) / 2, body);
    expect(between).toBeGreaterThan(0.2);
    expect(between).toBeLessThan(Math.PI / 2 - 0.2);
  });
});

describe('Facing in a CPU match', () => {
  it('players run where they face, in open play and after a goal', () => {
    const rt = createMatch({ home: DefaultHomeTeam, away: DefaultAwayTeam, seed: 2, halfDurationSeconds: 80 });
    const c = rt.coordinator;
    let running = 0;
    let sideways = 0;
    let afterGoal = 0;
    let afterGoalBackward = 0;
    let steps = 0;
    while (c.match.phase !== 'fullTime' && steps < 120 * 220) {
      c.step(1 / 120);
      steps++;
      const s = c.snapshot;
      for (const p of s.players) {
        if (p.isGoalkeeper || p.hasBall || (p.action !== 'none' && p.action !== 'skill')) continue;
        const speed = Math.hypot(p.vx, p.vz);
        if (speed < 3) continue;
        const off = Math.abs(wrapAngle(p.facing - Math.atan2(p.vz, p.vx)));
        if (s.phase === 'inPlay') {
          running++;
          if (off > Math.PI / 2) sideways++;
        } else if (s.phase === 'goal') {
          afterGoal++;
          if (off > Math.PI / 2) afterGoalBackward++;
        }
      }
    }
    expect(running).toBeGreaterThan(5000);
    expect(sideways / running).toBeLessThan(0.02); // essentially nobody runs backward or sideways at pace
    if (afterGoal > 200) expect(afterGoalBackward / afterGoal).toBeLessThan(0.05);
  });
});
