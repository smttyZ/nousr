import type { LightConeModule } from './equipment'
import { holdsTheOneCopy, superimpositionOf } from './oneCopyOnly'

/**
 * Chorus (20005), from the 4.7.0 in-game text (`lc-text.mjs 20005`) and script (`ability-script.mjs --lc 20005`).
 * Text: "After entering battle, increases the ATK of all allies by 8% (9/10/11/12%). Abilities of the same type cannot stack."
 *
 * Fribbels has the switch `inBattleAtkBuff` (FullTeam ATK%, default on for wearer and teammate). The module keeps it on for one
 * copy only, and off once that wearer is downed (the script removes the modifier on `OnDestroy`).
 *
 * NOT MODELLED: nothing.
 */
export const Chorus: LightConeModule = {
  kind: 'lightCone',
  id: '20005',
  name: 'Chorus',

  create(battle, wearer) {
    superimpositionOf(wearer, 'Chorus')
    const state = () => ({ lightConeConditionals: { inBattleAtkBuff: holdsTheOneCopy(battle, wearer, '20005', { skipDowned: true }) } })
    return { attackerState: state, teammateState: state }
  },
}
