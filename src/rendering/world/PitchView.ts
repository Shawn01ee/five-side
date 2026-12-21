import { Mesh, MeshLambertMaterial, PlaneGeometry, type Texture } from 'three';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';

/** The turf inside the advertising boards (pitch plus run-off), textured procedurally. */
export class PitchView {
  readonly mesh: Mesh;
  private readonly material: MeshLambertMaterial;

  constructor(pitch: PitchGeometry, turf: Texture) {
    this.material = new MeshLambertMaterial({ map: turf });
    const geometry = new PlaneGeometry(pitch.boardsHalfLength * 2, pitch.boardsHalfWidth * 2);
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.receiveShadow = true;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.updateMatrix();
  }

  /** Swaps the playing surface (the old texture is released). */
  setSurface(turf: Texture): void {
    const old = this.material.map;
    this.material.map = turf;
    this.material.needsUpdate = true;
    if (old && old !== turf) old.dispose();
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
