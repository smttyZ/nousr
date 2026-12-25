import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Fine Fruit (20008), from the 4.7.0 in-game text (`lc-text.mjs 20008`) and script (`ability-script.mjs --lc 20008`).
 * Text: "At the start of the battle, immediately regenerates 6 (7.5/9/10.5/12) Energy for all allies."
 *
 * Given as the battle is set up, to every ally, scaled by each one's Energy Regeneration Rate (`ModifySPNew`). Two wearers
 * each give it.
 */
const ENERGY = [6, 7.5, 9, 10.5, 12] as const

export const FineFruit: LightConeModule = {
  kind: 'lightCone',
  id: '20008',
  name: 'Fine Fruit',

  create(battle, wearer) {
    const energy = ENERGY[superimpositionOf(wearer, 'Fine Fruit') - 1]!
    for (const member of battle.members) battle.party.gainEnergy(member.key, energy)
    return {}
  },
}
