import type { LightConeModule } from './equipment'

/**
 * Sailing Towards a Second Life (23027), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23027`) and script
 * (`ability-script.mjs --lc 23027`).
 * Summary: Break Effect +60% to +100% (always on, Fribbels adds it). The wearer's Break DMG ignores 20% to 32% DEF. While the
 * wearer's Break Effect in battle is 150% or more, SPD +12% to +20%.
 *
 * - DEF ignore: Fribbels' `breakDmgDefShred`, on Break DMG (the Talent's `dealBreakDamage` included).
 * - SPD: Fribbels' `spdBuffConditional` prices it, but the timeline needs its own modifier, put on and taken off from the live
 *   Break Effect. It is re-read at battle start, every turn start and end, action start and end, and when a modifier on the wearer
 *   changes (the script reads it on every change of the property).
 *
 * NOT MODELLED: the script's DEF ignore is filtered by attack type `ElementDamage`, which may reach Super Break DMG too; the text
 * says Break DMG, as Fribbels does.
 */
const SPD_BY_SUPERIMPOSITION = [0.12, 0.14, 0.16, 0.18, 0.2]
const THRESHOLD = 1.5
const EPSILON = 1e-9
export const SECOND_LIFE_SPD = 'lightcone.23027.spd'

export const SailingTowardsASecondLife: LightConeModule = {
  kind: 'lightCone',
  id: '23027',
  name: 'Sailing Towards a Second Life',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const spd = SPD_BY_SUPERIMPOSITION[wearer.kernel.unit.superimposition - 1]!
    const id = `${SECOND_LIFE_SPD}:${me}`
    /** Set at battle start: before it the kits may not all exist, so the kernel cannot be asked. */
    let started = false

    const sync = () => {
      if (!started || battle.party.get(me).downed) return
      const on = battle.combatStats(me).BE >= THRESHOLD - EPSILON
      const has = timeline.modifiers.has(me, id)
      if (on && !has) timeline.modifiers.apply({ id, target: me, source: me, spdPct: spd })
      else if (!on && has) timeline.modifiers.remove(me, id)
    }

    timeline.bus.on('battleStart', () => {
      started = true
      sync()
    })
    for (const event of ['turnStart', 'turnEnd', 'actionStarted', 'actionUsed'] as const) timeline.bus.on(event, sync)
    for (const event of ['modifierApplied', 'modifierRemoved'] as const) {
      timeline.bus.on(event, ({ modifier }) => {
        if (modifier.target === me && modifier.id !== id) sync()
      })
    }

    return {
      attackerState: () => ({ lightConeConditionals: { breakDmgDefShred: true, spdBuffConditional: true } }),
    }
  },
}
