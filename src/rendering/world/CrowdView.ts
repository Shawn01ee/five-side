import { BoxGeometry, Color, Euler, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3 } from 'three';
import { hash2 } from '../../domain/math/SeededRandom';
import type { SeatSpot } from './StadiumView';

const CLOTHES = [0xd23b33, 0x2a5bd7, 0xf2efe6, 0x1c1d22, 0xe0b43a, 0x3fbf7f, 0x84807a, 0xe07b39, 0x5d8bf0, 0x9e2524, 0x6b4423];
const SKIN = [0xf1c7a5, 0xdba57f, 0xb97c58, 0x8d5a3b, 0x5e3a26];

interface Spectator {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly phase: number;
  readonly standing: boolean;
  /** Which team this spectator supports (reacts to that team's goals). */
  readonly fan: 'home' | 'away' | 'neutral';
}

/**
 * A lightweight crowd: two instanced meshes (bodies and heads), animated with shared
 * time values. Excitement rises on goals and fades; nothing here touches the football
 * simulation.
 */
export class CrowdView {
  readonly group = new Group();
  private readonly bodies: InstancedMesh;
  private readonly heads: InstancedMesh;
  private readonly spectators: Spectator[] = [];
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler();
  private readonly unit = new Vector3(1, 1, 1);
  private readonly excitement = { home: 0, away: 0 };
  private time = 0;
  private frame = 0;
  private readonly seed: number;

  constructor(seats: readonly SeatSpot[], density: number, seed = 13, homeColour = 0xd23b33, awayColour = 0x2a5bd7) {
    this.seed = seed;
    for (let i = 0; i < seats.length; i++) {
      const s = seats[i]!;
      const fill = s.area === 2 ? 0.7 : density;
      if (hash2(i, 1, seed) > fill) continue;
      const r = hash2(i, 2, seed);
      const fan = s.x < -3 ? (r < 0.6 ? 'home' : 'neutral') : s.x > 3 ? (r < 0.6 ? 'away' : 'neutral') : r < 0.4 ? 'home' : r < 0.8 ? 'away' : 'neutral';
      this.spectators.push({
        x: s.x,
        y: s.y,
        z: s.z,
        yaw: -s.heading,
        phase: hash2(i, 3, seed) * Math.PI * 2,
        standing: s.area !== 2 && hash2(i, 4, seed) < 0.12,
        fan,
      });
    }
    const count = Math.max(1, this.spectators.length);
    const bodyGeometry = new BoxGeometry(0.34, 0.55, 0.42);
    bodyGeometry.translate(0, 0.27, 0);
    const headGeometry = new BoxGeometry(0.2, 0.22, 0.2);
    headGeometry.translate(0, 0.11, 0);
    this.bodies = new InstancedMesh(bodyGeometry, new MeshLambertMaterial(), count);
    this.heads = new InstancedMesh(headGeometry, new MeshLambertMaterial(), count);
    this.bodies.castShadow = true;
    this.bodies.receiveShadow = true;
    this.heads.receiveShadow = true;
    // Instances move a few centimetres at most; skip per-frame bounds recomputation.
    this.bodies.frustumCulled = false;
    this.heads.frustumCulled = false;
    this.bodies.count = this.spectators.length;
    this.heads.count = this.spectators.length;

    this.setTeamColours(homeColour, awayColour);
    this.group.add(this.bodies, this.heads);
    this.update(0);
  }

  /** Supporters wear their team's colours (re-applied when the rosters change). */
  setTeamColours(home: number, away: number): void {
    const color = new Color();
    const seed = this.seed;
    this.spectators.forEach((sp, i) => {
      const r = hash2(i, 5, seed);
      let clothes = CLOTHES[Math.floor(r * CLOTHES.length)]!;
      if (sp.fan === 'home' && r < 0.55) clothes = r < 0.4 ? home : 0xf2efe6;
      if (sp.fan === 'away' && r < 0.55) clothes = r < 0.4 ? away : 0x1c1d22;
      this.bodies.setColorAt(i, color.setHex(clothes));
      this.heads.setColorAt(i, color.setHex(SKIN[Math.floor(hash2(i, 6, seed) * SKIN.length)]!));
    });
    if (this.bodies.instanceColor) this.bodies.instanceColor.needsUpdate = true;
    if (this.heads.instanceColor) this.heads.instanceColor.needsUpdate = true;
  }

  get count(): number {
    return this.spectators.length;
  }

  /** A goal for `side`: their fans erupt, everyone else stirs. */
  celebrate(side: 'home' | 'away'): void {
    this.excitement[side] = 1;
  }

  update(dt: number): void {
    this.time += dt;
    this.excitement.home = Math.max(0, this.excitement.home - dt * 0.18);
    this.excitement.away = Math.max(0, this.excitement.away - dt * 0.18);
    // Idle sway is subtle; refresh at half rate unless the crowd is excited.
    this.frame++;
    const excited = this.excitement.home > 0 || this.excitement.away > 0;
    if (!excited && this.frame % 2 === 1 && dt > 0) return;

    const t = this.time;
    for (let i = 0; i < this.spectators.length; i++) {
      const sp = this.spectators[i]!;
      const ex = sp.fan === 'neutral' ? Math.max(this.excitement.home, this.excitement.away) * 0.4 : this.excitement[sp.fan];
      const standing = sp.standing || ex > 0.35;
      const sway = Math.sin(t * 1.3 + sp.phase) * 0.03;
      const jump = ex > 0 ? Math.max(0, Math.sin(t * 9 + sp.phase)) * 0.28 * ex : 0;
      const baseY = sp.y + (standing ? 0.32 : 0) + jump;
      this.euler.set(0, sp.yaw, sway);
      this.quaternion.setFromEuler(this.euler);
      this.position.set(sp.x, baseY, sp.z);
      this.matrix.compose(this.position, this.quaternion, this.unit);
      this.bodies.setMatrixAt(i, this.matrix);
      // Arms are implied: heads bob a little higher when celebrating.
      this.position.set(sp.x, baseY + 0.57 + jump * 0.2, sp.z);
      this.matrix.compose(this.position, this.quaternion, this.unit);
      this.heads.setMatrixAt(i, this.matrix);
    }
    this.bodies.instanceMatrix.needsUpdate = true;
    this.heads.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.bodies.geometry.dispose();
    this.heads.geometry.dispose();
    (this.bodies.material as MeshLambertMaterial).dispose();
    (this.heads.material as MeshLambertMaterial).dispose();
    this.bodies.dispose();
    this.heads.dispose();
  }
}
