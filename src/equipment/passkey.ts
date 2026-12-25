import type { LightConeModule } from './equipment'

/**
 * Passkey (20013), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20013`) and script (`ability-script.mjs --lc 20013`).
 * Erudition. "After the wearer uses their Skill, additionally regenerates 8 (to 12) Energy. This effect cannot be repeatedly
 * triggered in a single turn."
 *
 * Fribbels has nothing for it. Script: after the Skill (`OnAfterSkillUse`), once until the next turn end of anyone
 * (`OnListenTurnEnd`). The Energy takes the wearer's Energy Regeneration Rate.
 */

const ENERGY = [8, 9, 10, 11, 12] as const

export const Passkey: LightConeModule = {
  kind: 'lightCone',
  id: '20013',
  name: 'Passkey',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Erudition') return {}
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`Passkey: superimposition must be 1 to 5, got ${level}`)
    let used = false

    battle.timeline.bus.on('actionUsed', (action) => {
      if (used || action.actor !== me || action.kind !== 'skill') return
      used = true
      battle.party.gainEnergy(me, energy)
    })
    battle.timeline.bus.on('turnEnd', () => {
      used = false
    })
    return {}
  },
}
