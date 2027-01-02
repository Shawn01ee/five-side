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

export const CameraConfig = {
  presets: {
    classic: {
      id: 'classic',
      label: tr('중계 (기본)', 'Broadcast (default)'),
      elevationDeg: 34,
      yawDeg: 0,
      fovDeg: 38,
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
      fovDeg: 36,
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
      fovDeg: 32,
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
      fovDeg: 40,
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
  /**
   * It is a man with a camera and not a magnet: he starts to turn and comes to rest gently, and is this
   * long (s) behind a ball that changes its mind. First he takes in where it goes (`notice`, 1/s).
   */
  notice: 14,
  followX: 0.3,
  followZ: 0.4,
  zoomSharpness: 1.6,
  presetBlendSharpness: 3.5,
  /** Controlled player must stay within this fraction of the half-screen width. */
  playerVisibleFraction: 0.78,
  minDistance: 12,
  maxDistance: 70,
  /** Minimum clearance between the camera and stadium geometry below it. */
  clearance: 2.5,
} as const;
