import {
  BoxGeometry,
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../domain/math/SeededRandom';

export interface PartOptions {
  readonly rotX?: number;
  readonly rotY?: number;
  readonly rotZ?: number;
  /** Random brightness variation per part (handcrafted look). */
  readonly jitter?: number;
}

/**
 * Collects many small vertex-coloured primitives and merges them into one mesh, so a
 * whole stand or neighbourhood costs a single draw call. Static scenery only.
 */
export class GeometryBatch {
  private readonly parts: BufferGeometry[] = [];
  private readonly matrix = new Matrix4();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler();
  private readonly position = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private readonly color = new Color();
  private counter = 0;

  constructor(private readonly seed = 1) {}

  get size(): number {
    return this.parts.length;
  }

  box(w: number, h: number, d: number, x: number, y: number, z: number, hex: number, options: PartOptions = {}): this {
    return this.add(new BoxGeometry(w, h, d), x, y, z, hex, options);
  }

  cylinder(radius: number, height: number, x: number, y: number, z: number, hex: number, segments = 8, options: PartOptions = {}): this {
    return this.add(new CylinderGeometry(radius, radius, height, segments), x, y, z, hex, options);
  }

  cone(radius: number, height: number, x: number, y: number, z: number, hex: number, segments = 6, options: PartOptions = {}): this {
    return this.add(new ConeGeometry(radius, height, segments), x, y, z, hex, options);
  }

  add(geometry: BufferGeometry, x: number, y: number, z: number, hex: number, options: PartOptions = {}): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    if (g.hasAttribute('uv')) g.deleteAttribute('uv');
    this.euler.set(options.rotX ?? 0, options.rotY ?? 0, options.rotZ ?? 0);
    this.quaternion.setFromEuler(this.euler);
    this.position.set(x, y, z);
    this.matrix.compose(this.position, this.quaternion, this.scale);
    g.applyMatrix4(this.matrix);

    this.color.setHex(hex);
    const jitter = options.jitter ?? 0.04;
    if (jitter > 0) this.color.multiplyScalar(1 - jitter + 2 * jitter * hash2(this.counter++, 17, this.seed));
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = this.color.r;
      colors[i * 3 + 1] = this.color.g;
      colors[i * 3 + 2] = this.color.b;
    }
    g.setAttribute('color', new BufferAttribute(colors, 3));
    this.parts.push(g);
    return this;
  }

  /** Merges everything collected so far into one mesh and clears the batch. */
  build(material: Material, castShadow = true, receiveShadow = true): Mesh {
    const merged = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    if (!merged) throw new Error('GeometryBatch: nothing to merge');
    merged.computeBoundingSphere();
    const mesh = new Mesh(merged, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    return mesh;
  }
}
