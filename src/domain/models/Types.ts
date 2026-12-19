export type TeamSide = 'home' | 'away';
export type PlayerId = number;
export type PlayerRole = 'GK' | 'FIX' | 'ALA_L' | 'ALA_R' | 'PIV';
/** +1 when a team attacks toward +X, -1 toward -X. */
export type AttackDirection = 1 | -1;

export const otherSide = (side: TeamSide): TeamSide => (side === 'home' ? 'away' : 'home');

export const RoleLabels: Record<PlayerRole, string> = {
  GK: 'GK',
  FIX: 'FIX',
  ALA_L: 'ALA',
  ALA_R: 'ALA',
  PIV: 'PIV',
};
