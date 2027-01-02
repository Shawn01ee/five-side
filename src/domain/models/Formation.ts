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
  /** The line it presses from, as a share of the half length into their half, in place of the block's. */
  readonly pressFrom?: number;
  /** Players who hunt the ball right after losing it. */
  readonly counterPressers: 1 | 2;
  /** Seconds between forward runs in a settled attack (rotation-heavy shapes run more). */
  readonly runEvery: number;
  /** The pivot pins the opponents' last line (false: he rotates with the others). */
  readonly pivotTarget: boolean;
  /** The pivot does not come back to defend: he waits up the pitch for the ball that is won. */
  readonly outlet?: boolean;
}

export interface Formation {
  readonly id: string;
  readonly label: string;
  /** One line for the team editor. */
  readonly description: string;
  readonly style: FormationStyle;
  /** How it is drawn: who is joined to whom, and who makes this shape what it is. */
  readonly lines: ReadonlyArray<readonly [PlayerRole, PlayerRole]>;
  readonly key: readonly PlayerRole[];
  readonly slots: readonly FormationSlot[];
}

/**
 * 3-1 diamond: fixo, two alas, pivot. The id stays "1-2-1" (as saved by earlier
 * versions); futsal calls the same shape 3-1.
 */
export const Formation121: Formation = {
  id: '1-2-1',
  label: tr('3-1 다이아몬드', '3-1 Diamond'),
  description: tr('균형형. 피보가 버티고 알라가 측면을 넓힙니다.', 'Balanced. The pivot holds it up, the alas stretch the wings.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 3.5, pivotTarget: true },
  lines: [['FIX', 'ALA_L'], ['FIX', 'ALA_R'], ['ALA_L', 'PIV'], ['ALA_R', 'PIV']],
  key: ['PIV'],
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
  description: tr('수비 둘, 공격 둘. 단순하고 안정적입니다.', 'Two back, two forward. Simple and steady.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 4, pivotTarget: true },
  lines: [['FIX', 'ALA_L'], ['ALA_R', 'PIV'], ['FIX', 'ALA_R'], ['ALA_L', 'PIV']],
  key: [],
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
  description: tr('피보 없이 넷이 돌며 뒷공간으로 침투합니다.', 'No fixed pivot: four rotate and run in behind.'),
  style: { block: 'low', counterPressers: 1, runEvery: 1.6, pivotTarget: false },
  lines: [['ALA_L', 'FIX'], ['FIX', 'PIV'], ['PIV', 'ALA_R']],
  key: [],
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
  description: tr('셋이 앞에서 압박해 공을 뺏습니다.', 'Three push high and press to win the ball.'),
  style: { block: 'high', counterPressers: 2, runEvery: 3, pivotTarget: true },
  lines: [['ALA_L', 'PIV'], ['PIV', 'ALA_R']],
  key: ['ALA_L', 'PIV', 'ALA_R'],
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.3, z: 0 }, defend: { x: -0.58, z: 0 }, kickOff: { x: -0.55, z: 0 } },
    { role: 'ALA_L', attack: { x: 0.45, z: -0.6 }, defend: { x: -0.2, z: -0.44 }, kickOff: { x: -0.2, z: -0.58 } },
    { role: 'ALA_R', attack: { x: 0.45, z: 0.6 }, defend: { x: -0.2, z: 0.44 }, kickOff: { x: -0.2, z: 0.58 } },
    { role: 'PIV', attack: { x: 0.64, z: 0 }, defend: { x: 0.06, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 2-1-1 "Y": two at the back, and the right ala comes inside to link them with the pivot. */
export const Formation211: Formation = {
  id: '2-1-1',
  label: tr('2-1-1 플레이메이커', '2-1-1 Playmaker'),
  description: tr('오른쪽 알라가 가운데로 들어와 공격을 풀어 줍니다.', 'The right ala comes inside and runs the attack.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 3, pivotTarget: true },
  lines: [['FIX', 'ALA_R'], ['ALA_L', 'ALA_R'], ['ALA_R', 'PIV']],
  key: ['ALA_R'],
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.3, z: 0.36 }, defend: { x: -0.62, z: 0.28 }, kickOff: { x: -0.55, z: 0.32 } },
    { role: 'ALA_L', attack: { x: -0.08, z: -0.52 }, defend: { x: -0.58, z: -0.34 }, kickOff: { x: -0.5, z: -0.4 } },
    { role: 'ALA_R', attack: { x: 0.2, z: 0.08 }, defend: { x: -0.28, z: 0.06 }, kickOff: { x: -0.24, z: 0.3 } },
    { role: 'PIV', attack: { x: 0.64, z: -0.1 }, defend: { x: 0.02, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 1-1-2: two up front, the left ala beside the pivot, with one link man and the fixo behind them. */
export const Formation112: Formation = {
  id: '1-1-2',
  label: tr('1-1-2 투톱', '1-1-2 Two up front'),
  description: tr('왼쪽 알라와 피보가 투톱. 강하지만 뒤가 빕니다.', 'The left ala joins the pivot up front. Strong, but open at the back.'),
  style: { block: 'mid', counterPressers: 2, runEvery: 2.6, pivotTarget: true },
  lines: [['FIX', 'ALA_R'], ['ALA_R', 'ALA_L'], ['ALA_R', 'PIV']],
  key: ['ALA_L', 'PIV'],
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.32, z: 0 }, defend: { x: -0.64, z: 0 }, kickOff: { x: -0.55, z: 0 } },
    { role: 'ALA_L', attack: { x: 0.52, z: -0.46 }, defend: { x: -0.32, z: -0.42 }, kickOff: { x: -0.12, z: -0.5 } },
    { role: 'ALA_R', attack: { x: 0.02, z: 0.14 }, defend: { x: -0.46, z: 0.3 }, kickOff: { x: -0.3, z: 0.3 } },
    { role: 'PIV', attack: { x: 0.6, z: 0.3 }, defend: { x: -0.02, z: 0.1 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** 3-0-1: three sit deep, and the pivot waits up the pitch for the ball they win. */
export const Formation301: Formation = {
  id: '3-0-1',
  label: tr('3-0-1 역습', '3-0-1 Counter'),
  description: tr('셋이 내려앉아 막고, 앞에 남은 피보에게 한 번에 연결.', 'Three sit deep and win it; the pivot waits up front for the quick ball.'),
  style: { block: 'mid', counterPressers: 1, runEvery: 2.6, pivotTarget: true, outlet: true },
  lines: [['ALA_L', 'FIX'], ['FIX', 'ALA_R'], ['FIX', 'PIV']],
  key: ['PIV'],
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.36, z: 0 }, defend: { x: -0.68, z: 0 }, kickOff: { x: -0.58, z: 0 } },
    { role: 'ALA_L', attack: { x: -0.02, z: -0.6 }, defend: { x: -0.5, z: -0.44 }, kickOff: { x: -0.42, z: -0.5 } },
    { role: 'ALA_R', attack: { x: -0.02, z: 0.6 }, defend: { x: -0.5, z: 0.44 }, kickOff: { x: -0.42, z: 0.5 } },
    { role: 'PIV', attack: { x: 0.68, z: 0 }, defend: { x: 0.22, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
  ],
};

/** An ala the formation puts in the middle: he neither holds the width nor attacks the far post. */
export const isInside = (slot: FormationSlot): boolean => Math.abs(slot.attack.z) < 0.3;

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
export const FormationList: readonly Formation[] = [Formation121, Formation22, Formation40, Formation13, Formation211, Formation112, Formation301];

export const Formations: Readonly<Record<string, Formation>> = Object.fromEntries(FormationList.map((f) => [f.id, f]));

export const formationById = (id: string): Formation => Formations[id] ?? Formation121;
