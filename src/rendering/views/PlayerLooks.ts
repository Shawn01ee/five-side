import type { Texture } from 'three';
import type { PlayerSetup, TeamSetup } from '../../domain/models/TeamSetup';
import { HAIR_CUTS, type RigLook } from './PlayerRig';

export const SKIN_TONES = [0xf1c7a5, 0xdba57f, 0xb97c58, 0x8d5a3b, 0x5e3a26] as const;
export const HAIR_COLORS = [0x1b1514, 0x3b2618, 0x6b4423, 0xa8743a, 0xd9b061] as const;
/** Haircut names in `hairStyle` order (the editor's choices). */
export const HAIR_STYLE_NAMES: readonly string[] = HAIR_CUTS.map((c) => c.name);

const css = (hex: number): string => `#${hex.toString(16).padStart(6, '0')}`;

/** Shirt-number colour that reads on the jersey. */
export const numberColour = (team: TeamSetup, keeper: boolean): string =>
  css(keeper ? team.kit.goalkeeperSecondary : team.kit.secondary);

/** How a player from the roster is dressed and built. */
export const rigLookFor = (team: TeamSetup, p: PlayerSetup, numberTexture: Texture | null): RigLook => {
  const keeper = p.role === 'GK';
  return {
    height: p.height,
    skin: SKIN_TONES[Math.abs(p.skinTone) % SKIN_TONES.length]!,
    hair: HAIR_COLORS[Math.abs(p.hairColor) % HAIR_COLORS.length]!,
    hairStyle: p.hairStyle,
    jersey: keeper ? team.kit.goalkeeperPrimary : team.kit.primary,
    sleeve: keeper ? team.kit.goalkeeperSecondary : team.kit.primary,
    shorts: keeper ? team.kit.goalkeeperSecondary : team.kit.shorts,
    socks: keeper ? team.kit.goalkeeperPrimary : team.kit.socks,
    boots: 0x1c1d22,
    longSleeves: keeper,
    numberTexture,
  };
};
