import { BoxGeometry, Group, Mesh, MeshLambertMaterial, PlaneGeometry, type Texture } from 'three';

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

/** Shared unit box: every body part is this geometry, scaled. */
const UNIT_BOX = new BoxGeometry(1, 1, 1);
const NUMBER_PLANE = new PlaneGeometry(0.17, 0.17);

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
  readonly spine = new Group();
  readonly head = new Group();
  readonly shoulders: [Group, Group] = [new Group(), new Group()];
  readonly elbows: [Group, Group] = [new Group(), new Group()];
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

    // Torso, neck and head.
    this.hips.add(this.spine);
    this.spine.position.y = 0.09 * s;
    this.part(this.spine, jersey, 0.22 * s, 0.44 * s, 0.36 * s, 0, 0.22 * s, 0);
    this.part(this.spine, jersey, 0.2 * s, 0.05 * s, 0.31 * s, 0, 0.005 * s, 0);
    this.part(this.spine, skin, 0.08 * s, 0.06 * s, 0.08 * s, 0, 0.47 * s, 0);
    this.spine.add(this.head);
    this.head.position.y = 0.5 * s;
    this.part(this.head, skin, 0.2 * s, 0.23 * s, 0.17 * s, 0, 0.115 * s, 0);
    this.buildHair(look.hairStyle, hair, s);
    if (look.numberTexture) {
      const number = new Mesh(NUMBER_PLANE, materials.textured(look.numberTexture));
      number.position.set(-0.112 * s, 0.27 * s, 0);
      number.rotation.y = -Math.PI / 2;
      number.scale.setScalar(s);
      this.spine.add(number);
      this.meshes.push(number);
    }

    // Arms.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const shoulder = this.shoulders[i]!;
      shoulder.position.set(0, 0.4 * s, side * 0.245 * s);
      this.spine.add(shoulder);
      const upper = 0.29 * s;
      const arm = look.longSleeves ? sleeve : skin;
      this.part(shoulder, sleeve, 0.095 * s, upper * 0.55, 0.095 * s, 0, -upper * 0.25, 0);
      this.part(shoulder, arm, 0.075 * s, upper * 0.46, 0.075 * s, 0, -upper * 0.74, 0);
      const elbow = this.elbows[i]!;
      elbow.position.y = -upper;
      shoulder.add(elbow);
      // The elbow joint: a small block that keeps the bent arm from looking snapped.
      this.part(elbow, arm, 0.085 * s, 0.07 * s, 0.085 * s, 0, 0, 0);
      const fore = 0.26 * s;
      this.part(elbow, arm, 0.07 * s, fore - 0.03 * s, 0.07 * s, 0, -fore / 2 - 0.01 * s, 0);
      this.part(elbow, look.longSleeves ? materials.get(0xf2efe6) : skin, 0.07 * s, 0.085 * s, 0.055 * s, 0.005 * s, -fore - 0.04 * s, 0);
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
      // Kneecap, then the sock with a band at its top: the joint reads even when bent.
      this.part(knee, skin, 0.11 * s, 0.09 * s, 0.1 * s, 0.006 * s, 0.01 * s, 0);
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

  private buildHair(style: number, material: MeshLambertMaterial, s: number): void {
    switch (((style % 4) + 4) % 4) {
      case 0: // short crop
        this.part(this.head, material, 0.21 * s, 0.07 * s, 0.18 * s, -0.005 * s, 0.245 * s, 0);
        this.part(this.head, material, 0.05 * s, 0.13 * s, 0.18 * s, -0.085 * s, 0.17 * s, 0);
        break;
      case 1: // buzz cut
        this.part(this.head, material, 0.205 * s, 0.035 * s, 0.175 * s, -0.005 * s, 0.235 * s, 0);
        break;
      case 2: // longer hair over the ears
        this.part(this.head, material, 0.215 * s, 0.08 * s, 0.185 * s, -0.01 * s, 0.25 * s, 0);
        this.part(this.head, material, 0.07 * s, 0.2 * s, 0.19 * s, -0.08 * s, 0.13 * s, 0);
        break;
      default: // tall curls
        this.part(this.head, material, 0.22 * s, 0.12 * s, 0.19 * s, -0.01 * s, 0.27 * s, 0);
    }
  }

  private part(parent: Group, material: MeshLambertMaterial, w: number, h: number, d: number, x: number, y: number, z: number): Mesh {
    const m = new Mesh(UNIT_BOX, material);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    this.meshes.push(m);
    return m;
  }
}
