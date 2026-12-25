import type { LightConeModule } from './equipment'

/**
 * Past Self in Mirror (23019), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23019`), the script
 * (`ability-script.mjs 1303 --lc 23019`) and Fribbels' `lightcone/5star/PastSelfInTheMirror.ts`. Break Effect +60% to +100% (a stat
 * the kernel adds itself). When the wearer uses their Ultimate, all allies deal 24% to 40% more DMG for 3 turns; with Break Effect
 * of 150% or more the team recovers 1 Skill Point. At the start of each wave all allies regenerate 10 to 20 energy.
 *
 * - The DMG buff and the Skill Point come after the Ultimate (script: `OnAfterSkillUse`), so the Ultimate itself has neither.
 * - Each ally holds its own buff and counts its own turns (the script gives a modifier per team member). Fribbels has one switch,
 *   `postUltDmgBuff`, on by default: here it is on only for an ally that holds the buff. A memosprite's hits are priced as its
 *   owner's, so they follow the owner's buff.
 * - The energy is a flat amount (`FixedAddValue`), not scaled by Energy Regeneration Rate. One wave, so once, at battle start.
 * - "Abilities of the same type cannot stack": one buff per ally and one energy grant per battle, however many wearers.
 *
 * IN-GAME CHECK: the 3 turns are counted at the end of each holder's turn (the script names no moment).
 * NOT MODELLED: later waves' energy (the battle has one wave).
 */

const DMG_MODIFIER = 'lightcone.23019.dmg'
const DMG_TURNS = 3
const ENERGY = [10, 12.5, 15, 17.5, 20] as const
const BE_THRESHOLD = 1.5

export const PastSelfInTheMirror: LightConeModule = {
  kind: 'lightCone',
  id: '23019',
  name: 'Past Self in Mirror',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`Past Self in Mirror: superimposition must be 1 to 5, got ${level}`)

    // Another wearer's module may already have given this battle's energy.
    let given = false
    timeline.bus.on('battleStart', () => {
      if (given) return
      const wearers = battle.members.filter((m) => m.equipment?.lightCone.id === '23019')
      given = true
      if (wearers[0]!.key !== me) return
      for (const m of battle.members) party.gainEnergy(m.key, energy, { fixed: true })
    })

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate' || party.get(me).downed) return
      for (const m of battle.members) {
        if (party.get(m.key).downed) continue
        timeline.modifiers.apply({ id: DMG_MODIFIER, target: m.key, source: me, duration: { turns: DMG_TURNS, tick: 'turnEnd' } })
      }
      // "Exceeds or equals 150%": an epsilon for a sum of fractions.
      if (battle.combatStats(me).BE >= BE_THRESHOLD - 1e-9) battle.gainSkillPoints(1, me)
    })

    const holds = (ally: string) => timeline.modifiers.has(ally, DMG_MODIFIER)

    return {
      attackerState: () => ({ lightConeConditionals: { postUltDmgBuff: holds(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { postUltDmgBuff: holds(attacker.key) } }),
    }
  },
}