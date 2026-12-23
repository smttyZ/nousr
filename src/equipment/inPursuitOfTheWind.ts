import type { LightConeModule } from './equipment'
import { holdsTheOneCopy, superimpositionOf } from './oneCopyOnly'

/**
 * In Pursuit of the Wind (21056), from the 4.7.0 in-game text (`lc-text.mjs 21056`) and script (`ability-script.mjs --lc 21056`).
 * Text: "After entering combat, increases all allies' Break DMG dealt by 16% (18/20/22/24%). Abilities of the same type cannot stack."
 *
 * Fribbels has the switch `breakDmgBoost` (FullTeam Break DMG, default on). The module keeps it on for one copy only, and off
 * once that wearer is downed (the script removes the modifier on `OnDestroy`).
 *
 * NOT MODELLED: nothing.
 */
export const InPursuitOfTheWind: LightConeModule = {
  kind: 'lightCone',
  id: '21056',
  name: 'In Pursuit of the Wind',

  create(battle, wearer) {
    superimpositionOf(wearer, 'In Pursuit of the Wind')
    const state = () => ({ lightConeConditionals: { breakDmgBoost: holdsTheOneCopy(battle, wearer, '21056', { skipDowned: true }) } })
    return { attackerState: state, teammateState: state }
  },
}
