import type { LightConeModule } from './equipment'

/**
 * Memories of the Past (21004), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21004`) and script
 * (`ability-script.mjs --lc 21004`). Break Effect +28% to +56% is always on (Fribbels adds it; its file has no switch).
 *
 * - "When the wearer attacks, additionally regenerates 4 (5, 6, 7, 8) Energy. This effect cannot be repeatedly triggered in a
 *   single turn." Script: `OnAfterAttack`, `ModifySPNew AddValue` (so the Energy Regeneration Rate counts); the flag is cleared on
 *   `OnListenTurnEnd`, the end of ANY turn, an enemy's included. The wearer's own attacks only: not a memosprite's or a summon's.
 */

const ENERGY = [4, 5, 6, 7, 8] as const

export const MemoriesOfThePast: LightConeModule = {
  kind: 'lightCone',
  id: '21004',
  name: 'Memories of the Past',

  create(battle, wearer) {
    const me = wearer.key
    const energy = ENERGY[wearer.kernel.unit.superimposition - 1]
    if (energy === undefined) {
      throw new Error(`Light cone 21004: superimposition must be 1 to 5, got ${wearer.kernel.unit.superimposition}`)
    }
    let charged = false
    battle.timeline.bus.on('turnEnd', () => {
      charged = false
    })
    battle.timeline.bus.on('actionUsed', (action) => {
      if (charged || action.actor !== me || action.summon !== undefined || action.kind === 'trigger') return
      if (action.enemiesHit.length === 0) return
      charged = true
      battle.party.gainEnergy(me, energy)
    })
    return {}
  },
}
