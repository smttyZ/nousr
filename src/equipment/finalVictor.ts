import { hitsOfParts } from './ashblazingGrandDuke'
import type { LightConeModule } from './equipment'

/**
 * Final Victor (21037), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21037`) and script
 * (`ability-script.mjs --lc 21037`). The Hunt. "Increases the wearer's ATK by 12% (to 20%). When the wearer lands a CRIT hit on
 * enemies, gains 1 stack of Good Fortune, up to 4. Every stack increases the wearer's CRIT DMG by 8% (to 12%). Good Fortune is
 * removed at the end of the wearer's turn."
 *
 * - Fribbels adds the ATK and prices the CRIT DMG from the slider `goodFortuneStacks` (default 4), which the module sets.
 * - Expected value: each hit is a CRIT with the wearer's CRIT Rate. The module keeps the probability of each stack count and
 *   sends the expected count (CRIT DMG is linear in it). Script: stacks come after each hit (`OnAfterHitAll`) and go at the end of
 *   the wearer's turn, so those from Ultimates and Follow-Ups outside its turn last to its next turn's end.
 *
 * NOT MODELLED: a stack raising the CRIT DMG of the later hits of the same attack; the CRIT Rate that only some abilities have.
 */

const MAX_STACKS = 4

export const FinalVictor: LightConeModule = {
  kind: 'lightCone',
  id: '21037',
  name: 'Final Victor',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Hunt') return {}
    const { timeline } = battle
    const none = () => [1, 0, 0, 0, 0]
    /** The probability of 0 to 4 stacks. */
    let chances = none()

    /** One hit that CRITs with probability `p`. */
    const hit = (p: number) => {
      const next = chances.map((c) => c * (1 - p))
      chances.forEach((c, k) => (next[Math.min(MAX_STACKS, k + 1)]! += c * p))
      chances = next
    }

    timeline.bus.on('attackResolved', ({ attacker, parts }) => {
      if (attacker !== me) return
      const hits = hitsOfParts(battle, parts)
      if (!(hits > 0)) return
      const crit = Math.min(1, Math.max(0, battle.combatStats(me).CR))
      for (let i = 0; i < Math.floor(hits); i++) hit(crit)
      const rest = hits - Math.floor(hits)
      if (rest > 0) hit(crit * rest)
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit === me) chances = none()
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { goodFortuneStacks: Math.min(MAX_STACKS, chances.reduce((sum, c, k) => sum + c * k, 0)) },
      }),
    }
  },
}
