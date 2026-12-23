import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Texture,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { tr } from '../../i18n/Language';

/** Visual description of one footballer (derived from identity and kit). */
export interface RigLook {
  readonly height: number;
  readonly skin: number;
  readonly hair: number;
  readonly hairStyle: number;
  readonly jersey: number;
  readonly sleeve: number;
  readonly shorts: number;
  readonly socks: number;
  readonly boots: number;
  readonly longSleeves: boolean;
  readonly numberTexture: Texture | null;
}

/** A darker tone of a kit colour (sock bands). */
const shade = (hex: number): number => {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  // White socks get a coloured-looking grey band; dark socks a lighter one.
  const k = r + g + b > 600 ? 0.72 : r + g + b < 120 ? 1.9 : 0.68;
  const c = (v: number): number => Math.min(255, Math.round(v * k));
  return (c(r) << 16) | (c(g) << 8) | c(b);
};

/** Shared unit box: the body parts are this geometry, scaled. */
const UNIT_BOX = new BoxGeometry(1, 1, 1);
const UNIT_PLANE = new PlaneGeometry(1, 1);
/** Height of a back number's digits (texels are square, so the width follows the digit count). */
const NUMBER_HEIGHT = 0.21;
/** Unit-diameter shapes for the rounded parts (neck, ears). */
const UNIT_CYLINDER = new CylinderGeometry(0.5, 0.5, 1, 10);
const UNIT_SPHERE = new SphereGeometry(0.5, 10, 7);

/**
 * Eye colour: a dark brown rather than black, and the eyes are small, so a face looking at
 * the camera shows two dots under the hairline instead of a dark band across it.
 */
const EYE = 0x4a2f24;

/**
 * Head shape on the unit sphere (a point of it with y up, +x the face): a human skull
 * rather than a ball. The jaw narrows to the chin, the chin comes forward, the base of the
 * skull tucks in over the neck, the face is flatter than the back of the head.
 * `drape` (hair only) lets long hair hang at the back instead of following the tuck.
 */
export const shapeHead = (x: number, y: number, z: number, drape = 0): [number, number, number] => {
  const below = Math.max(0, -y / 0.5);
  let hx = x;
  let hz = z * (1 - 0.24 * below * below);
  if (x < 0) {
    hx *= y > -0.15 ? 1.06 : 1 - 0.55 * below * (1 - drape);
  } else {
    hx *= 0.93;
  }
  hx += 0.06 * below * below;
  // Cheekbones: a touch of width just under the eyes.
  hz *= 1 + 0.05 * Math.max(0, 1 - Math.abs(y / 0.5 + 0.15) * 3);
  return [hx, y, hz];
};

/**
 * A haircut by zones, after the salon model of the user's own Cut & Dried (an idea, not
 * its code): where the hairline sits at the front, sides and back; how far the hair stands
 * off the skull on the crown and at the sides; a taper that closes the sides and back in
 * like a fade; a part that sweeps the top over to one side. Heights are on the unit head
 * (-0.5 chin … 0.5 crown).
 */
export interface HairCut {
  /** Name in the team editor. */
  readonly name: string;
  readonly front: number;
  readonly side: number;
  readonly back: number;
  /** How far the hair stands off the skull (1 = on it), on the crown and at the sides. */
  readonly crown: number;
  readonly sides: number;
  /** 0–1: the sides and back hug the skull below the crown (a fade). */
  readonly taper: number;
  /** Sweep of the top towards one side, in unit-head widths. */
  readonly part: number;
  readonly drape: number;
  /** Lift on the top of the front (a quiff), in unit-head heights. */
  readonly quiff: number;
  /** How far hair at the back and sides falls below the skull, in unit-head heights. */
  readonly length: number;
  /** Lumps for curls: 0 smooth. */
  readonly curl: number;
  /** Number of ropes hanging round the back and sides (dreadlocks, twists): 0 none. */
  readonly locks: number;
  readonly ears: boolean;
}

const cut = (name: string, c: Partial<Omit<HairCut, 'name'>> & Pick<HairCut, 'front' | 'side' | 'back' | 'crown' | 'sides'>): HairCut => ({
  name, taper: 0, part: 0, drape: 0, quiff: 0, length: 0, curl: 0, locks: 0, ears: true, ...c,
});

