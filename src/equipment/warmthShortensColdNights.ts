import type { LightConeModule } from './equipment'

/**
 * Warmth Shortens Cold Nights (21028), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21028`) and its script
 * (`ability-script.mjs --lc 21028`). Max HP +16% (S1) is always on and Fribbels adds it.
 *
 * - After the wearer uses a Basic ATK or Skill (script `OnAfterSkillUse`), every ally, memosprites included, is healed for 2%
 *   (2.5 / 3 / 3.5 / 4%) of its own Max HP, with the wearer's Outgoing Healing. A kit's triggered copy of a Skill is not a Skill use.
 *
 * The passive works only for a wearer on the Path of Abundance.
 *
 * IN-GAME CHECK: whether the wearer's Outgoing Healing applies to it. Read as yes, as to every heal of the wearer's.
 */

const SHARE = [0.02, 0.025, 0.03, 0.035, 0.04] as const

export const WarmthShortensColdNights: LightConeModule = {
  kind: 'lightCone',
  id: '21028',
  name: 'Warmth Shortens Cold Nights',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Abundance') return {}
    const { party } = battle
    const level = wearer.kernel.unit.superimposition
    const share = SHARE[level - 1]
    if (share === undefined) throw new Error(`Warmth Shortens Cold Nights: superimposition must be 1 to 5, got ${level}`)

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || (action.kind !== 'basic' && action.kind !== 'skill')) return
      const boost = 1 + battle.combatStats(me).OHB
      for (const member of battle.members) {
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          if (party.has(unit) && !party.get(unit).downed) party.heal(unit, share * party.get(unit).maxHp * boost, me)
        }
      }
    })

    return {}
  },
}
