import { Group, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry } from 'three';

/**
 * Where a ball in the air will come down: an orange ring with a cross on the turf that
 * tightens as the ball drops (for timing headers, volleys and chest control). Orange so it
 * never reads as the white control ring or the yellow pass-target ring it often overlaps.
 * Read-only: drawn from the snapshot's landing prediction.
 */
export class LandingMarker {
  readonly group = new Group();
  private readonly ringMaterial = new MeshBasicMaterial({ color: 0xff9a3c, transparent: true, opacity: 0.8, depthWrite: false });
  private readonly dotMaterial = new MeshBasicMaterial({ color: 0xff9a3c, transparent: true, opacity: 0.7, depthWrite: false });
  private readonly ring: Mesh;

  constructor() {
    this.ring = new Mesh(new RingGeometry(0.4, 0.5, 28), this.ringMaterial);
    const crossA = new Mesh(new PlaneGeometry(0.5, 0.07), this.dotMaterial);
    const crossB = new Mesh(new PlaneGeometry(0.07, 0.5), this.dotMaterial);
    for (const m of [this.ring, crossA, crossB]) {
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 2;
      this.group.add(m);
    }
    this.group.position.y = 0.02;
    this.group.visible = false;
  }

  /** `t`: seconds until it lands. The ring closes in from about 1.5x to 0.7x as it comes down. */
  update(x: number, z: number, t: number, visible: boolean): void {
    this.group.visible = visible;
    if (!visible) return;
    this.group.position.x = x;
    this.group.position.z = z;
    this.ring.scale.setScalar(landingRingScale(t));
    this.ringMaterial.opacity = 0.45 + 0.35 * (1 - Math.min(1, t));
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const child of this.group.children) (child as Mesh).geometry.dispose();
    this.ringMaterial.dispose();
    this.dotMaterial.dispose();
  }
}

/** Ring scale for a ball `t` seconds from landing (1.5 far off → 0.7 at touchdown). */
export const landingRingScale = (t: number): number => 0.7 + 0.8 * Math.min(1, Math.max(0, t) / 1.2);
