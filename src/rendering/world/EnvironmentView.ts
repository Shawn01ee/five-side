import { Color, Fog, Group, Mesh, MeshLambertMaterial, PlaneGeometry, type Scene, type Texture } from 'three';
import type { Session } from '../Lighting';
import type { Weather } from '../../config/WeatherConfig';
import { hash2 } from '../../domain/math/SeededRandom';
import type { PitchGeometry } from '../../domain/models/PitchGeometry';
import { GeometryBatch } from './GeometryBatch';

const HOUSE_WALLS = [0xd4cdc1, 0xf2efe6, 0xb5844f, 0xb9b2a8, 0xffd08a] as const;
const HOUSE_ROOFS = [0x9e2524, 0x545150, 0x364766, 0x6e4a2e] as const;
const LEAVES = [0x2f5a2a, 0x5b7f2b, 0x347d33, 0x24502a] as const;

/** Where the haze begins and ends (m from the camera, which stands about 50 m from the play). */
const FOG = { day: { near: 97, far: 177 }, night: { near: 82, far: 157 } } as const;

/**
 * The world around the stadium: paved concourse, grass verges, trees and a small
 * neighbourhood, plus sky colour and distance fog. All static and batched.
 */
export class EnvironmentView {
  readonly group = new Group();
  private readonly disposables: Array<{ dispose(): void }> = [];

  private readonly fog: Fog;

  constructor(
    private readonly scene: Scene,
    pitch: PitchGeometry,
    paving: Texture,
  ) {
    scene.background = new Color(0x8ec3e8);
    this.fog = new Fog(0xbfe0f5, FOG.day.near, FOG.day.far);
    scene.fog = this.fog;

    // Paved concourse under and around the stadium.
    const pavingMaterial = new MeshLambertMaterial({ map: paving });
    const size = 70;
    paving.repeat.set(size / 2.4, size / 2.4);
    const ground = new Mesh(new PlaneGeometry(size, size), pavingMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.02;
    ground.receiveShadow = true;
    this.group.add(ground);

    // Grass verges beyond the concourse.
    const grassMaterial = new MeshLambertMaterial({ color: 0x4f8a3a });
    const grass = new Mesh(new PlaneGeometry(400, 400), grassMaterial);
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.06;
    grass.receiveShadow = true;
    this.group.add(grass);
    this.disposables.push(ground.geometry, pavingMaterial, grass.geometry, grassMaterial);

    const batch = new GeometryBatch(91);
    this.buildTrees(batch, pitch);
    this.buildNeighbourhood(batch, pitch);
    const material = new MeshLambertMaterial({ vertexColors: true });
    const mesh = batch.build(material);
    this.group.add(mesh);
    this.disposables.push(mesh.geometry, material);
  }

  setSession(session: Session, weather: Weather = 'clear'): void {
    const night = session === 'night';
    const rain = weather === 'rain';
    this.scene.background = new Color(night ? 0x0e1b20 : rain ? 0x8b99a2 : 0x8ec3e8);
    this.fog.color.set(night ? 0x0b1619 : rain ? 0xa3afb6 : 0xbfe0f5);
    const { near, far } = night ? FOG.night : FOG.day;
    this.fog.near = near - (rain ? 15 : 0);
    this.fog.far = far - (rain ? 30 : 0);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  private tree(b: GeometryBatch, x: number, z: number, scale: number, i: number): void {
    const trunk = 1.3 * scale;
    b.cylinder(0.14 * scale, trunk, x, trunk / 2, z, 0x6e4a2e, 6);
    const leaf = LEAVES[i % LEAVES.length]!;
    b.cone(1.25 * scale, 2.0 * scale, x, trunk + 0.8 * scale, z, leaf, 7);
    b.cone(0.95 * scale, 1.6 * scale, x, trunk + 1.9 * scale, z, leaf, 7, { jitter: 0.08 });
  }

  private buildTrees(b: GeometryBatch, pitch: PitchGeometry): void {
    const BL = pitch.boardsHalfLength;
    const BW = pitch.boardsHalfWidth;
    let i = 0;
    // Rows behind the main stand, the end stand and around the service area.
    for (let x = -36; x <= 36; x += 4.5) {
      const jitter = (hash2(i, 1, 9) - 0.5) * 2;
      this.tree(b, x + jitter, -(BW + 12.5) - hash2(i, 2, 9) * 3, 0.9 + hash2(i, 3, 9) * 0.6, i);
      i++;
    }
    for (let z = -14; z <= 14; z += 4) {
      this.tree(b, -(BL + 11) - hash2(i, 2, 9) * 3, z + (hash2(i, 1, 9) - 0.5) * 2, 0.9 + hash2(i, 3, 9) * 0.5, i);
      i++;
      this.tree(b, BL + 10 + hash2(i, 2, 9) * 3, z + (hash2(i, 1, 9) - 0.5) * 2, 0.9 + hash2(i, 3, 9) * 0.5, i);
      i++;
    }
    // A few on the near side, well behind the camera's line of sight.
    for (let x = -30; x <= 30; x += 7.5) {
      this.tree(b, x + (hash2(i, 1, 9) - 0.5) * 3, BW + 9 + hash2(i, 2, 9) * 4, 0.8 + hash2(i, 3, 9) * 0.4, i);
      i++;
    }
  }

  private buildNeighbourhood(b: GeometryBatch, pitch: PitchGeometry): void {
    const BW = pitch.boardsHalfWidth;
    let i = 0;
    for (let x = -42; x <= 42; x += 9) {
      const w = 5 + hash2(i, 1, 4) * 3;
      const d = 5 + hash2(i, 2, 4) * 2;
      const h = 3 + Math.floor(hash2(i, 3, 4) * 3) * 2.8;
      const z = -(BW + 22) - hash2(i, 4, 4) * 6;
      const wall = HOUSE_WALLS[i % HOUSE_WALLS.length]!;
      const roof = HOUSE_ROOFS[(i * 3) % HOUSE_ROOFS.length]!;
      b.box(w, h, d, x, h / 2, z, wall);
      // Gabled roof: a four-sided cone squashed along the ridge.
      b.cone(Math.max(w, d) * 0.75, 1.8, x, h + 0.9, z, roof, 4, { rotY: Math.PI / 4 });
      // Windows on the side facing the stadium.
      for (let f = 0; f < Math.floor(h / 2.8); f++) {
        for (let k = -1; k <= 1; k++) b.box(0.9, 0.9, 0.06, x + k * (w / 3.2), 1.6 + f * 2.8, z + d / 2 + 0.03, 0x4a6185, { jitter: 0.1 });
      }
      i++;
    }
  }
}