/**
 * Six cuts footballers wear a lot. They differ in outline, not only in detail, so they
 * still tell players apart at match distance. Indexed by `hairStyle`; the first four keep
 * their old numbers, so saved teams look as before.
 */
export const HAIR_CUTS: readonly HairCut[] = [
  // Short textured crop over faded sides.
  cut(tr('크롭', 'Crop'), { front: 0.26, side: 0.06, back: -0.2, crown: 1.08, sides: 1.05, taper: 0.45, quiff: 0.2 }),
  // Clipped all over, tight to the skull.
  cut(tr('버즈컷', 'Buzz cut'), { front: 0.31, side: 0.1, back: -0.12, crown: 1.03, sides: 1.025 }),
  // Longer hair over the ears, down to the collar.
  cut(tr('긴 머리', 'Long'), { front: 0.21, side: -0.32, back: -0.5, crown: 1.1, sides: 1.12, drape: 0.9, quiff: 0.03, length: 0.22, ears: false }),
  // A big round head of curls.
  cut(tr('곱슬', 'Curly'), { front: 0.2, side: -0.02, back: -0.27, crown: 1.36, sides: 1.3, drape: 0.45, curl: 0.13 }),
  // Swept-up quiff with a side part over a skin fade.
  cut(tr('포마드', 'Pomade'), { front: 0.28, side: 0.13, back: -0.08, crown: 1.1, sides: 1.02, taper: 0.8, part: 0.1, quiff: 0.6 }),
  // Dreadlocks to the shoulders, full on top.
  cut(tr('드레드', 'Dreads'), { front: 0.22, side: -0.3, back: -0.5, crown: 1.14, sides: 1.1, drape: 0.7, length: 0.12, locks: 13, ears: false }),
];

/** The cut for a player's `hairStyle` (any integer wraps into the list). */
export const hairCutIndex = (style: number): number => ((Math.trunc(style) % HAIR_CUTS.length) + HAIR_CUTS.length) % HAIR_CUTS.length;

/** A smooth sphere of the given resolution, with its seam welded so normals are continuous. */
const weldedSphere = (width: number, height: number): BufferGeometry => {
  const g = new SphereGeometry(0.5, width, height);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  return mergeVertices(g);
};

/** Head size in metres for a 1.8 m player (depth front to back, height chin to crown, width) and its centre. */
export const HEAD = { depth: 0.215, height: 0.255, width: 0.185, y: 0.13 } as const;

/** Unit-sphere coordinates of the point on the front of the face at a height and side. */
const frontOf = (y: number, z: number): [number, number, number] => [Math.sqrt(Math.max(0, 0.25 - y * y - z * z)), y, z];

/** A point of the shaped head, from unit-sphere coordinates to head-local metres. */
const headPoint = (x: number, y: number, z: number, s: number): [number, number, number] => {
  const [hx, hy, hz] = shapeHead(x, y, z);
  return [hx * HEAD.depth * s, (HEAD.y + hy * HEAD.height) * s, hz * HEAD.width * s];
};

let headGeometry: BufferGeometry | null = null;
const hairGeometries: Array<BufferGeometry | null> = HAIR_CUTS.map(() => null);

/** The skull, unit size (scaled to the head's height, depth and width by the rig). */
export const skullGeometry = (): BufferGeometry => {
  if (headGeometry) return headGeometry;
  const g = weldedSphere(16, 12);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = shapeHead(p.getX(i), p.getY(i), p.getZ(i));
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  headGeometry = g;
  return g;
};

/**
 * A haircut as a shell over the same skull shape, cut off at the hairline: only the
 * faces above it are kept, so it hugs the head and leaves the face clear.
 */
