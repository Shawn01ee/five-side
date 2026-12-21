import { Group, Mesh, MeshBasicMaterial, RingGeometry, type Camera } from 'three';

const LIFE = 0.28;

/**
 * A short bright ring where the ball hits the woodwork or a keeper's gloves, so a rebound
 * reads at a glance. A few pooled rings face the camera, expand and fade.
 */
export class ImpactBurst {
  readonly group = new Group();
  private readonly rings: Array<{ mesh: Mesh; material: MeshBasicMaterial; age: number; size: number }> = [];
  private next = 0;

  constructor(pool = 4) {
    const geometry = new RingGeometry(0.75, 1, 20);
    for (let i = 0; i < pool; i++) {
      const material = new MeshBasicMaterial({ color: 0xfff4c2, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new Mesh(geometry, material);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.rings.push({ mesh, material, age: LIFE, size: 1 });
    }
  }

  /** A burst at (x, y, z); `strength` 0–1 sets its size, `color` its tint. */
  spawn(x: number, y: number, z: number, strength: number, color = 0xfff4c2): void {
    const r = this.rings[this.next]!;
    this.next = (this.next + 1) % this.rings.length;
    r.mesh.position.set(x, y, z);
    r.material.color.setHex(color);
    r.age = 0;
    r.size = 0.35 + 0.45 * Math.min(1, Math.max(0, strength));
    r.mesh.visible = true;
  }

  update(dt: number, camera: Camera): void {
    for (const r of this.rings) {
      if (r.age >= LIFE) {
        r.mesh.visible = false;
        continue;
      }
      r.age += dt;
      const u = Math.min(1, r.age / LIFE);
      r.mesh.scale.setScalar(r.size * (0.3 + 0.9 * u));
      r.material.opacity = 0.9 * (1 - u);
      r.mesh.quaternion.copy(camera.quaternion);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    (this.rings[0]?.mesh.geometry)?.dispose();
    for (const r of this.rings) r.material.dispose();
  }
}
