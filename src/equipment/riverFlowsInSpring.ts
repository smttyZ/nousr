import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * River Flows in Spring (21024), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21024`) and script
 * (`ability-script.mjs --lc 21024`). The Hunt. "After entering battle, increases the wearer's SPD by 8% (to 12%) and DMG by 12%
 * (to 24%). When the wearer takes DMG, this effect will disappear. This effect will resume after the end of the wearer's next turn."
 *
 * - Script: removed after an enemy hit that lowered the wearer's HP (a hit that shields absorb whole keeps it), added back at the
 *   end of every turn of the wearer (`OnPhase2`) if it is not there.
 * - Expected value: an attack is spread over the allies, so the buff is present with the chance the wearer has not lost HP since
 *   its last turn end. SPD is a timeline modifier with that chance; SPD and DMG are injected scaled by it for the pricing, and
 *   Fribbels' switch `spdDmgBuff` (on by default) is off.
 */

const SPD = [0.08, 0.09, 0.1, 0.11, 0.12] as const
const DMG = [0.12, 0.15, 0.18, 0.21, 0.24] as const
const EPS = 1e-9

export const RiverFlowsInSpring: LightConeModule = {
  kind: 'lightCone',
  id: '21024',
  name: 'River Flows in Spring',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Hunt') return {}
    const level = wearer.kernel.unit.superimposition
    const spd = SPD[level - 1]
    const dmg = DMG[level - 1]
    if (spd === undefined || dmg === undefined) throw new Error(`River Flows in Spring: superimposition must be 1 to 5, got ${level}`)
    const { timeline } = battle
    const { modifiers } = timeline
    const id = `lightcone.21024.spd:${me}`
    let present = 0
    /** Whether the attack being resolved took HP from the wearer (`hpLost` comes just before its `allyHit`). */
    let lost = false

    const set = (chance: number) => {
      present = chance > EPS ? chance : 0
      modifiers.remove(me, id)
      if (present > 0) modifiers.apply({ id, target: me, source: me, spdPct: spd, chance: present })
    }
    set(1)

    timeline.bus.on('hpLost', (event) => {
      if (event.unit === me && event.cause === 'damage') lost = true
    })
    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit === me && lost) set(present * (1 - attackedChance(battle, hit)))
      lost = false
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit === me) set(1)
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { spdDmgBuff: false },
        ...(present > 0 && {
          injectedBuffs: [
            { stat: 'SPD_PERCENT' as const, value: spd * present, target: 'self' as const, label: 'River Flows in Spring' },
            { stat: 'DMG_PERCENT' as const, value: dmg * present, target: 'self' as const, label: 'River Flows in Spring' },
          ],
        }),
      }),
    }
  },
}
