import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Elation Brimming With Blessings (24006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 24006`) and its script
 * (`ability-script.mjs --lc 24006`). Summary: ATK +20% to +40% (Fribbels adds it itself). After the wearer uses a Skill or Ultimate on
 * one ally character, that ally's Elation is up 12% / 15% / 18% / 21% / 24% for 2 turns. The script: `OnAfterSkillUse` of a Skill or
 * Ultimate whose target list is exactly one living character of the wearer's side.
 *
 * Fribbels' switch `elationBuff` is on for teammates by default, so it is set here for every attacker: on only for an ally that holds
 * the buff. It is applied when the action resolves, before anything the kit does after it (the Trailblazer's Ultimate has the target
 * use its Elation Skill then, with the buff).
 *
 * No event names the target of an ability, so it is read from what the action did while it was the innermost one in progress, as in
 * `ultimateOnAlly.ts`: a modifier from the wearer, a heal from it, energy or an action advance for an ally. An action that attacked is
 * on enemies. Exactly one OTHER ally character touched: that one. None, on an Ultimate only: the wearer itself, if it put a modifier on
 * itself. A Skill that only puts a state on the wearer (a Zone) is not read as "on one ally character".
 *
 * IN-GAME CHECK: a Skill the wearer aims at itself, and an Ultimate that only changes the wearer's own state, under the reading above.
 * IN-GAME CHECK: the 2 turns are counted at the end of the target's turns.
 * NOT MODELLED: an ability on one ally that leaves none of those traces; one that also puts something on a second ally.
 */

const ELATION_BY_SUPERIMPOSITION = [0.12, 0.15, 0.18, 0.21, 0.24] as const
const TURNS = 2

export const ELATION_BRIMMING_ID = '24006'

export const ElationBrimmingWithBlessings: LightConeModule = {
  kind: 'lightCone',
  id: ELATION_BRIMMING_ID,
  name: 'Elation Brimming With Blessings',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (ELATION_BY_SUPERIMPOSITION[level - 1] === undefined) {
      throw new Error(`Elation Brimming With Blessings: superimposition must be 1 to 5, got ${level}`)
    }
    const id = `lightcone.${ELATION_BRIMMING_ID}.elation:${me}`
    /** Per action in progress (by serial): the allies it did something to. */
    const touched = new Map<number, Set<UnitId>>()
    const attacked = new Set<number>()

    const touch = (unit: UnitId) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || !battle.isCharacter(unit)) return
      touched.set(serial, (touched.get(serial) ?? new Set<UnitId>()).add(unit))
    }
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.source === me) touch(modifier.target)
    })
    timeline.bus.on('healed', ({ unit, source, amount, overheal }) => {
      if (unit !== me && source === me && amount + overheal > 0) touch(unit)
    })
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit !== me) touch(unit)
    })
    timeline.bus.on('gaugeChanged', ({ unit, cause }) => {
      if (unit !== me && cause === 'advance') touch(unit)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      const serial = battle.actionSerialInProgress
      if (attacker === me && serial !== undefined) attacked.add(serial)
    })

    timeline.bus.on('actionUsed', (action) => {
      const allies = touched.get(action.serial)
      touched.delete(action.serial)
      const hit = attacked.delete(action.serial)
      if (action.actor !== me || (action.kind !== 'skill' && action.kind !== 'ultimate') || hit || allies === undefined) return
      const others = [...allies].filter((unit) => unit !== me)
      const target = others.length === 1 ? others[0] : others.length === 0 && action.kind === 'ultimate' ? me : undefined
      if (target === undefined || battle.party.get(target).downed) return
      timeline.modifiers.apply({ id, target, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    const state = (unit: UnitId) => ({ lightConeConditionals: { elationBuff: timeline.modifiers.has(unit, id) } })
    return {
      // Fribbels' own value for the superimposition is applied when the switch is on; only whether it is on is live.
      attackerState: () => state(me),
      teammateState: (attacker) => state(attacker.key),
    }
  },
}
