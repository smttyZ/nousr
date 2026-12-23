import type { LightConeModule } from './equipment'

/**
 * Shadowburn (20021), from `node tools/gamedata/lc-text.mjs 20021`; script `--lc 20021`.
 * Text: "When the wearer summons memosprite for the first time, recovers 1 Skill Point(s) and regenerates 12 (14 / 16 / 18 / 20)
 * Energy for this unit."
 *
 * Once per battle, at the first memosprite of the wearer's (script: `OnListenCharacterCreate` with a flag). The Energy is scaled by
 * Energy Regeneration Rate. Fribbels has no conditional. Remembrance wearers only.
 */

const ENERGY = [12, 14, 16, 18, 20] as const

export const Shadowburn: LightConeModule = {
  kind: 'lightCone',
  id: '20021',
  name: 'Shadowburn',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { bus } = battle.timeline
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`Shadowburn: superimposition must be 1 to 5, got ${level}`)

    let done = false
    const summoned = () => {
      if (done) return
      done = true
      battle.gainSkillPoints(1, me)
      battle.party.gainEnergy(me, energy)
    }
    bus.on('memospriteAdded', ({ owner }) => {
      if (owner === me) summoned()
    })
    // A memosprite that was there before the light cone started listening.
    bus.on('battleStart', () => {
      if (battle.memospritesOf(me).length > 0) summoned()
    })
    return {}
  },
}
