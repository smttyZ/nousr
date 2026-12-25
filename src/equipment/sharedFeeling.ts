import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Shared Feeling (21007), from the 4.7.0 in-game text (`lc-text.mjs 21007`) and script (`ability-script.mjs --lc 21007`).
 * Text: Outgoing Healing +10% (12.5/15/17.5/20%). "When using Skill, regenerates 2 (2.5/3/3.5/4) Energy for all allies."
 *
 * The Outgoing Healing is always on and Fribbels adds it. The Energy goes to every ally, the wearer included, after the Skill
 * (`OnAfterSkillUse`), scaled by each one's Energy Regeneration Rate.
 */
const ENERGY = [2, 2.5, 3, 3.5, 4] as const

export const SharedFeeling: LightConeModule = {
  kind: 'lightCone',
  id: '21007',
  name: 'Shared Feeling',

  create(battle, wearer) {
    const me = wearer.key
    const energy = ENERGY[superimpositionOf(wearer, 'Shared Feeling') - 1]!
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'skill') return
      for (const member of battle.members) battle.party.gainEnergy(member.key, energy)
    })
    return {}
  },
}
