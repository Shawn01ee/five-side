/** A key frame: when, and the value there. */
export type Key = readonly [at: number, value: number];

/**
 * A smooth curve through key frames. Between two keys it never goes past either of them
 * (monotone cubic), so a pose is exactly what was drawn and nothing wobbles in between.
 * A looping curve has a period of 1 and joins its end to its beginning.
 */
export class Curve {
  private readonly t: readonly number[];
  private readonly v: readonly number[];
  private readonly m: readonly number[];

  constructor(keys: readonly Key[], private readonly loop = false) {
    // A loop borrows its neighbours from the other end, so the join is as smooth as the rest.
    const all: readonly Key[] = loop ? [...keys.slice(-2).map(([a, b]): Key => [a - 1, b]), ...keys, ...keys.slice(0, 2).map(([a, b]): Key => [a + 1, b])] : keys;
    this.t = all.map((k) => k[0]);
    this.v = all.map((k) => k[1]);
    const slope = this.t.slice(1).map((b, i) => (this.v[i + 1]! - this.v[i]!) / (b - this.t[i]!));
    this.m = this.t.map((_, i) => {
      const before = slope[i - 1];
      const after = slope[i];
      if (before === undefined || after === undefined || before * after <= 0) return 0;
      // The harmonic mean keeps the curve between its keys.
      return (2 * before * after) / (before + after);
    });
  }

  at(time: number): number {
    const { t, v, m } = this;
    const x = this.loop ? time - Math.floor(time) : time;
    const n = t.length;
    if (x <= t[0]!) return v[0]!;
    if (x >= t[n - 1]!) return v[n - 1]!;
    let i = 0;
    while (x >= t[i + 1]!) i++;
    const h = t[i + 1]! - t[i]!;
    const u = (x - t[i]!) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * v[i]! + (u3 - 2 * u2 + u) * h * m[i]! + (3 * u2 - 2 * u3) * v[i + 1]! + (u3 - u2) * h * m[i + 1]!;
  }
}
