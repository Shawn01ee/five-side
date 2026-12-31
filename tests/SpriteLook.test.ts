import { Color, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CameraConfig } from '../src/config/CameraConfig';
import { SPRITE_POSES } from '../src/config/GraphicsConfig';
import { createMatchSnapshot, copyMatchSnapshot } from '../src/domain/models/MatchSnapshot';
import { BroadcastCamera } from '../src/rendering/BroadcastCamera';
import { PlayerView } from '../src/rendering/views/PlayerView';
import { RigMaterialCache } from '../src/rendering/views/PlayerRig';
import { tonesOf } from '../src/rendering/views/ToneMaterial';

const hue = (c: Color): number => c.getHSL({ h: 0, s: 0, l: 0 }).h * 360;
const apart = (a: number, b: number): number => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

describe('Players drawn like sprites', () => {
  it('a kit in the shade stays its own colour: darker, never brown or grey', () => {
    for (const hex of [0xd23b33, 0x2a5bd7, 0xe8c547, 0x3fbf7f, 0xf1c7a5, 0x8d5a3b]) {
      const base = new Color(hex);
      const { shade, light } = tonesOf(hex);
      const bright = (c: Color): number => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      expect(bright(shade)).toBeLessThan(bright(base) * 0.75);
      expect(bright(light)).toBeGreaterThan(bright(base));
      expect(apart(hue(shade), hue(base)), hex.toString(16)).toBeLessThan(18);
    }
  });

  it('nobody leans out of the picture: a man at its edge stands nearly upright', () => {
    const camera = new BroadcastCamera();
    camera.setAspect(16 / 9);
    camera.snap({ ballX: 0, ballY: 0, ballZ: 0, ballVX: 0, ballVZ: 0, playerX: null, playerZ: null });
    camera.camera.updateMatrixWorld();
    const at = (y: number): Vector3 => new Vector3(CameraConfig.presets.classic.framingWidth / 2 - 1, y, 0).project(camera.camera);
    const [foot, head] = [at(0), at(1.8)];
    const lean = Math.atan2(Math.abs(head.x - foot.x) * (16 / 9), head.y - foot.y) * (180 / Math.PI);
    expect(lean).toBeLessThan(11);
  });

  it('with sprite motion a pose is held, while the player himself moves on', () => {
    const view = new PlayerView(1, { height: 1.8, skin: 1, hair: 1, hairStyle: 0, jersey: 1, sleeve: 1, shorts: 1, socks: 1, boots: 1, longSleeves: false, numberTexture: null }, new RigMaterialCache(), 1);
    const [a, b] = [createMatchSnapshot(10), createMatchSnapshot(10)];
    const run = (poses: number): { poses: number; places: number } => {
      const thighs = new Set<number>();
      const places = new Set<number>();
      for (let i = 0; i < 60; i++) {
        copyMatchSnapshot(b, a);
        const p = b.players[1]! as { -readonly [K in keyof (typeof b.players)[number]]: (typeof b.players)[number][K] };
        Object.assign(p, { id: 1, x: p.x + 6 / 60, vx: 6, speed: 6, facing: 0, action: 'none' });
        view.update(a, b, 1, 1 / 60, undefined, poses);
        thighs.add(view.rig.thighs[0].quaternion.z);
        places.add(view.rig.root.position.x);
      }
      return { poses: thighs.size, places: places.size };
    };
    const sprite = run(SPRITE_POSES);
    expect(sprite.poses).toBeGreaterThan(8);
    expect(sprite.poses).toBeLessThanOrEqual(SPRITE_POSES + 3);
    expect(sprite.places).toBeGreaterThan(55);
    expect(run(0).poses).toBeGreaterThan(50);
  });
});
