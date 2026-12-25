import type { LightConeModule } from './equipment'
import { onNextAllyAfterSkill } from './nextAllyAfterSkill'
import { onUltimateOnAlly } from './ultimateOnAlly'

/**
 * But the Battle Isn't Over (23003), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23003`), the script (`Ability23003`)
 * and Fribbels' conditionals. Harmony wearers only (the light cone's path). S1 to S5:
 * - Energy Regeneration Rate +10% to +18%: an always-on stat, already in Fribbels' basic stats (`SPRatioBase`).
 * - "Regenerates 1 Skill Point when the wearer uses their Ultimate on an ally. Once after every 2 uses of the wearer's Ultimate":
 *   the 1st, 3rd, 5th ... The script sets a cooldown when it pays and drops it at the next Ultimate, whatever that one was aimed at.
 *   "On an ally" includes herself (the script's AllTeamMember).
 * - "When the wearer uses their Skill, the next ally taking action (except the wearer) deals 30% to 50% more DMG for 1 turn":
 *   Fribbels' teammate switch `postSkillDmgBuff`, on only for the ally it landed on (nextAllyAfterSkill.ts, as Past and Future).
 *
 * IN-GAME CHECK: as Past and Future: "taking action" is read as the start of an ally's turn (the script picks the ally next in the
 * order when the Skill is used, which is the same unless the order changes in between).
 *
 * NOT MODELLED: an Ultimate on an ally that leaves no trace (see ultimateOnAlly.ts).
 */

const DMG_BY_SUPERIMPOSITION = [0.3, 0.35, 0.4, 0.45, 0.5] as const

export const ButTheBattleIsntOver: LightConeModule = {
  kind: 'lightCone',
  id: '23003',
  name: "But the Battle Isn't Over",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (DMG_BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`But the Battle Isn't Over: superimposition must be 1 to 5, got ${level}`)
    if (wearer.kit.path !== 'Harmony') return { teammateState: () => ({ lightConeConditionals: { postSkillDmgBuff: false } }) }
    const holds = onNextAllyAfterSkill(battle, wearer, '23003')

    let onCooldown = false
    let onAlly = false
    /** Action in progress: whether it buffed the wearer, and whether it attacked. */
    const buffedSelf = new Set<number>()
    const attacked = new Set<number>()
    onUltimateOnAlly(battle, wearer, () => {
      onAlly = true
    })
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      if (serial !== undefined && modifier.source === me && modifier.target === me) buffedSelf.add(serial)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      const serial = battle.actionSerialInProgress
      if (serial !== undefined && attacker === me) attacked.add(serial)
    })
    // Subscribed after `onUltimateOnAlly`, so its answer for this action is already in.
    timeline.bus.on('actionUsed', (action) => {
      const self = buffedSelf.delete(action.serial)
      const hit = attacked.delete(action.serial)
      const ally = onAlly || (self && !hit)
      onAlly = false
      if (action.actor !== me || action.kind !== 'ultimate') return
      if (onCooldown) {
        onCooldown = false
        return
      }
      if (!ally) return
      onCooldown = true
      battle.gainSkillPoints(1, me)
    })

    return {
      teammateState: (attacker) => ({ lightConeConditionals: { postSkillDmgBuff: holds(attacker.key) } }),
    }
  },
}
