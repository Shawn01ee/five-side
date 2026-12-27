import { Color, DirectionalLight, HemisphereLight, SpotLight, type Scene } from 'three';
import { QualityPresets, type QualityPresetId } from '../config/GraphicsConfig';
import type { PitchGeometry } from '../domain/models/PitchGeometry';
import type { Weather } from '../config/WeatherConfig';

export type Session = 'day' | 'night';

interface SessionLook {
  readonly sun: number;
  readonly sunIntensity: number;
  readonly sunPosition: readonly [number, number, number];
  readonly sky: number;
  readonly ground: number;
  readonly fill: number;
  readonly floods: number;
}

const LOOKS: Readonly<Record<Session, SessionLook>> = {
  // Sunny afternoon: a warm sun behind the near-left, shadows toward the far stand.
  day: { sun: 0xfff0d6, sunIntensity: 2.6, sunPosition: [-22, 34, 26], sky: 0xd6ecff, ground: 0x5d6b3c, fill: 1.25, floods: 0 },
  // Floodlit night: four towers light the pitch, a cool moon and a dark teal sky do the rest.
  night: { sun: 0x9fb4ff, sunIntensity: 0.28, sunPosition: [18, 40, -14], sky: 0x2c4660, ground: 0x0b1416, fill: 0.55, floods: 520 },
};

/** Under rain clouds: no crisp sun by day, slightly dimmed floodlights through the rain by night. */
const RAIN_LOOKS: Readonly<Record<Session, SessionLook>> = {
  day: { sun: 0xf0f2f2, sunIntensity: 1.6, sunPosition: [-14, 30, 28], sky: 0xe6eaec, ground: 0x7a8072, fill: 2.3, floods: 0 },
  night: { ...LOOKS.night, sunIntensity: 0.2, fill: 0.6, floods: 460 },
};

/**
 * Session lighting after the Yard Box recipe: a directional key with crisp shadows plus a
 * hemisphere fill; at night the key becomes moonlight and four floodlight spots (no
 * shadow maps, so they stay cheap) light the pitch from the corner towers.
 */
export class Lighting {
  readonly sun: DirectionalLight;
  readonly fill: HemisphereLight;
  private readonly floods: SpotLight[] = [];
  private session: Session = 'day';

  constructor(scene: Scene, quality: QualityPresetId, pitch: PitchGeometry) {
    this.fill = new HemisphereLight(0xd6ecff, 0x5d6b3c, 1.25);
    scene.add(this.fill);

    this.sun = new DirectionalLight(0xfff0d6, 2.6);
    this.sun.target.position.set(0, 0, 0);
    this.sun.castShadow = true;
    const cam = this.sun.shadow.camera;
    cam.left = -34;
    cam.right = 34;
    cam.top = 30;
    cam.bottom = -30;
    cam.near = 5;
    cam.far = 110;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.025;
    this.setQuality(quality);
    scene.add(this.sun, this.sun.target);

    const x = pitch.boardsHalfLength + 3.2;
    const z = pitch.boardsHalfWidth + 3.4;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const spot = new SpotLight(0xfff6e0, 0, 0, 0.62, 0.65, 1.6);
        spot.position.set(sx * x, 16.4, sz * z);
        // Each tower covers the far half of the pitch diagonally opposite it.
        spot.target.position.set(-sx * 6, 0, -sz * 3);
        spot.visible = false;
        scene.add(spot, spot.target);
        this.floods.push(spot);
      }
    }
    this.setSession('day');
  }

  get current(): Session {
    return this.session;
  }

  setSession(session: Session, weather: Weather = 'clear'): void {
    this.session = session;
    const look = (weather === 'rain' ? RAIN_LOOKS : LOOKS)[session];
    this.sun.color.set(look.sun);
    this.sun.intensity = look.sunIntensity;
    this.sun.position.set(...look.sunPosition);
    this.fill.color = new Color(look.sky);
    this.fill.groundColor = new Color(look.ground);
    this.fill.intensity = look.fill;
    for (const f of this.floods) {
      f.intensity = look.floods;
      f.visible = look.floods > 0;
    }
  }

  setQuality(quality: QualityPresetId): void {
    const size = QualityPresets[quality].shadowMapSize;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }
}
