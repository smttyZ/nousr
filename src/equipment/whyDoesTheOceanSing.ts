import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { CHANCE_EPSILON } from '../engine/modifiers'
import type { LightConeModule } from './equipment'

/**
 * Why Does the Ocean Sing (23047), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23047`) and script
 * (`ability-script.mjs --lc 23047`). Summary: Effect Hit Rate (always on, Fribbels adds it). A debuff the wearer puts on an enemy
 * also gives it Enthrallment (80% base chance, read as landing) for 3 turns. While Enthralled, DoT on it is raised by 5% (S1) per
 * debuff of the wearer's on it, at most 6. An ally attacking it gets SPD +10% (S1) for 3 turns. Gone if the wearer is downed.
 *
 * Fribbels has two switches, `dotVulnStacks` and `spdBuff`, for the wearer and as a teammate; both default on, so both are
 * supplied live. The SPD is also a modifier on the attacker, which is what moves the timeline.
 *
 * - Enthrallment is one debuff per enemy, shared between wearers ("same type cannot stack"). It counts as one of the wearer's
 *   debuffs (script: it counts the caster's debuffs on the enemy).
 * - Its countdown and the SPD buff's are at turn end.
 * - The SPD goes to whoever's action hit an enemy that is Enthralled when the action ends; summons get none (script).
 *
 * IN-GAME CHECK: whether Enthrallment counts itself towards the stacks. Read as yes.
 * IN-GAME CHECK: whether the attack that first inflicts Enthrallment already gives the attacker SPD. Read as yes.
 */

export const ENTHRALLMENT = 'lightcone.23047.enthrallment'
export const ENTHRALL_SPD = 'lightcone.23047.spd'
const ENTHRALL_TURNS = 3
const SPD_TURNS = 3
const MAX_STACKS = 6
const SPD_BY_SUPERIMPOSITION = [0.1, 0.125, 0.15, 0.175, 0.2]

export const WhyDoesTheOceanSing: LightConeModule = {
  kind: 'lightCone',
  id: '23047',
  name: 'Why Does the Ocean Sing',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const spd = SPD_BY_SUPERIMPOSITION[wearer.kernel.unit.superimposition - 1]!

    timeline.bus.on('modifierApplied', ({ modifier, previous }) => {
      const { id, source, target, chance } = modifier
      if (!modifier.debuff || source !== me || id === ENTHRALLMENT || !battle.enemies.has(target)) return
      // The chance of this application alone (the modifier holds it combined with earlier ones).
      const before = previous?.chance ?? 0
      const landed = before >= 1 ? 1 : 1 - (1 - chance) / (1 - before)
      if (!(landed > CHANCE_EPSILON)) return
      battle.applyDebuff({
        id: ENTHRALLMENT,
        target,
        source: me,
        chance: Math.min(1, landed),
        duration: { turns: ENTHRALL_TURNS, tick: 'turnEnd' },
      })
    })

    timeline.bus.on('actionUsed', (action) => {
      if (battle.isSummon(action.actor) || battle.party.get(me).downed) return
      let none = 1
      for (const enemy of action.enemiesHit) {
        if (timeline.modifiers.get(enemy, ENTHRALLMENT)?.source !== me) continue
        none *= 1 - battle.presence(enemy, ENTHRALLMENT) * action.hitChance[enemy]!
      }
      if (1 - none <= CHANCE_EPSILON) return
      timeline.modifiers.apply({
        id: ENTHRALL_SPD,
        target: action.actor,
        source: me,
        spdPct: spd,
        chance: Math.min(1, 1 - none),
        duration: { turns: SPD_TURNS, tick: 'turnEnd' },
      })
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      for (const enemy of battle.enemies.ids) {
        if (timeline.modifiers.get(enemy, ENTHRALLMENT)?.source === me) timeline.modifiers.remove(enemy, ENTHRALLMENT)
      }
    })

    const stacks = (enemy: UnitId): number => {
      if (timeline.modifiers.get(enemy, ENTHRALLMENT)?.source !== me || !certain(battle.presence(enemy, ENTHRALLMENT))) return 0
      const mine = timeline.modifiers.on(enemy).filter((m) => m.debuff && m.source === me && certain(battle.presence(enemy, m.id)))
      return Math.min(MAX_STACKS, mine.length)
    }
    const state = (enemy: UnitId, unit: UnitId) => ({
      lightConeConditionals: { dotVulnStacks: stacks(enemy), spdBuff: timeline.modifiers.has(unit, ENTHRALL_SPD) },
    })

    return {
      attackerState: (enemy) => state(enemy, me),
      teammateState: (attacker, enemy) => state(enemy, attacker.key),
    }
  },
}
