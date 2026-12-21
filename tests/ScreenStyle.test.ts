import { describe, expect, it } from 'vitest';
import { CameraConfig } from '../src/config/CameraConfig';
import { defaultGraphicsSettings, RenderModes, ScreenStyles, type RenderModeId } from '../src/config/GraphicsConfig';
import { modeFactors } from '../src/rendering/PixelRenderPipeline';

const factors = (renderMode: RenderModeId) => modeFactors({ ...defaultGraphicsSettings(), renderMode });

describe('Screen styles', () => {
  it('render modes scale the pixel settings relative to Pixel Broadcast (Soft Pixel exactly as before)', () => {
    expect(factors('pixel')).toEqual({ pixel: 1, palette: 1, outline: 1 });
    expect(factors('soft')).toEqual({ pixel: 0.75, palette: 0.5, outline: 0.5 });
    expect(factors('raw')).toEqual({ pixel: 1, palette: 1, outline: 1 });
    const c = factors('classic');
    expect(c.pixel).toBeLessThan(factors('soft').pixel); // finer than Soft Pixel
    expect(c.palette).toBeLessThan(1);
    expect(c.outline).toBeLessThan(1);
  });

  it('Wide Classic is its own pitch (mowed grass) and camera; the default look is unchanged', () => {
    expect(RenderModes.classic.pitch).toBe('mowed');
    expect(RenderModes.pixel.pitch).toBe('turf');
    expect(defaultGraphicsSettings().renderMode).toBe('pixel');
    expect(ScreenStyles.broadcast).toMatchObject({ renderMode: 'pixel', camera: 'classic' });
    expect(ScreenStyles.wideClassic).toMatchObject({ renderMode: 'classic', camera: 'high' });
    for (const style of Object.values(ScreenStyles)) {
      expect(RenderModes[style.renderMode]).toBeDefined();
      expect(CameraConfig.presets[style.camera]).toBeDefined();
    }
    const high = CameraConfig.presets.high;
    expect(high.elevationDeg).toBeGreaterThan(CameraConfig.presets.classic.elevationDeg);
    expect(high.framingWidth).toBeGreaterThan(CameraConfig.presets.classic.framingWidth);
  });
});
