import type { AttackDirection, PlayerRole } from './Types';
import { tr } from '../../i18n/Language';

/**
 * Formation coordinates are team-relative and normalised:
 *  - x: -1 = own goal line, +1 = opponent goal line
 *  - z: -1 = the team's left touchline, +1 = its right touchline
 */
export interface FormationSlot {
  readonly role: PlayerRole;
  readonly attack: { readonly x: number; readonly z: number };
  readonly defend: { readonly x: number; readonly z: number };
  readonly kickOff: { readonly x: number; readonly z: number };
}

/** How a formation defends and attacks, beyond where its players stand. */
export interface FormationStyle {
  /** Defensive block: where the team waits and from where it presses. */
  readonly block: 'high' | 'mid' | 'low';
  /** Players who hunt the ball right after losing it. */
  readonly counterPressers: 1 | 2;
  /** Seconds between forward runs in a settled attack (rotation-heavy shapes run more). */
  readonly runEvery: number;
  /** The pivot pins the opponents' last line (false: he rotates with the others). */
  readonly pivotTarget: boolean;
}

export interface Formation {
  readonly id: string;
  readonly label: string;
  /** One line for the team editor. */
  readonly description: string;
  readonly style: FormationStyle;
  readonly slots: readonly FormationSlot[];
}

/**
 * 3-1 diamond: fixo, two alas, pivot. The id stays "1-2-1" (as saved by earlier
 * versions); futsal calls the same shape 3-1.
 */
export const Formation121: Formation = {
  id: '1-2-1',
  label: tr('3-1 다이아몬드', '3-1 Diamond'),
  description: tr('균형형. 피보가 앞에서 버티고 알라가 측면을 넓힙니다.', 'Balanced. The pivot holds the ball up front and the alas stretch the wings.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 3.5, pivotTarget: true },
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.28, z: 0 }, defend: { x: -0.64, z: 0 }, kickOff: { x: -0.55, z: 0 } },
    { role: 'ALA_L', attack: { x: 0.18, z: -0.64 }, defend: { x: -0.34, z: -0.48 }, kickOff: { x: -0.25, z: -0.55 } },
    { role: 'ALA_R', attack: { x: 0.18, z: 0.64 }, defend: { x: -0.34, z: 0.48 }, kickOff: { x: -0.25, z: 0.55 } },
    { role: 'PIV', attack: { x: 0.66, z: 0 }, defend: { x: 0.02, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 2-2 box: two at the back (fixo and left ala), two up (right ala and pivot). */
export const Formation22: Formation = {
  id: '2-2',
  label: tr('2-2 박스', '2-2 Box'),
  description: tr('수비 둘, 공격 둘. 단순하고 안정적인 빌드업.', 'Two back, two forward. Simple, steady build-up.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 4, pivotTarget: true },
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.25, z: 0.36 }, defend: { x: -0.62, z: 0.3 }, kickOff: { x: -0.55, z: 0.3 } },
    { role: 'ALA_L', attack: { x: -0.22, z: -0.42 }, defend: { x: -0.6, z: -0.32 }, kickOff: { x: -0.55, z: -0.35 } },
    { role: 'ALA_R', attack: { x: 0.42, z: 0.5 }, defend: { x: -0.12, z: 0.38 }, kickOff: { x: -0.22, z: 0.5 } },
    { role: 'PIV', attack: { x: 0.52, z: -0.28 }, defend: { x: -0.04, z: -0.28 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 4-0: no fixed pivot. Four across the pitch who rotate and run into the space behind. */
export const Formation40: Formation = {
  id: '4-0',
  label: tr('4-0 로테이션', '4-0 Rotation'),
  description: tr('고정 피보 없이 넷이 넓게 서서 돌아가며 뒷공간으로 침투.', 'No fixed pivot: four spread wide, rotating and running in behind.'),
  style: { block: 'low', counterPressers: 1, runEvery: 2.2, pivotTarget: false },
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.05, z: -0.24 }, defend: { x: -0.6, z: -0.16 }, kickOff: { x: -0.5, z: -0.2 } },
    { role: 'ALA_L', attack: { x: 0.1, z: -0.72 }, defend: { x: -0.46, z: -0.5 }, kickOff: { x: -0.3, z: -0.62 } },
    { role: 'ALA_R', attack: { x: 0.1, z: 0.72 }, defend: { x: -0.46, z: 0.5 }, kickOff: { x: -0.3, z: 0.62 } },
    { role: 'PIV', attack: { x: -0.05, z: 0.24 }, defend: { x: -0.6, z: 0.16 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 1-3: the fixo alone at the back, three high. Presses high and wins the ball up the pitch. */
export const Formation13: Formation = {
  id: '1-3',
  label: tr('1-3 전방 압박', '1-3 High press'),
  description: tr('픽소 혼자 뒤, 셋이 높게. 앞에서 압박해 공을 뺏습니다.', 'The fixo stays back alone, three push high and press to win the ball.'),
  style: { block: 'high', counterPressers: 2, runEvery: 3, pivotTarget: true },
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.3, z: 0 }, defend: { x: -0.58, z: 0 }, kickOff: { x: -0.55, z: 0 } },
    { role: 'ALA_L', attack: { x: 0.45, z: -0.6 }, defend: { x: -0.2, z: -0.44 }, kickOff: { x: -0.2, z: -0.58 } },
    { role: 'ALA_R', attack: { x: 0.45, z: 0.6 }, defend: { x: -0.2, z: 0.44 }, kickOff: { x: -0.2, z: 0.58 } },
    { role: 'PIV', attack: { x: 0.64, z: 0 }, defend: { x: 0.06, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** Converts a team-relative normalised position into world metres. */
export const formationToWorld = (
  local: { readonly x: number; readonly z: number },
  attackDirection: AttackDirection,
  halfLength: number,
  halfWidth: number,
): { x: number; z: number } => ({
  x: attackDirection * local.x * halfLength,
  z: attackDirection * local.z * halfWidth,
});

/** Registered formations, in the order the team editor lists them. New shapes are added here (open/closed). */
export const FormationList: readonly Formation[] = [Formation121, Formation22, Formation40, Formation13];

export const Formations: Readonly<Record<string, Formation>> = Object.fromEntries(FormationList.map((f) => [f.id, f]));

export const formationById = (id: string): Formation => Formations[id] ?? Formation121;
