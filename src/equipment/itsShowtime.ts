import type { LightConeModule } from './equipment'

/**
 * It's Showtime (21041), from `node tools/gamedata/lc-text.mjs 21041`; script `--lc 21041`; Fribbels `4star/ItsShowtime.ts`.
 * Text: "When the wearer inflicts a debuff on an enemy, gains a stack of Trick. Every stack of Trick increases the wearer's DMG
 * dealt by 6% (7 / 8 / 9 / 10%), stacking up to 3 time(s). This effect lasts for 1 turn(s). When the wearer's Effect Hit Rate is
 * 80% or higher, increases ATK by 20% (24 / 28 / 32 / 36%)."
 *
 * - The ATK is Fribbels' own (it checks the Effect Hit Rate itself). The module supplies `trickStacks` (3 by default in Fribbels).
 * - A stack per debuff the wearer puts on an enemy, each application counted (script: `OnAddModifierSuc`), DoTs and re-applications
 *   included. A new one restarts the one duration. 1 turn of the wearer's, counted at its end, the turn it was gained in not counted.
 * - A debuff that lands with a chance gives the stack with that chance (K22): the count kept is a distribution, so the cap of 3 is
 *   exact and Fribbels gets the expected number.
 * - Nihility wearers only.
 *
 * Approximation: a chance of a stack restarts the duration of the stacks already held; an uncertain re-application of a debuff that
 * is already certain counts as a certain one.
 * IN-GAME CHECK: the countdown moment (the script names none), and whether a Weakness Break's debuff by the wearer gives a stack
 * (read as yes).
 */

export const TRICK = 'lightcone.21041.trick'
const MAX_STACKS = 3

export const ItsShowtime: LightConeModule = {
  kind: 'lightCone',
  id: '21041',
  name: "It's Showtime",

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const { bus, modifiers } = battle.timeline
    /** `held[k]` is the chance of exactly k stacks. */
    let held = [1, 0, 0, 0]

    bus.on('modifierApplied', ({ modifier, previous }) => {
      if (modifier.source !== me || !modifier.debuff || !battle.enemies.has(modifier.target)) return
      // The chance of this application alone: `modifier.chance` is it combined with what was there.
      const p = previous === undefined || previous.chance >= 1 ? modifier.chance : 1 - (1 - modifier.chance) / (1 - previous.chance)
      const next = [0, 0, 0, 0]
      held.forEach((q, k) => {
        next[Math.min(MAX_STACKS, k + 1)]! += q * p
        next[k]! += q * (1 - p)
      })
      held = next
      modifiers.apply({ id: TRICK, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })
    bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === TRICK && modifier.target === me) held = [1, 0, 0, 0]
    })

    return {
      attackerState: () => ({ lightConeConditionals: { trickStacks: held.reduce((sum, q, k) => sum + q * k, 0) } }),
    }
  },
}
