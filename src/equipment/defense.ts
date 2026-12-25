import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Defense (20010), from the 4.7.0 in-game text (`lc-text.mjs 20010`) and script (`ability-script.mjs --lc 20010`).
 * Text: "When the wearer unleashes their Ultimate, they restore HP by 18% (21/24/27/30%) of their Max HP."
 *
 * Healed before the Ultimate resolves (`OnBeforeSkillUse`), of the wearer's live Max HP, with its Outgoing Healing Boost.
 */
const SHARE = [0.18, 0.21, 0.24, 0.27, 0.3] as const

export const Defense: LightConeModule = {
  kind: 'lightCone',
  id: '20010',
  name: 'Defense',

  create(battle, wearer) {
    const me = wearer.key
    const share = SHARE[superimpositionOf(wearer, 'Defense') - 1]!
    battle.timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      battle.party.heal(me, share * battle.party.get(me).maxHp * (1 + battle.combatStats(me).OHB), me)
    })
    return {}
  },
}
