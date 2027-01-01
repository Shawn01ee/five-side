import { GameplayConfig } from '../../config/GameplayConfig';
import { CircleGeometry, Group, Mesh, MeshBasicMaterial, RingGeometry, Shape, ShapeGeometry } from 'three';

/**
 * The marker on the ground under the player the user controls: a dark translucent disc
 * with a bright rim and a notch pointing the way the player faces. Drawn in the 3D world
 * so it sits in perspective on the turf.
 */
export class ControlRing {
  readonly group = new Group();
  private readonly materials: MeshBasicMaterial[] = [];

  constructor(radius: number = GameplayConfig.dribble.reach, style: { rim?: number; discOpacity?: number; notch?: boolean } = {}) {
    const disc = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: style.discOpacity ?? 0.32, depthWrite: false });
    const rim = new MeshBasicMaterial({ color: style.rim ?? 0xf4f3ec, transparent: true, opacity: 0.95, depthWrite: false });
    const notch = new MeshBasicMaterial({ color: 0x45e3d4, depthWrite: false, visible: style.notch ?? true });
    this.materials.push(disc, rim, notch);

    const d = new Mesh(new CircleGeometry(radius, 28), disc);
    const r = new Mesh(new RingGeometry(radius - 0.07, radius, 28), rim);
    const tri = new Shape();
    tri.moveTo(radius + 0.28, 0);
    tri.lineTo(radius + 0.02, 0.2);
    tri.lineTo(radius + 0.02, -0.2);
    tri.closePath();
    const n = new Mesh(new ShapeGeometry(tri), notch);
    for (const m of [d, r, n]) {
      // Lay flat; local +X becomes world +X, local +Y becomes world -Z.
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 2;
      this.group.add(m);
    }
    this.group.position.y = 0.015;
    this.group.visible = false;
  }

  update(x: number, z: number, facing: number, visible: boolean): void {
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.x = x;
    this.group.position.z = z;
    this.group.rotation.y = -facing;
  }

  dispose(): void {
    for (const m of this.materials) m.dispose();
    this.group.traverse((o) => {
      if (o instanceof Mesh) o.geometry.dispose();
    });
  }
}
