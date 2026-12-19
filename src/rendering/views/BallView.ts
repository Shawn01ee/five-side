import {
  BufferAttribute,
  CircleGeometry,
  Color,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { hash2 } from '../../domain/math/SeededRandom';
import { lerp } from '../../domain/math/Vec';
import type { MatchSnapshot } from '../../domain/models/MatchSnapshot';

/**
 * The ball: a faceted sphere with a classic patch pattern, rolled visually from its
 * interpolated motion, plus a soft blob shadow that keeps its height readable once
 * pixelated.
 */
export class BallView {
  readonly group = new Group();
  readonly rendered = new Vector3();
  private readonly ball: Mesh;
  private readonly blob: Mesh;
  private readonly blobMaterial: MeshBasicMaterial;
  private readonly material: MeshLambertMaterial;
  private readonly last = new Vector3(Number.NaN, 0, 0);
  private readonly axis = new Vector3();
  private readonly spin = new Quaternion();
  private readonly radius: number;

  constructor(radius: number) {
    this.radius = radius;
    const geometry = new IcosahedronGeometry(radius, 1);
    const colors = new Float32Array(geometry.getAttribute('position').count * 3);
    const white = new Color(0xf2efe6);
    const dark = new Color(0x1c1d22);
    for (let face = 0; face < colors.length / 9; face++) {
      const c = hash2(face, 1, 77) < 0.28 ? dark : white;
      for (let v = 0; v < 3; v++) colors.set([c.r, c.g, c.b], face * 9 + v * 3);
    }
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    this.material = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.ball = new Mesh(geometry, this.material);
    this.ball.castShadow = true;
    this.group.add(this.ball);

    this.blobMaterial = new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false });
    this.blob = new Mesh(new CircleGeometry(radius * 1.3, 12), this.blobMaterial);
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.012;
    this.blob.renderOrder = 1;
    this.group.add(this.blob);
  }

  update(prev: MatchSnapshot, curr: MatchSnapshot, alpha: number): void {
    const a = prev.ball;
    const b = curr.ball;
    const jump = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 3;
    const t = jump ? 1 : alpha;
    this.rendered.set(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t));
    this.ball.position.copy(this.rendered);

    // Roll from the distance travelled this frame (axis ⟂ motion, angle = d / r).
    if (!Number.isNaN(this.last.x) && !jump) {
      const dx = this.rendered.x - this.last.x;
      const dz = this.rendered.z - this.last.z;
      const d = Math.hypot(dx, dz);
      if (d > 1e-5) {
        this.axis.set(dz / d, 0, -dx / d);
        this.spin.setFromAxisAngle(this.axis, d / this.radius);
        this.ball.quaternion.premultiply(this.spin);
      }
    }
    this.last.copy(this.rendered);

    const height = Math.max(0, this.rendered.y - this.radius);
    this.blob.position.x = this.rendered.x;
    this.blob.position.z = this.rendered.z;
    const s = 1 + height * 0.35;
    this.blob.scale.set(s, s, s);
    this.blobMaterial.opacity = 0.32 / (1 + height * 0.8);
  }

  dispose(): void {
    this.ball.geometry.dispose();
    this.blob.geometry.dispose();
    this.material.dispose();
    this.blobMaterial.dispose();
  }
}
