import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Resolution Shines As Pearls of Sweat (21015), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21015`).
 * Summary: when the wearer hits an enemy that is not already Ensnared, a base chance (60% at superimposition 1 to 100% at
 * 5) to Ensnare it: DEF -12% to -16% for 1 turn. Nihility wearers only (the light cone's path).
 *
 * - Ensnared is a debuff, counted on the enemy's own turns. It feeds Acheron's talent and every "debuffed" check. It is not
 *   refreshed while it is up ("not already Ensnared").
 * - The base chance changes nothing: debuffs always land (DESIGN.md, decision 4).
 * - The DEF reduction is Fribbels' `targetEnsnared` switch, on the wearer's own hits and on teammates'. Fribbels picks the
 *   value from the superimposition. Fribbels' default is on, so the module always says.
 * - One status for the whole team: a second wearer does not add a second reduction. Whoever applied it supplies the switch.
 * - Applied after the hit that triggers it, which is therefore priced without it.
 *   IN-GAME CHECK: whether the triggering hit already gets the DEF reduction. Fribbels counts it as always on, and the
 *   similar "when the wearer hits" debuff of Along the Passing Shore does count on the applying hit (settled 2026-11-15).
 * IN-GAME CHECK: whether two wearers share one Ensnared (read as yes).
 *
 * Uncertain hits (K22): a hit that lands with a chance p on an enemy Ensnared with chance q applies a new one with chance
 * (1 - q) x p (what Acheron's talent sees), and the presence becomes q + (1 - q) x p. Approximation: the older application's
 * remaining duration then lasts as long as the new one.
 */

const ENSNARED = 'lightcone.21015.ensnared'

export const ResolutionShinesAsPearlsOfSweat: LightConeModule = {
  kind: 'lightCone',
  id: '21015',
  name: 'Resolution Shines As Pearls of Sweat',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle

    if (wearer.kit.path === 'Nihility') {
      timeline.bus.on('damageDealt', (hit) => {
        // `kind` marks flat amounts, which are not a hit of the wearer's.
        if (hit.attacker !== me || hit.kind !== undefined || !(hit.chance > 0)) return
        const already = battle.presence(hit.enemy, ENSNARED)
        battle.applyRandomDebuff(
          [{ id: ENSNARED, target: hit.enemy, source: me, duration: { turns: 1, tick: 'turnEnd' } }],
          (1 - already) * hit.chance,
          hit.chance,
        )
      })
    }

    const state = (enemy: UnitId) => ({
      lightConeConditionals: {
        targetEnsnared: certain(battle.presence(enemy, ENSNARED)) && timeline.modifiers.get(enemy, ENSNARED)?.source === me,
      },
    })
    return {
      attackerState: state,
      teammateState: (_attacker, enemy) => state(enemy),
    }
  },
}
