import type { LightConeModule } from './equipment'
import { holdsTheOneCopy, superimpositionOf } from './oneCopyOnly'

/**
 * Poised to Bloom (21046), from the 4.7.0 in-game text (`lc-text.mjs 21046`) and script (`ability-script.mjs --lc 21046`).
 * Text: the wearer's ATK +16% (20/24/28/32%). "Upon entering battle, if two or more characters follow the same Path, then these
 * characters' CRIT DMG increases by 16% (20/24/28/32%). Abilities of the same type cannot stack."
 *
 * The ATK is always on and Fribbels adds it. Fribbels has the switch `cdBuff` (FullTeam CRIT DMG, counted only when two or more
 * team members share the ATTACKER's Path, which is what the script does for each character). The module keeps it on for one
 * copy only. The script has no `OnDestroy` removal, so the buff stays when the wearer is downed (it is given once, on entry).
 *
 * NOT MODELLED: memosprites do not receive it (`RemoveServant`), but their damage is priced as their owner's, so it does.
 */
export const PoisedToBloom: LightConeModule = {
  kind: 'lightCone',
  id: '21046',
  name: 'Poised to Bloom',

  create(battle, wearer) {
    superimpositionOf(wearer, 'Poised to Bloom')
    const state = () => ({ lightConeConditionals: { cdBuff: holdsTheOneCopy(battle, wearer, '21046') } })
    return { attackerState: state, teammateState: state }
  },
}
