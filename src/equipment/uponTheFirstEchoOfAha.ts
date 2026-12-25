import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Upon the First Echo of "Aha" (23065), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23065`) and its script
 * (`ability-script.mjs --lc 23065`). Summary: base SPD +12 to +20 (Fribbels adds it). "When using Skill on one other ally, gains 10 /
 * 12 / 14 / 16 / 18 Punchline. This effect can trigger at most once after a gap of every 1 turn(s). Then, enables all allies to ignore
 * 16% to 24% of the enemy target's DEF when they deal DMG during this battle. This effect cannot be stacked."
 *
 * - The DEF ignore is not there from the start: it comes with the first trigger and stays (script: MEquip_23065_TeamAura, added by the
 *   same task list as the Punchline). Fribbels' `teamDefPen` is on by default, so it is switched off until then.
 * - "Skill on one other ally": no event names a Skill's target, so it is read from what the Skill left behind, as Sacerdos' Relived
 *   Ordeal does: exactly one other ally character got a modifier, a heal or a Shield from the wearer during the Skill. Something that
 *   went to two or more allies is not a single target. A Skill that leaves none of these on its target is not seen.
 * - The script fires on OnBeforeSkillUse; here it fires when the Skill's action resolves. A Follow-Up ATK the Skill launches is its
 *   own action and already has the DEF ignore. A Skill that itself deals damage would not.
 * - "Cannot be stacked": of several wearers, only the first with the effect on reports it.
 * - A downed wearer's effect is off. A wearer off the Elation path gets nothing.
 *
 * IN-GAME CHECK: the gap of 1 turn is read as every other turn of the wearer (triggers on turn 1, not on turn 2, again on turn 3).
 */

const PUNCHLINE = [10, 12, 14, 16, 18] as const
const COOLDOWN_TURNS = 1
export const UPON_THE_FIRST_ECHO_ID = '23065'

/** Per battle, the wearers in the order they were created. */
const wearers = new WeakMap<Battle, UnitId[]>()

export const UponTheFirstEchoOfAha: LightConeModule = {
  kind: 'lightCone',
  id: UPON_THE_FIRST_ECHO_ID,
  name: 'Upon the First Echo of "Aha"',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    const punchline = PUNCHLINE[level - 1]
    if (punchline === undefined) throw new Error(`Upon the First Echo of "Aha": superimposition must be 1 to 5, got ${level}`)
    const aura = `lightcone.${UPON_THE_FIRST_ECHO_ID}.def_ignore:${me}`
    const cooldown = `lightcone.${UPON_THE_FIRST_ECHO_ID}.cooldown:${me}`
    const list = wearers.get(battle) ?? []
    list.push(me)
    wearers.set(battle, list)

    const up = (unit: UnitId) => timeline.modifiers.has(unit, `lightcone.${UPON_THE_FIRST_ECHO_ID}.def_ignore:${unit}`) && !battle.party.get(unit).downed
    const mine = () => list.find(up) === me

    /** Per action serial: for each thing the wearer put on another ally character, the allies it went to. */
    const given = new Map<number, Map<string, Set<UnitId>>>()
    const touched = (kind: string, target: UnitId, source: UnitId | undefined) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || source !== me || target === me || !battle.isCharacter(target)) return
      const byKind = given.get(serial) ?? new Map<string, Set<UnitId>>()
      const allies = byKind.get(kind) ?? new Set<UnitId>()
      allies.add(target)
      byKind.set(kind, allies)
      given.set(serial, byKind)
    }
    timeline.bus.on('modifierApplied', ({ modifier }) => touched(modifier.id, modifier.target, modifier.source))
    timeline.bus.on('healed', ({ unit, source }) => touched('heal', unit, source))
    timeline.bus.on('shieldGranted', ({ unit, source }) => touched('shield', unit, source))

    timeline.bus.on('actionUsed', (action) => {
      const byKind = given.get(action.serial)
      given.delete(action.serial)
      if (action.actor !== me || action.kind !== 'skill' || byKind === undefined || wearer.kit.path !== 'Elation') return
      const targets = new Set<UnitId>()
      for (const allies of byKind.values()) if (allies.size === 1) targets.add([...allies][0]!)
      if (targets.size !== 1 || timeline.modifiers.has(me, cooldown)) return
      timeline.modifiers.apply({ id: cooldown, target: me, source: me, duration: { turns: COOLDOWN_TURNS, tick: 'turnEnd' } })
      timeline.modifiers.apply({ id: aura, target: me, source: me })
      battle.elation.gainPunchline(punchline, me)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { teamDefPen: mine() } }),
      teammateState: () => ({ lightConeConditionals: { teamDefPen: mine() } }),
    }
  },
}
