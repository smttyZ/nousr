import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Tomorrow, Together (22007), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22007`) and script
 * (`ability-script.mjs --lc 22007`). Elation. "Increases the wearer's CRIT DMG by 12% (to 24%). After the wearer uses their
 * Ultimate, increases all allies' Elation by 8% (to 12%), lasting for 1 turn(s)."
 *
 * - Fribbels adds the CRIT DMG and prices the Elation (`elationBuff`, on by default) for the wearer and teammates.
 * - After the Ultimate (script: `OnAfterSkillUse`), so the Ultimate does not have it. Each ally keeps it for 1 of its own turns,
 *   counted at the end; the switch says whether the ATTACKER has it.
 *
 * NOT MODELLED: memosprites holding it on their own turns (they use the owner's).
 */

const TURNS = 1

export const TomorrowTogether: LightConeModule = {
  kind: 'lightCone',
  id: '22007',
  name: 'Tomorrow, Together',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Elation') return {}
    const { modifiers, bus } = battle.timeline
    const id = `lightcone.22007.elation:${me}`
    bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate') return
      for (const { key } of battle.members) modifiers.apply({ id, target: key, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    const state = (unit: UnitId) => ({ lightConeConditionals: { elationBuff: modifiers.has(unit, id) } })
    return { attackerState: () => state(me), teammateState: (attacker) => state(attacker.key) }
  },
}
