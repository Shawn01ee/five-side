import type { CoreTacticId } from '../domain/models/CoreTactic';

/**
 * What every side is about, by its id (`Run.sideOf`): always the same, so that it can be learned.
 * Chosen after what football lovers remember those teams for.
 */
const SIDES: Readonly<Record<CoreTacticId, readonly string[]>> = {
  counter: ['MKU', 'THS', 'LVP05', 'ITM10', 'ITA06', 'POR16', 'KOR22'],
  oneTwo: ['ASN', 'ASN04', 'BSD06', 'MLD07', 'JUV15', 'FRA98', 'ARG22'],
  tikiTaka: ['BSD', 'MCT', 'BSD15', 'RML02', 'ESP10'],
  wings: ['RML', 'MKU99', 'RML15', 'PSG23', 'BRA02'],
  press: ['LVP', 'CHS', 'BYN13', 'KOR02', 'GER14'],
};

export const SideTactics: ReadonlyMap<string, CoreTacticId> = new Map((Object.entries(SIDES) as Array<[CoreTacticId, readonly string[]]>).flatMap(([tactic, ids]) => ids.map((id): [string, CoreTacticId] => [id, tactic])));
