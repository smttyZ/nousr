import type { UnitId } from '../engine/events'
import type { EquipmentInstance, LightConeModule } from './equipment'

/**
 * Night of Fright (23017), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23017`) and its script
 * (`ability-script.mjs --lc 23017`). Energy Regeneration Rate +12% (S1; 14 / 16 / 18 / 20%) is always on: Fribbels adds it.
 *
 * - When any ally uses its Ultimate (the wearer too; before it resolves, `OnListenBeforeSkillUse`), the wearer heals the ally with
 *   the lowest HP percentage for 10% (S1; 11 / 12 / 13 / 14%) of THAT ally's Max HP, with the wearer's Outgoing Healing.
 * - Each time the wearer heals an ally (any heal, this one included), that ally has ATK +2.4% (S1; 2.8 / 3.2 / 3.6 / 4%) for 2
 *   turns, up to 5 stacks.
 *
 * Fribbels has one slider, `atkBuffStacks`, and gives it to the whole team at 5 by default. The module supplies the attacker's own
 * stacks, live, for the wearer and for a teammate.
 *
 * IN-GAME CHECK:
 * - Ties for the lowest HP percentage (the script picks one at random): read as the leftmost, not split.
 * - The 2 turns are the healed ally's own, at the end of its turns, the turn of the application not counted.
 *
 * NOT MODELLED: the stacks of a healed memosprite (its damage is priced with its owner's).
 */

const HEAL = [0.1, 0.11, 0.12, 0.13, 0.14]
export const MAX_STACKS = 5
export const STACK_TURNS = 2

export const atkStacksId = (wearer: string) => `lightcone.23017.atk.${wearer}`

export const NightOfFright: LightConeModule = {
  kind: 'lightCone',
  id: '23017',
  name: 'Night of Fright',

  create(battle, wearer): EquipmentInstance {
    const me = wearer.key
    const { timeline, party } = battle
    const share = HEAL[wearer.kernel.unit.superimposition - 1]!
    const id = atkStacksId(me)
    const stacks = (unit: UnitId) => timeline.modifiers.get(unit, id)?.stacks ?? 0
    const hpShare = (unit: UnitId) => party.get(unit).hp / party.get(unit).maxHp

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (kind !== 'ultimate' || !battle.isAlly(actor) || party.get(me).downed || party.isDeparted(me)) return
      let lowest: UnitId | undefined
      for (const unit of party.alive()) {
        if (!battle.isAlly(unit) || party.isDeparted(unit)) continue
        if (lowest === undefined || hpShare(unit) < hpShare(lowest) - 1e-9) lowest = unit
      }
      if (lowest === undefined) return
      party.heal(lowest, share * party.get(lowest).maxHp * (1 + battle.combatStats(me).OHB), me)
    })

    timeline.bus.on('healed', ({ unit, source }) => {
      if (source !== me) return
      timeline.modifiers.apply({ id, target: unit, source: me, stacks: Math.min(MAX_STACKS, stacks(unit) + 1), duration: { turns: STACK_TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { atkBuffStacks: stacks(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { atkBuffStacks: stacks(attacker.key) } }),
    }
  },
}
