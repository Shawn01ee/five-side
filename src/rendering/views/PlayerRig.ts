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
 * Box-based articulated footballer (≈21 parts) in the Yard Box tradition, with adult
 * proportions. The rig faces local +X; local +Z is the player's right.
 * Joint pivots sit at the joints, so animation is plain rotations.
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
    this.part(this.hips, shorts, 0.2 * s, 0.17 * s, 0.32 * s, 0, 0.03 * s, 0);

    // Torso, neck and head.
    this.hips.add(this.spine);
    this.spine.position.y = 0.09 * s;
    this.part(this.spine, jersey, 0.22 * s, 0.44 * s, 0.38 * s, 0, 0.22 * s, 0);
    this.part(this.spine, jersey, 0.2 * s, 0.05 * s, 0.33 * s, 0, 0.005 * s, 0);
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
      shoulder.position.set(0, 0.4 * s, side * 0.235 * s);
      this.spine.add(shoulder);
      const upper = 0.29 * s;
      this.part(shoulder, sleeve, 0.1 * s, upper * 0.55, 0.1 * s, 0, -upper * 0.25, 0);
      this.part(shoulder, look.longSleeves ? sleeve : skin, 0.085 * s, upper * 0.5, 0.085 * s, 0, -upper * 0.74, 0);
      const elbow = this.elbows[i]!;
      elbow.position.y = -upper;
      shoulder.add(elbow);
      const fore = 0.26 * s;
      this.part(elbow, look.longSleeves ? sleeve : skin, 0.08 * s, fore, 0.08 * s, 0, -fore / 2, 0);
      this.part(elbow, look.longSleeves ? materials.get(0xf2efe6) : skin, 0.07 * s, 0.085 * s, 0.055 * s, 0.005 * s, -fore - 0.04 * s, 0);
    }

    // Legs.
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const hip = this.thighs[i]!;
      hip.position.set(0, 0, side * 0.09 * s);
      this.hips.add(hip);
      this.part(hip, shorts, 0.165 * s, 0.2 * s, 0.16 * s, 0, -0.08 * s, 0);
      this.part(hip, skin, 0.135 * s, thigh - 0.16 * s, 0.13 * s, 0, -0.18 * s - (thigh - 0.16 * s) / 2 + 0.02 * s, 0);
      const knee = this.knees[i]!;
      knee.position.y = -thigh;
      hip.add(knee);
      this.part(knee, socks, 0.12 * s, shin, 0.12 * s, 0, -shin / 2, 0);
      const ankle = this.ankles[i]!;
      ankle.position.y = -shin;
      knee.add(ankle);
      this.part(ankle, boots, 0.25 * s, foot, 0.1 * s, 0.05 * s, -foot / 2, 0);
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
