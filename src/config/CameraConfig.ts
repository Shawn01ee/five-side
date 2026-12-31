import { tr } from '../i18n/Language';
export type CameraPresetId = 'classic' | 'retro' | 'high' | 'tactical';

export interface CameraPreset {
  readonly id: CameraPresetId;
  readonly label: string;
  /** Camera pitch above the horizon. */
  readonly elevationDeg: number;
  /** Rotation of the camera around the focus point; 0 = pure sideline view. */
  readonly yawDeg: number;
  readonly fovDeg: number;
  /** Metres of pitch that should fit horizontally across the screen at the focus point. */
  readonly framingWidth: number;
  /** Clamp on the focus point so the camera never wanders far beyond the pitch. */
  readonly focusLimitX: number;
  readonly focusLimitZ: number;
  /** Additional framing offset toward the far touchline (keeps the near side readable). */
  readonly focusOffsetZ: number;
}

/**
 * All of them look through a long lens from far away: players at the edge of the picture stand upright
 * instead of leaning out of it, and near and far ones are about the same size, as in a drawn sports game.
 */
export const CameraConfig = {
  presets: {
    classic: {
      id: 'classic',
      label: tr('중계 (기본)', 'Broadcast (default)'),
      elevationDeg: 34,
      yawDeg: 0,
      fovDeg: 18,
      framingWidth: 28,
      focusLimitX: 10.5,
      focusLimitZ: 3.2,
      focusOffsetZ: 0,
    },
    retro: {
      id: 'retro',
      label: tr('레트로 사선', 'Retro diagonal'),
      elevationDeg: 40,
      yawDeg: -27,
      fovDeg: 18,
      framingWidth: 25,
      focusLimitX: 11,
      focusLimitZ: 3.5,
      focusOffsetZ: -0.4,
    },
    // High and a little to the side: the whole width of the pitch, small crisp players
    // (paired with the Wide Classic look).
    high: {
      id: 'high',
      label: tr('하이 와이드', 'High wide'),
      elevationDeg: 47,
      yawDeg: -12,
      fovDeg: 17,
      framingWidth: 34,
      focusLimitX: 9.5,
      focusLimitZ: 3,
      focusOffsetZ: -0.3,
    },
    tactical: {
      id: 'tactical',
      label: tr('전술 와이드', 'Tactical wide'),
      elevationDeg: 56,
      yawDeg: 0,
      fovDeg: 22,
      framingWidth: 44,
      focusLimitX: 4,
      focusLimitZ: 1.5,
      focusOffsetZ: -0.4,
    },
  } satisfies Record<CameraPresetId, CameraPreset>,
  order: ['classic', 'retro', 'high', 'tactical'] as const satisfies readonly CameraPresetId[],
  ballWeight: 0.65,
  playerWeight: 0.35,
  /** Seconds of ball velocity used to predict where play is heading. */
  lookAheadTime: 0.32,
  maxLookAhead: 5,
  sharpnessX: 3.0,
  sharpnessZ: 2.2,
  zoomSharpness: 1.6,
  presetBlendSharpness: 3.5,
  /** Controlled player must stay within this fraction of the half-screen width. */
  playerVisibleFraction: 0.78,
  minDistance: 12,
  maxDistance: 120,
  /** Minimum clearance between the camera and stadium geometry below it. */
  clearance: 2.5,
} as const;
