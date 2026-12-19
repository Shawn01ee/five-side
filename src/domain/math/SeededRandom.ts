/**
 * Deterministic pseudo-random generator (mulberry32).
 *
 * Every simulation system that needs randomness receives one of these through its
 * constructor, so a whole match can be replayed in tests from a single seed.
 */
export interface IRandom {
  /** Uniform float in [0, 1). */
  next(): number;
  range(min: number, max: number): number;
  /** Approximately normal distribution with mean 0 and standard deviation 1. */
  gaussian(): number;
  chance(probability: number): boolean;
}

export class SeededRandom implements IRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 0x9e3779b9;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  gaussian(): number {
    // Irwin–Hall approximation: cheap, bounded, deterministic.
    return this.next() + this.next() + this.next() + this.next() - 2;
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }
}

/** Stateless hash for procedural content (textures, crowd variation). */
export const hash2 = (x: number, y: number, seed = 0): number => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
