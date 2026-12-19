import { DefaultAwayTeam, DefaultHomeTeam } from '../../src/application/DefaultRosters';
import { createMatch, type MatchRuntime } from '../../src/application/MatchFactory';
import { PhysicsConfig } from '../../src/config/PhysicsConfig';
import type { ControlAction, IHumanInput, IScreenDirectionMapper } from '../../src/domain/interfaces/IHumanInput';
import type { Vec2 } from '../../src/domain/math/Vec';

export const DT = PhysicsConfig.fixedTimeStep;

/** Deterministic keyboard stand-in: hold/release actions, edges last exactly one step. */
export class ScriptedInput implements IHumanInput {
  private readonly held = new Set<ControlAction>();
  private readonly pressed = new Set<ControlAction>();
  private readonly released = new Set<ControlAction>();

  hold(...actions: ControlAction[]): void {
    for (const a of actions) {
      if (this.held.has(a)) continue;
      this.held.add(a);
      this.pressed.add(a);
    }
  }

  release(...actions: ControlAction[]): void {
    for (const a of actions) if (this.held.delete(a)) this.released.add(a);
  }

  endStep(): void {
    this.pressed.clear();
    this.released.clear();
  }

  isHeld(action: ControlAction): boolean {
    return this.held.has(action);
  }

  wasPressed(action: ControlAction): boolean {
    return this.pressed.has(action);
  }

  wasReleased(action: ControlAction): boolean {
    return this.released.has(action);
  }
}

/** Classic broadcast mapping: screen right = +X, screen up = -Z (far touchline). */
export const classicMapper: IScreenDirectionMapper = {
  toPitch: (sx: number, sy: number, out: Vec2): Vec2 => out.set(sx, -sy),
};

export interface HumanMatch {
  readonly runtime: MatchRuntime;
  readonly input: ScriptedInput;
  run(seconds: number): void;
}

export const humanMatch = (seed = 11, halfDurationSeconds?: number): HumanMatch => {
  const input = new ScriptedInput();
  const runtime = createMatch({
    home: DefaultHomeTeam,
    away: DefaultAwayTeam,
    human: { side: 'home', input, directionMapper: classicMapper },
    seed,
    ...(halfDurationSeconds !== undefined ? { halfDurationSeconds } : {}),
  });
  return {
    runtime,
    input,
    run(seconds: number): void {
      const steps = Math.round(seconds / DT);
      for (let i = 0; i < steps; i++) {
        runtime.coordinator.step(DT);
        input.endStep();
      }
    },
  };
};

export const cpuMatch = (seed = 3, halfDurationSeconds?: number): MatchRuntime =>
  createMatch({
    home: DefaultHomeTeam,
    away: DefaultAwayTeam,
    seed,
    ...(halfDurationSeconds !== undefined ? { halfDurationSeconds } : {}),
  });

export const runSteps = (runtime: MatchRuntime, seconds: number): void => {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) runtime.coordinator.step(DT);
};
