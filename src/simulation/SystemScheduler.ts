import type { MatchSnapshot } from '../domain/models/MatchSnapshot';

/** What every simulation system receives for one fixed step. */
export interface StepContext {
  readonly dt: number;
  /** Simulation time at the end of this step (seconds). */
  readonly time: number;
  /** The read-only world view published at the end of the previous step. */
  readonly snapshot: MatchSnapshot;
}

/**
 * One stage of the fixed-step pipeline (ECS-style "system"): it owns no entity data of
 * its own beyond caches, and works on the entities and components it is given.
 */
export interface ISimulationSystem {
  readonly id: string;
  update(ctx: StepContext): void;
}

/** Wraps a function as a named system. */
export const system = (id: string, update: (ctx: StepContext) => void): ISimulationSystem => ({ id, update });

/**
 * Runs the simulation systems in an explicit, documented order every step. New
 * behaviour (perception, analytics, tactical phases…) plugs in as another system at a
 * chosen place instead of growing one monolithic update function.
 */
export class SystemScheduler {
  private readonly systems: ISimulationSystem[] = [];

  add(s: ISimulationSystem): this {
    if (this.systems.some((x) => x.id === s.id)) throw new Error(`System "${s.id}" registered twice`);
    this.systems.push(s);
    return this;
  }

  /** Inserts a system directly after another one (by id). */
  addAfter(afterId: string, s: ISimulationSystem): this {
    const i = this.systems.findIndex((x) => x.id === afterId);
    if (i < 0) throw new Error(`Unknown system "${afterId}"`);
    if (this.systems.some((x) => x.id === s.id)) throw new Error(`System "${s.id}" registered twice`);
    this.systems.splice(i + 1, 0, s);
    return this;
  }

  get order(): readonly string[] {
    return this.systems.map((s) => s.id);
  }

  run(ctx: StepContext): void {
    for (const s of this.systems) s.update(ctx);
  }
}
