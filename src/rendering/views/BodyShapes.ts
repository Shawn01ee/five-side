import { BufferAttribute, BufferGeometry } from 'three';

/** One slice across a part of the body (m, for a 1.8 m player): height, half its depth, half its width, and how far it sits ahead. */
type Slice = readonly [y: number, depth: number, width: number, ahead?: number];

/** Corners round a slice: ten players share the screen with their shadows, on phones too. */
const AROUND = 10;

/**
 * A closed, smooth solid through a stack of slices, listed from the top down. `square`: 2 is an
 * ellipse, more fills the corners out a little, as a shirt or a chest does.
 */
const solid = (slices: readonly Slice[], square = 2): BufferGeometry => {
  const at: number[] = [];
  const faces: number[] = [];
  const bend = (v: number): number => Math.sign(v) * Math.abs(v) ** (2 / square);
  for (const [y, depth, width, ahead = 0] of slices) {
    for (let i = 0; i < AROUND; i++) {
      const a = (i / AROUND) * 2 * Math.PI;
      at.push(ahead + depth * bend(Math.cos(a)), y, width * bend(Math.sin(a)));
    }
  }
  for (let r = 0; r + 1 < slices.length; r++) {
    for (let i = 0; i < AROUND; i++) {
      const [a, b] = [r * AROUND + i, r * AROUND + ((i + 1) % AROUND)];
      faces.push(a, b, a + AROUND, b, b + AROUND, a + AROUND);
    }
  }
  // Lids.
  for (const [r, up] of [[0, true], [slices.length - 1, false]] as const) {
    const middle = at.length / 3;
    at.push(slices[r]![3] ?? 0, slices[r]![0], 0);
    for (let i = 0; i < AROUND; i++) {
      const [a, b] = [r * AROUND + i, r * AROUND + ((i + 1) % AROUND)];
      faces.push(...(up ? [middle, b, a] : [middle, a, b]));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
};

/**
 * The parts of a footballer, each in the frame of the joint it hangs from: a chest that slopes from
 * the neck to round shoulders and narrows to the waist, loose shorts, thighs that taper to the knee,
 * a calf, slim arms. Shared by every player and scaled by his height.
 */
export const Body = {
  chest: solid([
    [0.243, 0.044, 0.054], [0.224, 0.062, 0.1], [0.203, 0.08, 0.148], [0.175, 0.095, 0.178], [0.12, 0.106, 0.183],
    [0.04, 0.104, 0.168], [-0.03, 0.095, 0.15], [-0.07, 0.089, 0.142],
  ], 2.5),
  /** The shirt hangs over the shorts. */
  belly: solid([[0.19, 0.093, 0.146], [0.1, 0.089, 0.139], [0.02, 0.094, 0.144], [-0.05, 0.104, 0.157], [-0.062, 0.1, 0.152]], 2.4),
  seat: solid([[0.07, 0.074, 0.12], [0.03, 0.09, 0.14], [-0.01, 0.104, 0.156], [-0.06, 0.1, 0.156], [-0.09, 0.078, 0.128]], 2.3),
  /** Loose, and a little wider at the hem. */
  shortsLeg: solid([[0.03, 0.084, 0.074], [-0.04, 0.098, 0.085], [-0.13, 0.1, 0.089], [-0.225, 0.105, 0.096], [-0.232, 0.088, 0.08]], 2.2),
  thigh: solid([[-0.12, 0.084, 0.078], [-0.22, 0.082, 0.076, 0.004], [-0.33, 0.071, 0.066, 0.006], [-0.42, 0.059, 0.056, 0.003], [-0.468, 0.055, 0.053]]),
  knee: solid([[0.055, 0.034, 0.034, 0.002], [0.035, 0.054, 0.052, 0.003], [0, 0.059, 0.055, 0.005], [-0.035, 0.054, 0.052, 0.002], [-0.055, 0.034, 0.034]]),
  sockBand: solid([[-0.05, 0.058, 0.056, -0.002], [-0.075, 0.063, 0.06, -0.005], [-0.088, 0.062, 0.059, -0.007]]),
  shin: solid([[-0.075, 0.059, 0.056, -0.004], [-0.14, 0.069, 0.063, -0.013], [-0.2, 0.065, 0.059, -0.012], [-0.29, 0.052, 0.049, -0.006], [-0.37, 0.043, 0.041], [-0.45, 0.042, 0.04, 0.002]]),
  /** Heel and instep; the front of the boot is on its own joint. */
  heel: solid([[0.02, 0.042, 0.04], [-0.015, 0.055, 0.044, 0.008], [-0.045, 0.072, 0.048, 0.008], [-0.07, 0.076, 0.047, 0.004]], 2.6),
  toe: solid([[0.054, 0.028, 0.04, 0.008], [0.038, 0.052, 0.05, 0.03], [0.012, 0.066, 0.052, 0.044], [0, 0.064, 0.048, 0.042]], 2.5),
  /** The line of the shoulder runs on into the sleeve. */
  sleeve: solid([[0.03, 0.03, 0.024, 0], [0.02, 0.05, 0.04], [-0.01, 0.063, 0.05], [-0.06, 0.063, 0.052], [-0.11, 0.061, 0.052], [-0.16, 0.063, 0.056], [-0.167, 0.05, 0.045]]),
  upperArm: solid([[-0.06, 0.05, 0.044], [-0.15, 0.05, 0.045], [-0.22, 0.045, 0.041], [-0.282, 0.04, 0.038]]),
  elbow: solid([[0.038, 0.024, 0.024], [0.02, 0.039, 0.037], [-0.02, 0.041, 0.038], [-0.038, 0.024, 0.024]]),
  foreArm: solid([[0, 0.041, 0.037], [-0.06, 0.045, 0.04], [-0.14, 0.038, 0.034], [-0.215, 0.03, 0.028], [-0.24, 0.029, 0.027]]),
  hand: solid([[0.012, 0.027, 0.022], [-0.02, 0.037, 0.025, 0.003], [-0.055, 0.037, 0.024, 0.005], [-0.088, 0.023, 0.016, 0.007]]),
  neck: solid([[0.32, 0.047, 0.045, -0.004], [0.25, 0.051, 0.049, -0.008], [0.2, 0.06, 0.066, -0.01]]),
  collar: solid([[0.25, 0.054, 0.059], [0.236, 0.063, 0.08], [0.226, 0.062, 0.084]]),
} as const;

/** How far behind the middle the back of the chest is, at `z` from the spine: the number on the shirt follows it. */
const backAt = (z: number): number => 0.108 * (1 - Math.min(1, Math.abs(z) / 0.184) ** 2.5) ** (1 / 2.5);

const patches = new Map<number, BufferGeometry>();
/** A piece of shirt for the back number, `width` by `height`, bent round the back. Looks backwards. */
export const backPatch = (width: number, height: number): BufferGeometry => {
  const key = Math.round(width * 1000);
  const known = patches.get(key);
  if (known) return known;
  const STEPS = 8;
  const at: number[] = [];
  const uv: number[] = [];
  const faces: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const u = i / STEPS;
    const z = (u - 0.5) * width;
    for (const v of [0, 1]) {
      at.push(-backAt(z) - 0.004, (v - 0.5) * height, z);
      uv.push(u, v);
    }
    if (i < STEPS) faces.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(faces);
  g.computeVertexNormals();
  patches.set(key, g);
  return g;
};
