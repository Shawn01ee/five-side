import { DoubleSide, Group, Mesh, MeshLambertMaterial, PlaneGeometry, type BufferAttribute, type Texture } from 'three';
import { PhysicsConfig } from '../../config/PhysicsConfig';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import { GeometryBatch } from './GeometryBatch';

interface Ripple {
  amplitude: number;
  age: number;
  y: number;
  z: number;
}

/** Metres per net mesh cell. */
const NET_CELL = 0.12;

/**
 * Both goals. Posts, crossbar and net panels use exactly the dimensions the physics
 * collides with (PitchGeometry + post radius). The back net bulges briefly when the
 * ball hits it.
 */
export class GoalView {
  readonly group = new Group();
  private readonly frameMaterial = new MeshLambertMaterial({ vertexColors: true });
  private readonly netMaterial: MeshLambertMaterial;
  private readonly backNets = new Map<1 | -1, { mesh: Mesh; base: Float32Array; ripple: Ripple }>();
  private readonly behind = new Map<1 | -1, readonly Mesh[]>();
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(
    private readonly pitch: PitchGeometry,
    netTexture: Texture,
  ) {
    this.netMaterial = new MeshLambertMaterial({ map: netTexture, alphaTest: 0.5, side: DoubleSide });
    const batch = new GeometryBatch(55);
    for (const sign of [1, -1] as const) this.buildFrame(batch, sign);
    const frame = batch.build(this.frameMaterial);
    this.group.add(frame);
    this.disposables.push(frame.geometry, this.frameMaterial, this.netMaterial);
    for (const sign of [1, -1] as const) this.buildNet(sign);
  }

  /** Ball struck the net: start a ripple at that point. */
  impact(goalSign: 1 | -1, y: number, z: number, speed: number): void {
    const net = this.backNets.get(goalSign);
    if (!net) return;
    net.ripple.amplitude = Math.min(0.32, speed * 0.022);
    net.ripple.age = 0;
    net.ripple.y = y;
    // The back panel's local x axis is mirrored world z (see buildNet).
    net.ripple.z = goalSign === 1 ? -z : z;
  }

  /** Seen from behind the goal, the net at its back and on top would hide the taker: that goal is drawn without them. */
  openNet(sign: 1 | -1 | null): void {
    for (const [s, panels] of this.behind) for (const p of panels) p.visible = s !== sign;
  }

  update(dt: number): void {
    for (const net of this.backNets.values()) {
      const r = net.ripple;
      if (r.amplitude <= 0) continue;
      r.age += dt;
      const envelope = r.amplitude * Math.exp(-r.age * 3.2);
      const pos = net.mesh.geometry.getAttribute('position') as BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        // Local plane coords: x → world z, y → world height.
        const lz = net.base[i * 3]!;
        const ly = net.base[i * 3 + 1]!;
        const wy = ly + this.pitch.goalHeight / 2;
        const d2 = (lz - r.z) ** 2 + (wy - r.y) ** 2;
        const edge = Math.min(1, (this.pitch.goalHalfWidth - Math.abs(lz)) * 2) * Math.min(1, wy * 2, (this.pitch.goalHeight - wy) * 2);
        const bulge = envelope * Math.exp(-d2 / 0.5) * Math.cos(r.age * 12) * Math.max(0, edge);
        pos.setZ(i, net.base[i * 3 + 2]! + bulge);
      }
      pos.needsUpdate = true;
      if (envelope < 0.002) {
        r.amplitude = 0;
        for (let i = 0; i < pos.count; i++) pos.setZ(i, net.base[i * 3 + 2]!);
        pos.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  private buildFrame(b: GeometryBatch, sign: 1 | -1): void {
    const { halfLength: L, goalHalfWidth: gw, goalHeight: gh, goalDepth: depth } = this.pitch;
    const r = PhysicsConfig.goal.postRadius;
    const x = sign * (L + r);
    const white = 0xf2efe6;
    for (const sz of [-1, 1]) b.cylinder(r, gh + r, x, (gh + r) / 2, sz * (gw + r), white, 10, { jitter: 0 });
    b.cylinder(r, 2 * (gw + 2 * r), x, gh + r, 0, white, 10, { rotX: Math.PI / 2, jitter: 0 });
    // Rear support frame: top arms, back uprights and ground bars.
    const back = sign * (L + depth);
    const mid = sign * (L + depth / 2);
    const grey = 0x9e9890;
    for (const sz of [-1, 1]) {
      b.box(depth, 0.035, 0.035, mid, gh, sz * gw, grey, { jitter: 0 });
      b.box(0.035, gh, 0.035, back, gh / 2, sz * gw, grey, { jitter: 0 });
      b.box(depth, 0.035, 0.035, mid, 0.02, sz * gw, grey, { jitter: 0 });
    }
    b.box(0.035, 0.035, gw * 2, back, gh, 0, grey, { jitter: 0 });
    b.box(0.035, 0.035, gw * 2, back, 0.02, 0, grey, { jitter: 0 });
  }

  private buildNet(sign: 1 | -1): void {
    const { halfLength: L, goalHalfWidth: gw, goalHeight: gh, goalDepth: depth } = this.pitch;
    const panel = (w: number, h: number, segW = 1, segH = 1): PlaneGeometry => {
      const g = new PlaneGeometry(w, h, segW, segH);
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / (NET_CELL * 8), (uv.getY(i) * h) / (NET_CELL * 8));
      this.disposables.push(g);
      return g;
    };

    // Back panel (deformable). Rotated so local +Z points outward, away from the pitch;
    // local x is then -world z for the +X goal and +world z for the -X goal.
    const backGeometry = panel(gw * 2, gh, 14, 9);
    const back = new Mesh(backGeometry, this.netMaterial);
    back.position.set(sign * (L + depth), gh / 2, 0);
    back.rotation.y = sign === 1 ? Math.PI / 2 : -Math.PI / 2;
    this.group.add(back);
    const base = Float32Array.from(backGeometry.getAttribute('position').array as ArrayLike<number>);
    this.backNets.set(sign, { mesh: back, base, ripple: { amplitude: 0, age: 0, y: 0, z: 0 } });

    for (const sz of [-1, 1]) {
      const side = new Mesh(panel(depth, gh), this.netMaterial);
      side.position.set(sign * (L + depth / 2), gh / 2, sz * gw);
      this.group.add(side);
    }
    const top = new Mesh(panel(depth, gw * 2), this.netMaterial);
    top.rotation.x = -Math.PI / 2;
    top.position.set(sign * (L + depth / 2), gh, 0);
    this.group.add(top);
    this.behind.set(sign, [back, top]);
  }
}