export const hairGeometry = (style: number): BufferGeometry => {
  const i = hairCutIndex(style);
  const cached = hairGeometries[i];
  if (cached) return cached;
  const cut = HAIR_CUTS[i]!;
  const fine = cut.curl > 0 || cut.locks > 0;
  const g = weldedSphere(fine ? 22 : 16, fine ? 14 : 12);
  const p = g.getAttribute('position');
  const keep: boolean[] = [];
  for (let v = 0; v < p.count; v++) {
    let x = p.getX(v);
    let y = p.getY(v);
    let z = p.getZ(v);
    const fx = x / 0.5;
    const line = fx >= 0 ? cut.side + (cut.front - cut.side) * fx : cut.side + (cut.side - cut.back) * fx;
    const above = y >= line - 0.01;
    keep.push(above);
    if (!above) {
      // Below the hairline: slide the point up its meridian onto the line, so the faces that
      // cross it end in a clean hairline instead of a row of steps.
      const r0 = Math.hypot(x, z);
      y = Math.max(-0.5, Math.min(0.5, line));
      const r = Math.sqrt(Math.max(0, 0.25 - y * y));
      if (r0 > 1e-6) {
        x *= r / r0;
        z *= r / r0;
      }
    }
    const [hx, hy, hz] = shapeHead(x, y, z, cut.drape);
    // Stand-off grows towards the crown, so a cut sits close at the hairline and has volume on top.
    // Over the forehead it stays close, so even big hair leaves the face open.
    const up = Math.max(0, y / 0.5);
    const front = Math.max(0, fx);
    // Taper: below the crown the sides and back close in on the skull, like a fade.
    const fade = 1 - cut.taper * (1 - up) * (1 - up);
    const k = 1 + (cut.sides - 1 + (cut.crown - cut.sides) * up * up) * (1 - 0.75 * front * front) * fade;
    // Curls: even round bumps all over (a product of waves in x, y and z, so no seam or pole).
    const lump = 1 + cut.curl * Math.sin(19 * x + 1.3) * Math.sin(19 * y + 0.7) * Math.sin(19 * z + 2.1);
    let ny = hy * (1 + (k - 1) * 0.8) * lump + (k - 1) * 0.04;
    // Quiff: the front of the top stands up (up, not forward, so the face stays open).
    ny += cut.quiff * 0.5 * Math.sqrt(front) * up * up;
    // Part: the top sweeps over to one side and stands a little higher there.
    const side = z / 0.5;
    ny += cut.part * 0.5 * up * Math.max(0, side);
    const sweep = cut.part * 0.5 * up * up;
    // Length: below the ears the back and sides fall on towards the collar.
    const low = Math.max(0, -y / 0.5 - 0.1);
    if (fx < 0.35) ny -= cut.length * 0.5 * low * Math.min(1, (0.35 - fx) * 2);
    p.setXYZ(v, hx * k * lump, ny, hz * k * lump + sweep);
  }
  const index = g.getIndex()!;
  const faces: number[] = [];
  for (let f = 0; f < index.count; f += 3) {
    const a = index.getX(f);
    const b = index.getX(f + 1);
    const c = index.getX(f + 2);
    // A face stays when any of it is above the hairline (its lower points sit on the line).
    if (keep[a] || keep[b] || keep[c]) faces.push(a, b, c);
  }
  g.setIndex(faces);
  g.computeVertexNormals();
  hairGeometries[i] = g;
  return g;
};

/** A unit shape placed in head-local metres (for a 1.8 m player): scaled, turned about y, moved. */
const placed = (unit: BufferGeometry, w: number, h: number, d: number, x: number, y: number, z: number, turn = 0): BufferGeometry => {
  const g = unit.clone();
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  return g.applyMatrix4(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, turn, 0)), new Vector3(w, h, d)));
};

export interface HeadParts {
  /** Skull, nose and ears (one colour, one draw). */
  readonly skin: BufferGeometry;
  readonly eyes: BufferGeometry;
  /** The haircut, with its ropes for dreadlocks. */
  readonly hair: BufferGeometry;
}

const headPartsCache: Array<HeadParts | null> = HAIR_CUTS.map(() => null);

/**
 * The head of a 1.8 m player in three merged shapes, one per colour, shared by every player
 * with the same cut (the rig scales them with the player's height): a face and haircut in
 * three draws instead of one per feature.
 */
