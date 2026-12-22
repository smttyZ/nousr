import type { LightConeModule } from './equipment'

/**
 * Earthly Escapade (23021), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23021`) and script
 * (`ability-script.mjs --lc 23021`). CRIT DMG is a stat Fribbels adds itself. "Mask" lasts 3 of the wearer's turns from the start
 * of battle; while it is up the wearer's teammates (not the wearer) get CRIT Rate and CRIT DMG, which is Fribbels' teammate
 * switch `maskActive`. Every Skill Point the wearer recovers, overflow included (script: `UnclampedDelta`, `OnListenBpChange` for the
 * wearer), gives 1 Radiant Flame; at 4 they are all removed (the excess is lost) and Mask is gained for 4 turns, renewing it.
 * A recovery counts for the wearer when `skillPointsChanged` names the wearer as `by`.
 *
 * IN-GAME CHECK: whether Skill Points beyond the 4th of one recovery are lost (read as yes: "all the stacks are removed").
 */

export const EARTHLY_ESCAPADE_ID = '23021'

const START_TURNS = 3
const TURNS = 4
const FLAMES = 4

export const EarthlyEscapade: LightConeModule = {
  kind: 'lightCone',
  id: EARTHLY_ESCAPADE_ID,
  name: 'Earthly Escapade',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new Error(`Earthly Escapade: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.${EARTHLY_ESCAPADE_ID}.mask:${me}`
    let flames = 0

    const mask = (turns: number) => timeline.modifiers.apply({ id, target: me, source: me, duration: { turns, tick: 'turnEnd' } })
    mask(START_TURNS)

    timeline.bus.on('skillPointsChanged', ({ by, amount, overflow }) => {
      if (by !== me || battle.party.get(me).downed) return
      const recovered = Math.max(0, amount) + Math.max(0, overflow)
      if (!(recovered > 0)) return
      flames += recovered
      if (flames >= FLAMES) {
        flames = 0
        mask(TURNS)
      }
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      flames = 0
      timeline.modifiers.remove(me, id)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { maskActive: false } }),
      teammateState: (attacker) => ({
        lightConeConditionals: { maskActive: attacker.key !== me && timeline.modifiers.has(me, id) },
      }),
    }
  },
}
