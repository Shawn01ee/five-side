export type RenderModeId = 'pixel' | 'soft' | 'raw';
export type QualityPresetId = 'low' | 'medium' | 'high';

export interface PixelStyle {
  /** Art-pixel size in CSS pixels (multiplied by devicePixelRatio, then rounded). */
  readonly pixelSize: number;
  readonly paletteStrength: number;
  readonly outlineStrength: number;
}

export interface GraphicsSettings {
  renderMode: RenderModeId;
  pixelSize: number;
  paletteStrength: number;
  outlineStrength: number;
  dithering: boolean;
  lightnessWeight: number;
  quality: QualityPresetId;
  /** Sound effects volume, 0–1. */
  volume: number;
  /** Camera shake on hard shots, posts and goals. */
  screenShake: boolean;
}

export const RenderModes: Record<RenderModeId, { label: string; style: PixelStyle | null }> = {
  pixel: { label: 'Pixel Broadcast', style: { pixelSize: 2, paletteStrength: 1, outlineStrength: 0.6 } },
  soft: { label: 'Soft Pixel', style: { pixelSize: 1.5, paletteStrength: 0.5, outlineStrength: 0.3 } },
  raw: { label: 'Raw 3D', style: null },
};

export const QualityPresets: Record<
  QualityPresetId,
  { label: string; shadowMapSize: number; crowdDensity: number; maxInternalHeight: number }
> = {
  low: { label: 'Low', shadowMapSize: 1024, crowdDensity: 0.45, maxInternalHeight: 480 },
  medium: { label: 'Medium', shadowMapSize: 2048, crowdDensity: 0.8, maxInternalHeight: 640 },
  high: { label: 'High', shadowMapSize: 4096, crowdDensity: 1, maxInternalHeight: 800 },
};

export const defaultGraphicsSettings = (): GraphicsSettings => ({
  renderMode: 'pixel',
  pixelSize: 2,
  paletteStrength: 1,
  outlineStrength: 0.6,
  dithering: false,
  lightnessWeight: 1.6,
  quality: 'high',
  volume: 0.7,
  screenShake: true,
});

export const GraphicsLimits = {
  pixelSizeMin: 1,
  pixelSizeMax: 4,
  /** Internal render height is never pushed below this (keeps the ball readable). */
  minInternalHeight: 240,
} as const;
