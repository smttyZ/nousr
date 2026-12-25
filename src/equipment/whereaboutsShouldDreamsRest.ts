import { SUPER_BREAK_ABILITY } from '../kernel/types'
import type { LightConeModule } from './equipment'

/**
 * Whereabouts Should Dreams Rest (23025), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs 23025`); script:
 * `ability-script.mjs --lc 23025`. Break Effect +60% (70, 80, 90, 100%; always on, Fribbels adds it). When the wearer deals
 * Break DMG to an enemy it inflicts Routed for 2 turns: the enemy takes 24% (28, 32, 36, 40%) more Break DMG from the wearer
 * and has SPD -20%. Effects of the same type cannot be stacked.
 *
 * - Break DMG is the script's attack type `ElementDamage`: the Weakness Break's own damage and Super Break DMG.
 * - Routed is a debuff with the SPD cut, one id for every wearer (no stacking), 2 of the enemy's turns, counted at their end.
 *   IN-GAME CHECK: that turn phase.
 * - The script puts Routed on just before each Break DMG hit of the wearer (`OnBeforeHitAll`), and that hit has the bonus. So all of the
 *   wearer's Break and Super Break DMG has it, whatever was on the enemy before: it is injected on those damage types with no condition.
 * - Fribbels' `routedVulnerability` raises ALL the wearer's damage, not only Break DMG, so it is switched off.
 */

export const ROUTED = 'lightcone.23025.routed'
const SPD_CUT = 0.2
const VULNERABILITY = [0.24, 0.28, 0.32, 0.36, 0.4] as const
const ROUTED_TURNS = 2

export const WhereaboutsShouldDreamsRest: LightConeModule = {
  kind: 'lightCone',
  id: '23025',
  name: 'Whereabouts Should Dreams Rest',

  create(battle, wearer) {
    const me = wearer.key
    const taken = VULNERABILITY[wearer.kernel.unit.superimposition - 1]!

    battle.timeline.bus.on('damageDealt', (hit) => {
      if (hit.attacker !== me || (hit.ability !== 'BREAK' && hit.ability !== SUPER_BREAK_ABILITY)) return
      battle.applyDebuff({ id: ROUTED, target: hit.enemy, source: me, spdPct: -SPD_CUT, duration: { turns: ROUTED_TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { routedVulnerability: false },
        // On BREAK, which covers Super Break DMG (`InjectedDamageType`).
        injectedBuffs: [{ stat: 'VULNERABILITY', value: taken, damageType: 'BREAK', target: 'self', label: 'Routed (23025)' }],
      }),
    }
  },
}
