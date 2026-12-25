import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Mediation (20019), from the 4.7.0 in-game text (`lc-text.mjs 20019`) and script (`ability-script.mjs --lc 20019`).
 * Text: "Upon entering battle, increases SPD of all allies by 12 (14/16/18/20) points for 1 turn(s)."
 *
 * The module puts a flat SPD modifier on every ally (and memosprite on the field) as the battle is set up, for 1 of that ally's
 * turns, dropping at its end, and turns Fribbels' `initialSpdBuff` (default off) on for an ally that still has it, so SPD-based
 * stats see it too. Two wearers stack (the script's `ReplaceByCaster`).
 *
 * IN-GAME CHECK: the 1 turn is read as ending at the end of the ally's first turn.
 */
const SPD = [12, 14, 16, 18, 20] as const

export const Mediation: LightConeModule = {
  kind: 'lightCone',
  id: '20019',
  name: 'Mediation',

  create(battle, wearer) {
    const me = wearer.key
    const spd = SPD[superimpositionOf(wearer, 'Mediation') - 1]!
    const id = `lightcone.20019.spd:${me}`
    const { modifiers } = battle.timeline

    for (const member of battle.members) {
      for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
        modifiers.apply({ id, target: unit, source: me, spdFlat: spd, duration: { turns: 1, tick: 'turnEnd' } })
      }
    }
    const state = (unit: UnitId) => ({ lightConeConditionals: { initialSpdBuff: modifiers.has(unit, id) } })
    return { attackerState: () => state(me), teammateState: (attacker) => state(attacker.key) }
  },
}
