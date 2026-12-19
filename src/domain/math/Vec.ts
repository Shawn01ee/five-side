/**
 * Minimal vector types for the simulation layer.
 *
 * The simulation must stay independent of Three.js, so it uses these small mutable
 * value types. Ground-plane vectors use (x, z) to match world space (Y is up), which
 * keeps conversions to 3D trivial and avoids x/y/z confusion in gameplay code.
 *
 * Mutating methods return `this` so they can be chained without allocating.
 */

export interface ReadonlyVec2 {
  readonly x: number;
  readonly z: number;
}

export interface ReadonlyVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export class Vec2 implements ReadonlyVec2 {
  constructor(
    public x = 0,
    public z = 0,
  ) {}

  static from(v: ReadonlyVec2): Vec2 {
    return new Vec2(v.x, v.z);
  }

  set(x: number, z: number): this {
    this.x = x;
    this.z = z;
    return this;
  }

  copy(v: ReadonlyVec2): this {
    this.x = v.x;
    this.z = v.z;
    return this;
  }

  add(v: ReadonlyVec2): this {
    this.x += v.x;
    this.z += v.z;
    return this;
  }

  sub(v: ReadonlyVec2): this {
    this.x -= v.x;
    this.z -= v.z;
    return this;
  }

  addScaled(v: ReadonlyVec2, s: number): this {
    this.x += v.x * s;
    this.z += v.z * s;
    return this;
  }

  scale(s: number): this {
    this.x *= s;
    this.z *= s;
    return this;
  }

  length(): number {
    return Math.hypot(this.x, this.z);
  }

  lengthSq(): number {
    return this.x * this.x + this.z * this.z;
  }

  normalize(): this {
    const len = this.length();
    if (len > 1e-9) {
      this.x /= len;
      this.z /= len;
    } else {
      this.x = 0;
      this.z = 0;
    }
    return this;
  }

  clampLength(max: number): this {
    const len = this.length();
    if (len > max && len > 1e-9) {
      const s = max / len;
      this.x *= s;
      this.z *= s;
    }
    return this;
  }

  isZero(eps = 1e-9): boolean {
    return Math.abs(this.x) <= eps && Math.abs(this.z) <= eps;
  }
}

export class Vec3 implements ReadonlyVec3 {
  constructor(
    public x = 0,
    public y = 0,
    public z = 0,
  ) {}

  set(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  copy(v: ReadonlyVec3): this {
    this.x = v.x;
    this.y = v.y;
    this.z = v.z;
    return this;
  }

  add(v: ReadonlyVec3): this {
    this.x += v.x;
    this.y += v.y;
    this.z += v.z;
    return this;
  }

  addScaled(v: ReadonlyVec3, s: number): this {
    this.x += v.x * s;
    this.y += v.y * s;
    this.z += v.z * s;
    return this;
  }

  scale(s: number): this {
    this.x *= s;
    this.y *= s;
    this.z *= s;
    return this;
  }

  length(): number {
    return Math.hypot(this.x, this.y, this.z);
  }

  horizontalLength(): number {
    return Math.hypot(this.x, this.z);
  }

  isFinite(): boolean {
    return Number.isFinite(this.x) && Number.isFinite(this.y) && Number.isFinite(this.z);
  }
}

// ---------------------------------------------------------------------------
// Pure helpers (stateless maths lives in functions, not classes).
// ---------------------------------------------------------------------------

export const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Maps a 1–99 attribute rating to 0–1. */
export const rating01 = (rating: number): number => clamp((rating - 1) / 98, 0, 1);

export const distance2 = (a: ReadonlyVec2, b: ReadonlyVec2): number => Math.hypot(a.x - b.x, a.z - b.z);

export const distanceSq2 = (a: ReadonlyVec2, b: ReadonlyVec2): number => {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
};

export const dot2 = (a: ReadonlyVec2, b: ReadonlyVec2): number => a.x * b.x + a.z * b.z;

/** Wraps an angle into (-PI, PI]. */
export const wrapAngle = (a: number): number => {
  let r = a % (Math.PI * 2);
  if (r <= -Math.PI) r += Math.PI * 2;
  else if (r > Math.PI) r -= Math.PI * 2;
  return r;
};

/** Rotates `current` toward `target` by at most `maxDelta` radians. */
export const approachAngle = (current: number, target: number, maxDelta: number): number => {
  const diff = wrapAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return wrapAngle(target);
  return wrapAngle(current + Math.sign(diff) * maxDelta);
};

/** Ground-plane heading angle where 0 points along +X and PI/2 along +Z. */
export const headingOf = (x: number, z: number): number => Math.atan2(z, x);

/** Distance from point p to segment ab on the ground plane, plus the segment parameter t. */
export const pointSegmentDistance = (
  p: ReadonlyVec2,
  a: ReadonlyVec2,
  b: ReadonlyVec2,
): { distance: number; t: number } => {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const lenSq = abx * abx + abz * abz;
  let t = 0;
  if (lenSq > 1e-12) t = clamp(((p.x - a.x) * abx + (p.z - a.z) * abz) / lenSq, 0, 1);
  const cx = a.x + abx * t;
  const cz = a.z + abz * t;
  return { distance: Math.hypot(p.x - cx, p.z - cz), t };
};

/** Frame-rate independent exponential smoothing factor. */
export const dampFactor = (sharpness: number, dt: number): number => 1 - Math.exp(-sharpness * dt);
