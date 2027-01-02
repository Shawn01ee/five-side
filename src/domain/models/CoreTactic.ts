import { tr } from '../../i18n/Language';

/**
 * What a team is about: the one idea its players share, on top of their formation. It changes how
 * they move, press and pass (`simulation/ai/TacticTuning`), never how good they are.
 */
export type CoreTacticId = 'counter' | 'oneTwo' | 'tikiTaka' | 'wings' | 'press';

export const CoreTactics: Readonly<Record<CoreTacticId, { readonly name: string; readonly text: string }>> = {
  counter: { name: tr('역습', 'Counter'), text: tr('내려앉아 뺏고, 한 번에 뛴다', 'Sit deep, win it, break at once') },
  oneTwo: { name: tr('2대1', 'One-two'), text: tr('주고 바로 뛰어 다시 받는다', 'Give it, go, get it back') },
  tikiTaka: { name: tr('티키타카', 'Tiki-taka'), text: tr('짧게 돌리며 틈을 찾는다', 'Short passes until a gap opens') },
  wings: { name: tr('측면', 'Wings'), text: tr('넓게 벌려 옆으로 돌파한다', 'Stretch them and go round the outside') },
  press: { name: tr('압박', 'Press'), text: tr('앞에서부터 둘이 달려든다', 'Two at a time, high up the pitch') },
};
export const CORE_TACTICS = Object.keys(CoreTactics) as CoreTacticId[];
