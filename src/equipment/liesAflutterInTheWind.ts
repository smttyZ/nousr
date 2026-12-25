import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Lies Dance on the Breeze (23043; Fribbels calls it LiesAflutterInTheWind), from the 4.7.0 in-game text
 * (`node tools/gamedata/lc-text.mjs 23043`) and script (`ability-script.mjs --lc 23043`).
 * Summary: SPD +18% to 30% (always on, Fribbels adds it). After the wearer uses an attack, every enemy gets "Bamboozle"
 * (DEF -16% at superimposition 1, up to 24%) for 2 turns, and, when the wearer's SPD is 170 or more, also "Theft"
 * (DEF -8% to 12%) for 2 turns. Only the latest instance of each counts (script: `Stacking: Replace`).
 *
 * - Fribbels' teammate switches `defPen` (Bamboozle) and `additionalDefPen` (Theft) are supplied per enemy. For the wearer's
 *   own hits Fribbels reads `defPen` and adds the Theft value itself from the wearer's current SPD (170 or more).
 * - The debuffs go on when an attack of the wearer's resolves inside one of its actions (the Skill, say), so they count as
 *   that action's debuffs, like Reforged in Hellfire's. Additional DMG dealt between actions is not an attack.
 * - SPD is the timeline's, at the attack (script: it reads Speed in `OnAfterAttack`).
 *
 * NOT MODELLED: the wearer's own Theft follows its SPD now, not whether Theft is on the enemy; an action with two attack
 * calls has the DEF reduction from its second call on (the game: after the whole attack).
 *
 * IN-GAME CHECK: the countdown of both (read as the end of the enemy's turn).
 */

export const BAMBOOZLE = 'lightcone.23043.bamboozle'
export const THEFT = 'lightcone.23043.theft'
const TURNS = 2
const THEFT_SPD = 170
const EPSILON = 1e-9

export const LiesAflutterInTheWind: LightConeModule = {
  kind: 'lightCone',
  id: '23043',
  name: 'Lies Dance on the Breeze',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle

    timeline.bus.on('attackResolved', (attack) => {
      if (attack.attacker !== me || battle.actionSerialInProgress === undefined) return
      const fast = timeline.spd(me) + EPSILON >= THEFT_SPD
      for (const enemy of battle.enemies.ids) {
        const duration = { turns: TURNS, tick: 'turnEnd' } as const
        battle.applyDebuff({ id: BAMBOOZLE, target: enemy, source: me, duration })
        if (fast) battle.applyDebuff({ id: THEFT, target: enemy, source: me, duration })
      }
    })

    /** Whether this wearer's instance of `id` is on the enemy. */
    const mine = (enemy: UnitId, id: string): boolean =>
      timeline.modifiers.get(enemy, id)?.source === me && certain(battle.presence(enemy, id))

    return {
      attackerState: (enemy) => ({ lightConeConditionals: { defPen: mine(enemy, BAMBOOZLE) } }),
      teammateState: (_attacker, enemy) => ({
        lightConeConditionals: { defPen: mine(enemy, BAMBOOZLE), additionalDefPen: mine(enemy, THEFT) },
      }),
    }
  },
}
