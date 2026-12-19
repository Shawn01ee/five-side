/** A system updated once per fixed simulation step, in an explicit order chosen by its owner. */
export interface IGameSystem {
  update(dt: number, time: number): void;
  reset(): void;
}