export const headParts = (style: number): HeadParts => {
  const i = hairCutIndex(style);
  const cached = headPartsCache[i];
  if (cached) return cached;
  const cut = HAIR_CUTS[i]!;
  const at = (x: number, y: number, z: number): [number, number, number] => headPoint(x, y, z, 1);
  const skin: BufferGeometry[] = [placed(skullGeometry(), HEAD.depth, HEAD.height, HEAD.width, 0, HEAD.y, 0)];
  // Nose, just below the middle of the face.
  const nose = at(...frontOf(-0.07, 0));
  skin.push(placed(UNIT_BOX, 0.034, 0.048, 0.03, nose[0] + 0.006, nose[1], 0));
  if (cut.ears) {
    for (const side of [-1, 1]) {
      const e = at(-0.03, -0.03, side * Math.sqrt(0.25 - 0.03 * 0.03 - 0.03 * 0.03));
      skin.push(placed(UNIT_SPHERE, 0.045, 0.065, 0.03, e[0], e[1], e[2] + side * 0.004));
    }
  }
  // Eyes, turned with the curve of the face.
  const eyes = [-1, 1].map((side) => {
    const e = at(...frontOf(0.02, side * 0.16));
    return placed(UNIT_BOX, 0.012, 0.021, 0.017, e[0] - 0.001, e[1], e[2], -side * 0.35);
  });
  const hair: BufferGeometry[] = [placed(hairGeometry(i), HEAD.depth, HEAD.height, HEAD.width, 0, HEAD.y, 0)];
  // Dreadlocks: ropes from in front of one ear round the back to the other, to the shoulders.
  // Rigid on the head like the rest of the rig, so they never trail behind.
  for (let k = 0; k < cut.locks; k++) {
    const around = Math.PI * (0.4 + (1.2 * k) / Math.max(1, cut.locks - 1));
    const r = Math.sqrt(0.25 - 0.03 * 0.03);
    const [ax, ay, az] = at(Math.cos(around) * r, 0.03, Math.sin(around) * r);
    const out = 1.1 + 0.03 * (k % 2);
    const length = 0.21 + 0.04 * Math.abs(Math.sin(k * 2.3));
    hair.push(placed(UNIT_BOX, 0.034, length, 0.034, ax * out, ay - length / 2 + 0.03, az * out, -around));
  }
  const parts: HeadParts = {
    skin: mergeGeometries(skin)!,
    eyes: mergeGeometries(eyes)!,
    hair: hair.length > 1 ? mergeGeometries(hair)! : hair[0]!,
  };
  headPartsCache[i] = parts;
  return parts;
};

/** Shares one material per colour across all players (few state changes, little memory). */
export class RigMaterialCache {
  private readonly cache = new Map<number, MeshLambertMaterial>();
  private readonly extra: MeshLambertMaterial[] = [];

  get(hex: number): MeshLambertMaterial {
    let m = this.cache.get(hex);
    if (!m) {
      m = new MeshLambertMaterial({ color: hex });
      this.cache.set(hex, m);
    }
    return m;
  }

  textured(texture: Texture): MeshLambertMaterial {
    const m = new MeshLambertMaterial({ map: texture, alphaTest: 0.5 });
    this.extra.push(m);
    return m;
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose();
    for (const m of this.extra) m.dispose();
    this.cache.clear();
    this.extra.length = 0;
  }
}

export interface RigDimensions {
  readonly thigh: number;
  readonly shin: number;
  readonly foot: number;
  readonly hipHeight: number;
}

/**
 * Box-based articulated footballer (≈30 parts) in the Yard Box tradition, with adult
 * proportions. The rig faces local +X; local +Z is the player's right.
 * Joint pivots sit at the joints, so animation is plain rotations.
 *
 * Built to read as separate limbs at match distance: slim legs set a hand apart, each
 * in its own leg of the shorts, with a knee, an ankle and a toe joint; arms clear of the
 * torso with an elbow. The chest can twist against the hips.
 *
 * Index 0 of each limb pair is the left side, 1 the right.
 */
