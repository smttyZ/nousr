import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Long Road Leads Home (23035, Nihility), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23035`) and its script
 * (`ability-script.mjs --lc 23035`). S1 to S5: Break Effect +60..100% (always on, Fribbels adds it). When an enemy's Weakness is
 * broken, a 100% base chance to inflict Charring: Break DMG taken +18..30%, for 2 turns, 2 stacks.
 *
 * Fribbels' conditional `breakVulnerabilityStacks` (0 to 2) carries it, for the wearer and as a teammate; its default is 2, so it
 * is supplied at every pricing. Fribbels' buff reaches Super Break DMG as well as Break DMG.
 *
 * Script: the two stacks share one duration (`MEquip_23035_Sub`), renewed by every break, and are lost together. Debuffs always
 * land. Counted down at the enemy's turn end (the default the other enemy debuffs use).
 *
 * NOT MODELLED: the script inflicts it before the break (`OnBeforeBeingBreak`), so the breaking Break DMG already has it. The engine
 * announces a break after that damage, so the first Break DMG does not see the stack it causes.
 */

const TURNS = 2
const MAX_STACKS = 2

export const CHARRING = 'lightcone.23035.charring'

export const LongRoadLeadsHome: LightConeModule = {
  kind: 'lightCone',
  id: '23035',
  name: 'Long Road Leads Home',

  create(battle, wearer) {
    const me = wearer.key
    const id = `${CHARRING}:${me}`
    const { timeline } = battle
    const { modifiers } = timeline

    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (battle.party.get(me).downed) return
      battle.applyDebuff({
        id,
        target: enemy,
        source: me,
        stacks: Math.min(MAX_STACKS, (modifiers.get(enemy, id)?.stacks ?? 0) + 1),
        duration: { turns: TURNS, tick: 'turnEnd' },
      })
    })

    const stacks = (enemy: UnitId) => (certain(battle.presence(enemy, id)) ? modifiers.get(enemy, id)!.stacks : 0)
    const state = (enemy: UnitId) => ({ lightConeConditionals: { breakVulnerabilityStacks: stacks(enemy) } })

    return {
      attackerState: (enemy) => state(enemy),
      teammateState: (_attacker, enemy) => state(enemy),
    }
  },
}
