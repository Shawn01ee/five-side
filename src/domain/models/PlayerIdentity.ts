import type { PlayerRole } from './Types';

export type PreferredFoot = 'left' | 'right';

/** Who a player is. Immutable value object; rendering reads it for names, numbers and looks. */
export interface PlayerIdentityData {
  readonly name: string;
  readonly nickname: string;
  readonly shirtNumber: number;
  readonly role: PlayerRole;
  /** Height in metres (1.60–1.95). */
  readonly height: number;
  readonly skinTone: number;
  readonly hairStyle: number;
  readonly hairColor: number;
  readonly preferredFoot: PreferredFoot;
}

export class PlayerIdentity implements PlayerIdentityData {
  readonly name: string;
  readonly nickname: string;
  readonly shirtNumber: number;
  readonly role: PlayerRole;
  readonly height: number;
  readonly skinTone: number;
  readonly hairStyle: number;
  readonly hairColor: number;
  readonly preferredFoot: PreferredFoot;

  constructor(data: PlayerIdentityData) {
    this.name = sanitiseName(data.name) || 'Player';
    this.nickname = sanitiseName(data.nickname);
    this.shirtNumber = Math.round(Math.min(99, Math.max(1, data.shirtNumber)));
    this.role = data.role;
    this.height = Math.min(1.95, Math.max(1.6, data.height));
    this.skinTone = Math.max(0, Math.floor(data.skinTone));
    this.hairStyle = Math.max(0, Math.floor(data.hairStyle));
    this.hairColor = Math.max(0, Math.floor(data.hairColor));
    this.preferredFoot = data.preferredFoot;
  }

  /** Short label for HUD tags (nickname when available). */
  get displayName(): string {
    return this.nickname || this.name;
  }

  get isGoalkeeper(): boolean {
    return this.role === 'GK';
  }
}

/** Trims and limits user-provided names. Names are always rendered as text, never HTML. */
const sanitiseName = (value: string): string =>
  value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 20);
