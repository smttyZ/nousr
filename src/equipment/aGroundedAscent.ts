import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * A Grounded Ascent (23034), from the in-game text (`node tools/gamedata/lc-text.mjs 23034`), the ability script
 * (`ability-script.mjs --lc 23034`) and Fribbels' `lightcone/5star/AGroundedAscent.ts`. "After the wearer uses Skill or Ultimate on
 * one ally character, the wearer regenerates 6 (6.5 / 7 / 7.5 / 8) Energy and the ability's target receives 1 stack of Hymn for 3
 * turn(s), stacking up to 3 time(s). Each stack of Hymn increases their DMG dealt by 15% (17.25 / 19.5 / 21.75 / 24%). After every 2
 * instance(s) of Skill or Ultimate the wearer uses on one ally character, recovers 1 Skill Point."
 *
 * - No event names the target of an ability, so it is read from what the ability did (as `ultimateOnAlly.ts`): a Skill or Ultimate
 *   of the wearer that attacked nothing and left a trace (a modifier with the wearer as source, a heal, Energy, an action advance)
 *   on exactly ONE other character, or its memosprite. A team-wide ability leaves traces on several and does not count.
 * - All of it comes after the ability (script: `OnAfterSkillUse`).
 * - The Energy is scaled by Energy Regeneration Rate (`ModifySPNew`).
 * - Hymn: one duration for all stacks, restarted by each new one, counted at the end of the holder's turns. Fribbels'
 *   `dmgBuffStacks` (default 3) follows the attacker's own stacks. Fribbels aims it at the holder alone, and at the memosprite too
 *   when the wearer is Sunday, as the script does.
 *
 * NOT MODELLED: a Skill or Ultimate the wearer uses on themself (Sunday's can be): it leaves the same traces as a buff of their own.
 * IN-GAME CHECK: that an ally's Hymn counts down at the end of that ally's turns.
 * The passive works only for a wearer on the Path of Harmony (Fribbels drops it for any other, so the module does nothing then).
 */

const ENERGY = [6, 6.5, 7, 7.5, 8] as const
const MAX_STACKS = 3
const TURNS = 3
const PER_SKILL_POINT = 2

export const AGroundedAscent: LightConeModule = {
  kind: 'lightCone',
  id: '23034',
  name: 'A Grounded Ascent',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Harmony') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`A Grounded Ascent: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.23034.hymn:${me}`
    let uses = 0

    /** By action serial: the other characters the wearer's action in progress did something to. */
    const touched = new Map<number, Set<string>>()
    const attacked = new Set<number>()
    const touch = (unit: UnitId) => {
      const serial = battle.actionSerialInProgress
      const owner = battle.isAlly(unit) ? battle.ownerOf(unit) : undefined
      if (serial === undefined || owner === undefined || owner === me) return
      const set = touched.get(serial) ?? new Set<string>()
      set.add(owner)
      touched.set(serial, set)
    }

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.source === me) touch(modifier.target)
    })
    timeline.bus.on('healed', ({ unit, source, amount, overheal }) => {
      if (source === me && amount + overheal > 0) touch(unit)
    })
    timeline.bus.on('energyGained', ({ unit }) => touch(unit))
    timeline.bus.on('gaugeChanged', ({ unit, cause }) => {
      if (cause === 'advance') touch(unit)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      const serial = battle.actionSerialInProgress
      if (attacker === me && serial !== undefined) attacked.add(serial)
    })

    timeline.bus.on('actionUsed', (action) => {
      const targets = touched.get(action.serial)
      touched.delete(action.serial)
      const hit = attacked.delete(action.serial)
      if (action.actor !== me || (action.kind !== 'skill' && action.kind !== 'ultimate')) return
      if (hit || targets === undefined || targets.size !== 1 || party.get(me).downed) return
      const target = [...targets][0]!
      if (party.get(target).downed) return

      party.gainEnergy(me, energy)
      const stacks = Math.min(MAX_STACKS, (timeline.modifiers.get(target, id)?.stacks ?? 0) + 1)
      timeline.modifiers.apply({ id, target, source: me, stacks, duration: { turns: TURNS, tick: 'turnEnd' } })
      uses += 1
      if (uses >= PER_SKILL_POINT) {
        uses = 0
        battle.gainSkillPoints(1, me)
      }
    })

    const stacksOf = (unit: UnitId) => timeline.modifiers.get(unit, id)?.stacks ?? 0

    return {
      // The wearer never holds Hymn: it goes to another ally.
      attackerState: () => ({ lightConeConditionals: { dmgBuffStacks: stacksOf(me) } }),
      teammateState: (attacker) => ({ lightConeConditionals: { dmgBuffStacks: stacksOf(attacker.key) } }),
    }
  },
}
