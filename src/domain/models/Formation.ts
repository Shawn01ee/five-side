import type { AttackDirection, PlayerRole } from './Types';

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

export interface Formation {
  readonly id: string;
  readonly label: string;
  readonly slots: readonly FormationSlot[];
}

/** Futsal diamond: GK, Fixo, two Alas, Pivot. */
export const Formation121: Formation = {
  id: '1-2-1',
  label: '1-2-1 Diamond',
  slots: [
    { role: 'GK', attack: { x: -0.93, z: 0 }, defend: { x: -0.95, z: 0 }, kickOff: { x: -0.94, z: 0 } },
    { role: 'FIX', attack: { x: -0.28, z: 0 }, defend: { x: -0.64, z: 0 }, kickOff: { x: -0.55, z: 0 } },
    { role: 'ALA_L', attack: { x: 0.18, z: -0.64 }, defend: { x: -0.34, z: -0.48 }, kickOff: { x: -0.25, z: -0.55 } },
    { role: 'ALA_R', attack: { x: 0.18, z: 0.64 }, defend: { x: -0.34, z: 0.48 }, kickOff: { x: -0.25, z: 0.55 } },
    { role: 'PIV', attack: { x: 0.66, z: 0 }, defend: { x: 0.02, z: 0 }, kickOff: { x: -0.02, z: 0.12 } },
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

/** Registered formations. New shapes are added here without touching the AI (open/closed). */
export const Formations: Readonly<Record<string, Formation>> = {
  [Formation121.id]: Formation121,
};

export const formationById = (id: string): Formation => Formations[id] ?? Formation121;