export class PlayerRig {
  readonly root = new Group();
  readonly hips = new Group();
  /** Waist joint: the abdomen. */
  readonly spine = new Group();
  /** Second spine joint below the ribs: the chest, shoulders and head ride on it. */
  readonly chest = new Group();
  readonly head = new Group();
  readonly shoulders: [Group, Group] = [new Group(), new Group()];
  readonly elbows: [Group, Group] = [new Group(), new Group()];
  readonly wrists: [Group, Group] = [new Group(), new Group()];
  /**
   * Joint covers turned half as far as the joint (kneecap, elbow): they bridge the two
   * segments so a bent limb rounds off instead of folding at a hinge. Rigidly posed every
   * frame from the joint angle, never simulated, so nothing lags or trails.
   */
  readonly kneeCaps: [Group, Group] = [new Group(), new Group()];
  readonly elbowCaps: [Group, Group] = [new Group(), new Group()];
  readonly thighs: [Group, Group] = [new Group(), new Group()];
  readonly knees: [Group, Group] = [new Group(), new Group()];
  readonly ankles: [Group, Group] = [new Group(), new Group()];
  /** Pivot at the ball of the foot: the front of the boot bends up for flicks. */
  readonly toes: [Group, Group] = [new Group(), new Group()];
  readonly dims: RigDimensions;
  private readonly meshes: Mesh[] = [];

  constructor(look: RigLook, materials: RigMaterialCache) {
    const s = look.height / 1.8;
    const thigh = 0.44 * s;
    const shin = 0.42 * s;
    const foot = 0.07 * s;
    this.dims = { thigh, shin, foot, hipHeight: thigh + shin + foot };

    const skin = materials.get(look.skin);
    const jersey = materials.get(look.jersey);
    const sleeve = materials.get(look.sleeve);
    const shorts = materials.get(look.shorts);
    const socks = materials.get(look.socks);
    const boots = materials.get(look.boots);
    const hair = materials.get(look.hair);

    this.root.add(this.hips);
    this.hips.position.y = this.dims.hipHeight;
    // Seat of the shorts; each leg has its own leg of the shorts below it.
    this.part(this.hips, shorts, 0.2 * s, 0.15 * s, 0.33 * s, 0, 0.045 * s, 0);

    // Torso in two parts, an athletic taper from the chest to the waist; neck and head.
    this.hips.add(this.spine);
    this.spine.position.y = 0.09 * s;
    this.part(this.spine, jersey, 0.2 * s, 0.05 * s, 0.31 * s, 0, 0.005 * s, 0);
    this.part(this.spine, jersey, 0.2 * s, 0.2 * s, 0.31 * s, 0, 0.11 * s, 0);
    this.spine.add(this.chest);
    this.chest.position.y = 0.2 * s;
    this.part(this.chest, jersey, 0.23 * s, 0.26 * s, 0.37 * s, 0, 0.12 * s, 0);
    // Collar, a shade darker than the shirt.
    this.part(this.chest, materials.get(shade(look.jersey)), 0.13 * s, 0.03 * s, 0.15 * s, 0.01 * s, 0.255 * s, 0);
    // Neck: round, set a little behind the chin.
    this.part(this.chest, skin, 0.085 * s, 0.1 * s, 0.08 * s, -0.008 * s, 0.285 * s, 0, UNIT_CYLINDER);
    this.chest.add(this.head);
    this.head.position.y = 0.31 * s;
    // A touch larger than life, so faces and hair read at match distance.
    this.head.scale.setScalar(1.07);
    this.buildHead(look.hairStyle, skin, hair, materials.get(EYE), s);
    if (look.numberTexture) {
      // Back number, as big as on a real futsal shirt so it can be read in play.
      const img = look.numberTexture.image as { width: number; height: number } | undefined;
      const aspect = img && img.height > 0 ? img.width / img.height : 1;
      const number = new Mesh(UNIT_PLANE, materials.textured(look.numberTexture));
      number.position.set(-0.117 * s, 0.125 * s, 0);
      number.rotation.y = -Math.PI / 2;
      number.scale.set(Math.min(0.33, NUMBER_HEIGHT * aspect) * s, NUMBER_HEIGHT * s, 1);
      this.chest.add(number);
      this.meshes.push(number);
    }

    // Arms.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const shoulder = this.shoulders[i]!;
      shoulder.position.set(0, 0.2 * s, side * 0.245 * s);
      this.chest.add(shoulder);
      const upper = 0.29 * s;
      const arm = look.longSleeves ? sleeve : skin;
      // Shoulder cap, sleeve, upper arm.
      this.part(shoulder, sleeve, 0.1 * s, 0.07 * s, 0.1 * s, 0, -0.01 * s, 0);
      this.part(shoulder, sleeve, 0.092 * s, upper * 0.45, 0.092 * s, 0, -upper * 0.3, 0);
      this.part(shoulder, arm, 0.074 * s, upper * 0.46, 0.074 * s, 0, -upper * 0.74, 0);
      const elbow = this.elbows[i]!;
      elbow.position.y = -upper;
      shoulder.add(elbow);
      const elbowCap = this.elbowCaps[i]!;
      elbow.add(elbowCap);
      this.part(elbowCap, arm, 0.082 * s, 0.075 * s, 0.082 * s, 0, 0, 0);
      const fore = 0.26 * s;
      this.part(elbow, arm, 0.068 * s, fore - 0.04 * s, 0.068 * s, 0, -fore / 2 - 0.015 * s, 0);
      const wrist = this.wrists[i]!;
      wrist.position.y = -fore + 0.005 * s;
      elbow.add(wrist);
      this.part(wrist, look.longSleeves ? materials.get(0xf2efe6) : skin, 0.07 * s, 0.085 * s, 0.055 * s, 0.005 * s, -0.045 * s, 0);
    }

