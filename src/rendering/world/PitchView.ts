import { Color, Mesh, MeshLambertMaterial, MeshPhongMaterial, PlaneGeometry, type Texture } from 'three';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';

/** The turf inside the advertising boards (pitch plus run-off), textured procedurally. */
export class PitchView {
  readonly mesh: Mesh;
  private readonly material: MeshLambertMaterial;
  /** Soaked turf: darker, with a sheen under the floodlights. */
  private readonly wetMaterial: MeshPhongMaterial;

  constructor(pitch: PitchGeometry, turf: Texture) {
    this.material = new MeshLambertMaterial({ map: turf });
    this.wetMaterial = new MeshPhongMaterial({ map: turf, color: 0xc2cfd2, specular: new Color(0x0d1215), shininess: 60 });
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
    for (const m of [this.material, this.wetMaterial]) {
      m.map = turf;
      m.needsUpdate = true;
    }
    if (old && old !== turf) old.dispose();
  }

  set wet(on: boolean) {
    this.mesh.material = on ? this.wetMaterial : this.material;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.wetMaterial.dispose();
  }
}
