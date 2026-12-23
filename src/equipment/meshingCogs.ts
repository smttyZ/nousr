import { allyHitChance } from './allyHitChance'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Meshing Cogs (20012), from the 4.7.0 in-game text (`lc-text.mjs 20012`) and script (`ability-script.mjs --lc 20012`).
 * Text: "After the wearer uses attacks or gets hit, additionally regenerates 4 (5/6/7/8) Energy. This effect cannot be
 * repeatedly triggered in a single turn."
 *
 * Fribbels has nothing for it. The module gives the Energy (scaled by Energy Regeneration Rate, as `ModifySPNew` is) after an
 * action of the wearer that hit an enemy (`OnAfterAttack`) and after an enemy attack on it (`OnAfterBeingAttacked`). The flag
 * resets at the end of every turn (`OnListenTurnEnd`). A hit on the wearer is a chance, so the flag is kept as the probability
 * that it is already used, and each trigger gives the Energy times the chance it is the first.
 *
 * NOT MODELLED: a memosprite's attack is not read as the wearer's.
 */
const ENERGY = [4, 5, 6, 7, 8] as const

export const MeshingCogs: LightConeModule = {
  kind: 'lightCone',
  id: '20012',
  name: 'Meshing Cogs',

  create(battle, wearer) {
    const me = wearer.key
    const energy = ENERGY[superimpositionOf(wearer, 'Meshing Cogs') - 1]!
    const { bus } = battle.timeline
    let used = 0

    const trigger = (chance: number) => {
      const fresh = (1 - used) * chance
      used += fresh
      if (fresh > 0) battle.party.gainEnergy(me, energy * fresh)
    }
    bus.on('turnEnd', () => { used = 0 })
    bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.summon !== undefined || action.kind === 'trigger' || action.enemiesHit.length === 0) return
      trigger(1)
    })
    bus.on('allyHit', (hit) => {
      if (hit.unit === me) trigger(allyHitChance(battle, hit))
    })
    return {}
  },
}
