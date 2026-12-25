import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Quid Pro Quo (21021), from the 4.7.0 in-game text (`lc-text.mjs 21021`) and script (`ability-script.mjs --lc 21021`).
 * Text: "At the start of the wearer's turn, regenerates 8 (10/12/14/16) Energy for a randomly chosen ally (excluding the
 * wearer) whose current Energy is lower than 50%."
 *
 * The random pick is taken as its expected value: each of the n eligible allies gets 1/n of the Energy (scaled by its own
 * Energy Regeneration Rate). Eligibility reads the expected Energy. Not on an extra turn.
 *
 * IN-GAME CHECK: an ally with no Energy bar (Acheron) is read as not eligible.
 * IN-GAME CHECK: an extra turn of the wearer is read as not triggering it.
 */
const ENERGY = [8, 10, 12, 14, 16] as const
const BELOW = 0.5

export const QuidProQuo: LightConeModule = {
  kind: 'lightCone',
  id: '21021',
  name: 'Quid Pro Quo',

  create(battle, wearer) {
    const me = wearer.key
    const energy = ENERGY[superimpositionOf(wearer, 'Quid Pro Quo') - 1]!
    const { party } = battle
    battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit !== me || turn.extra) return
      const eligible = battle.members.filter((m) => {
        if (m.key === me || party.isDeparted(m.key)) return false
        const state = party.get(m.key)
        return !state.downed && state.maxEnergy > 0 && state.energy < BELOW * state.maxEnergy
      })
      for (const m of eligible) party.gainEnergy(m.key, energy / eligible.length)
    })
    return {}
  },
}
