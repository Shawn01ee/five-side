import { tr } from '../i18n/Language';
export type RenderModeId = 'pixel' | 'soft' | 'classic' | 'raw';
/** Turf look: synthetic futsal turf in stripes, or grass mowed in a checkerboard. */
export type PitchStyle = 'turf' | 'mowed';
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
  /** Volume of everything, 0–1. */
  volume: number;
  /** The crowd's share of it, 0–1. */
  crowdVolume: number;
  /** Camera shake on hard shots, posts and goals. */
  screenShake: boolean;
  /** Show the goal again (slow motion on the shot) before the restart; skippable. */
  goalReplay: boolean;
  /** Players move from pose to pose, like drawn sprites, instead of smoothly. */
  spriteMotion: boolean;
}

/**
 * Render modes. A pixel mode's style is relative to Pixel Broadcast: the user's pixel
 * size, palette and outline settings are scaled by style / pixel style.
 */
export const RenderModes: Record<RenderModeId, { label: string; style: PixelStyle | null; pitch: PitchStyle }> = {
  pixel: { label: 'Pixel Broadcast', style: { pixelSize: 2, paletteStrength: 1, outlineStrength: 0.6 }, pitch: 'turf' },
  soft: { label: 'Soft Pixel', style: { pixelSize: 1.5, paletteStrength: 0.5, outlineStrength: 0.3 }, pitch: 'turf' },
  // Finer pixels, a light palette pull and outline, on mowed grass: small crisp players on a big pitch.
  classic: { label: 'Wide Classic', style: { pixelSize: 1.25, paletteStrength: 0.35, outlineStrength: 0.25 }, pitch: 'mowed' },
  raw: { label: 'Raw 3D', style: null, pitch: 'turf' },
};

/** The look choice on the settings screen: a render mode with the camera that suits it. */
export const ScreenStyles = {
  broadcast: { label: tr('픽셀 중계 (기본)', 'Pixel (default)'), renderMode: 'pixel', camera: 'classic' },
  wideClassic: { label: tr('와이드 클래식', 'Wide Classic'), renderMode: 'classic', camera: 'high' },
} as const satisfies Record<string, { label: string; renderMode: RenderModeId; camera: string }>;
export type ScreenStyleId = keyof typeof ScreenStyles;

export const QualityPresets: Record<
  QualityPresetId,
  { label: string; shadowMapSize: number; crowdDensity: number; maxInternalHeight: number }
> = {
  low: { label: tr('낮음 (가벼움)', 'Low (light)'), shadowMapSize: 1024, crowdDensity: 0.45, maxInternalHeight: 480 },
  medium: { label: tr('보통', 'Medium'), shadowMapSize: 2048, crowdDensity: 0.8, maxInternalHeight: 640 },
  high: { label: tr('높음', 'High'), shadowMapSize: 4096, crowdDensity: 1, maxInternalHeight: 800 },
};

/** Phones and tablets start on the light preset (smaller shadow map, thinner crowd, lower internal resolution). */
export const defaultGraphicsSettings = (touchDevice = false): GraphicsSettings => ({
  renderMode: 'pixel',
  pixelSize: 2,
  paletteStrength: 1,
  outlineStrength: 0.6,
  dithering: false,
  lightnessWeight: 1.6,
  quality: touchDevice ? 'low' : 'high',
  volume: 0.7,
  crowdVolume: 0.8,
  screenShake: true,
  goalReplay: true,
  spriteMotion: false,
});

/** Poses a second when the players move like sprites. */
export const SPRITE_POSES = 12;

export const GraphicsLimits = {
  pixelSizeMin: 1,
  pixelSizeMax: 4,
  /** Internal render height is never pushed below this (keeps the ball readable). */
  minInternalHeight: 240,
} as const;
