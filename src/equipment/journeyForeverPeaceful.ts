import { actingUnit } from './actingUnit'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Journey, Forever Peaceful (21053), from the 4.7.0 in-game text (`lc-text.mjs 21053`) and script
 * (`ability-script.mjs --lc 21053`). Text: the wearer's provided Shield Effect +12% (15/18/21/24%). "While an ally target has
 * a Shield, their DMG dealt increases by 12% (14/16/18/20%)."
 *
 * The Shield Effect is always on (Fribbels' `shieldBoost`, default on). Fribbels' FullTeam switch `dmgBoost` (default on) is
 * set from whether the attacker (the memosprite while it is acting) holds a shield, and off once the wearer is downed
 * (`RemoveWhenCasterDead`). Two wearers stack (`ReplaceByCaster`).
 */
export const JourneyForeverPeaceful: LightConeModule = {
  kind: 'lightCone',
  id: '21053',
  name: 'Journey, Forever Peaceful',

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, 'Journey, Forever Peaceful')
    const state = (attacker: string) => ({
      lightConeConditionals: { dmgBoost: !battle.party.get(me).downed && battle.party.shield(actingUnit(battle, attacker)) > 0 },
    })
    return { attackerState: () => state(me), teammateState: (attacker) => state(attacker.key) }
  },
}
