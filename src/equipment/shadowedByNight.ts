import { SUPER_BREAK_ABILITY } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Shadowed by Night (21047), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21047`) and script
 * (`ability-script.mjs --lc 21047`: MEquip_21047_Main and MEquip_21047_Buff).
 * Summary: Break Effect (always on, Fribbels adds it). When entering battle or after dealing Break DMG, SPD +8% to +12% for
 * 2 turns, once per turn.
 *
 * - The SPD is a timeline modifier; Fribbels' `spdBuff` (default on) follows it.
 * - "Once per turn" is once until the wearer's next turn starts (script: the flag is cleared at OnPhase1). The buff given
 *   on entering battle does not use it up (script).
 * - Break DMG includes Super Break DMG (script: attack type ElementDamage).
 * - A new trigger starts the 2 turns again. They are counted at the end of the wearer's turns.
 *
 * IN-GAME CHECK: that the 2 turns count down at turn end.
 */

const SPD_BY_SUPERIMPOSITION = [0.08, 0.09, 0.1, 0.11, 0.12]
const TURNS = 2

export const SHADOWED_SPD = 'lightcone.21047.spd'

export const ShadowedByNight: LightConeModule = {
  kind: 'lightCone',
  id: '21047',
  name: 'Shadowed by Night',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const spd = SPD_BY_SUPERIMPOSITION[wearer.kernel.unit.superimposition - 1]!
    const id = `${SHADOWED_SPD}:${me}`
    let used = false

    const apply = () => {
      if (battle.party.get(me).downed) return
      timeline.modifiers.apply({ id, target: me, source: me, spdPct: spd, duration: { turns: TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('battleStart', apply)
    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit === me) used = false
    })
    timeline.bus.on('damageDealt', ({ attacker, ability, damage }) => {
      if (attacker !== me || used || !(damage > 0) || (ability !== 'BREAK' && ability !== SUPER_BREAK_ABILITY)) return
      used = true
      apply()
    })

    return {
      attackerState: () => ({ lightConeConditionals: { spdBuff: timeline.modifiers.has(me, id) } }),
    }
  },
}