    // Legs: a hand's width apart, each with its own leg of the shorts.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const hip = this.thighs[i]!;
      hip.position.set(0, 0, side * 0.11 * s);
      this.hips.add(hip);
      this.part(hip, shorts, 0.155 * s, 0.19 * s, 0.13 * s, 0, -0.07 * s, side * 0.005 * s);
      const bare = thigh - 0.2 * s;
      this.part(hip, skin, 0.12 * s, bare, 0.115 * s, 0, -0.16 * s - bare / 2, 0);
      const knee = this.knees[i]!;
      knee.position.y = -thigh;
      hip.add(knee);
      // Kneecap (on the half-angle cover), then the sock with a band at its top.
      const kneeCap = this.kneeCaps[i]!;
      knee.add(kneeCap);
      this.part(kneeCap, skin, 0.115 * s, 0.1 * s, 0.108 * s, 0.006 * s, 0, 0);
      this.part(knee, materials.get(shade(look.socks)), 0.104 * s, 0.05 * s, 0.104 * s, 0, -0.06 * s, 0);
      this.part(knee, socks, 0.095 * s, shin - 0.085 * s, 0.095 * s, 0, -0.085 * s - (shin - 0.085 * s) / 2, 0);
      const ankle = this.ankles[i]!;
      ankle.position.y = -shin;
      knee.add(ankle);
      // Boot: heel and instep on the ankle, the front on its own toe joint.
      this.part(ankle, boots, 0.15 * s, foot, 0.105 * s, 0.0, -foot / 2, 0);
      const toe = this.toes[i]!;
      toe.position.set(0.075 * s, -foot, 0);
      ankle.add(toe);
      this.part(toe, boots, 0.11 * s, foot * 0.85, 0.1 * s, 0.055 * s, foot * 0.425, 0);
    }
  }

  dispose(): void {
    // Geometry and materials are shared; only detach.
    this.root.removeFromParent();
  }

  /**
   * A rounded head with a face: skull, nose, ears, eyes and the haircut over the skull.
   * The face details are small and stay out of the shadow pass; at match distance they
   * give the face and which way it looks, close up they read as features.
   */
  private buildHead(style: number, skin: MeshLambertMaterial, hair: MeshLambertMaterial, eye: MeshLambertMaterial, s: number): void {
    const parts = headParts(style);
    this.part(this.head, skin, s, s, s, 0, 0, 0, parts.skin);
    this.part(this.head, eye, s, s, s, 0, 0, 0, parts.eyes, false);
    this.part(this.head, hair, s, s, s, 0, 0, 0, parts.hair);
  }

  private part(
    parent: Group,
    material: MeshLambertMaterial,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    geometry: BufferGeometry = UNIT_BOX,
    shadow = true,
  ): Mesh {
    const m = new Mesh(geometry, material);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    m.receiveShadow = true;
    parent.add(m);
    this.meshes.push(m);
    return m;
  }
}
