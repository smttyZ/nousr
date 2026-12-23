import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Pioneering (20017), from the 4.7.0 in-game text (`lc-text.mjs 20017`) and script (`ability-script.mjs --lc 20017`).
 * Text: "When the wearer Breaks an enemy's Weakness, the wearer restores HP by 12% (14/16/18/20%) of their Max HP."
 *
 * Healed on each break by the wearer (`OnTriggerBreak`), with its Outgoing Healing Boost.
 */
const SHARE = [0.12, 0.14, 0.16, 0.18, 0.2] as const

export const Pioneering: LightConeModule = {
  kind: 'lightCone',
  id: '20017',
  name: 'Pioneering',

  create(battle, wearer) {
    const me = wearer.key
    const share = SHARE[superimpositionOf(wearer, 'Pioneering') - 1]!
    battle.timeline.bus.on('weaknessBroken', ({ attacker }) => {
      if (attacker !== me) return
      battle.party.heal(me, share * battle.party.get(me).maxHp * (1 + battle.combatStats(me).OHB), me)
    })
    return {}
  },
}
