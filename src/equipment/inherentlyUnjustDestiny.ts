import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Inherently Unjust Destiny (23023), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23023`) and ability script
 * (`ability-script.mjs --lc 23023`). S1 (S5): DEF +40% (64%) (a stat, Fribbels adds it). "When the wearer provides a Shield to
 * an ally, the wearer's CRIT DMG +40% (64%) for 2 turns. When the wearer's Follow-Up ATK hits an enemy target, there is a 100%
 * (160%) base chance to increase its DMG taken by 10% (16%) for 2 turns."
 *
 * - CRIT DMG: a 2-turn buff on the wearer (counted at the end of its turns) from every Shield it gives (`shieldGranted` with the
 *   wearer as the source; a kit must announce a re-application that does not raise the amount). Fribbels' `shieldCdBuff`.
 * - DMG taken: a debuff (it lands, base chance) on every enemy the wearer's Follow-Up ATK hits, 2 of the enemy's turns, at the
 *   chance the attack hit it. The script adds it before the damage (`OnBeforeHitAll`), so the Follow-Up itself has it: while the
 *   wearer's Follow-Up is in progress the switch is on for every enemy it prices. Fribbels' `targetVulnerability`, which is
 *   also what teammates get against an enemy that has the debuff.
 */

const CD_MODIFIER = 'lightcone.23023.crit_dmg'
const VULNERABILITY = 'lightcone.23023.vulnerability'
const TURNS = 2

export const InherentlyUnjustDestiny: LightConeModule = {
  kind: 'lightCone',
  id: '23023',
  name: 'Inherently Unjust Destiny',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const cd = `${CD_MODIFIER}:${me}`
    const vulnerability = `${VULNERABILITY}:${me}`
    let followingUp = false

    timeline.bus.on('shieldGranted', ({ source }) => {
      if (source === me) timeline.modifiers.apply({ id: cd, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && action.kind === 'followUp') followingUp = true
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'followUp') followingUp = false
    }, { priority: 20 })
    timeline.bus.on('damageDealt', (hit) => {
      if (!followingUp || hit.attacker !== me || !(hit.chance > 0)) return
      battle.applyDebuff({ id: vulnerability, target: hit.enemy, source: me, chance: hit.chance, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    const has = (enemy: UnitId) => certain(battle.presence(enemy, vulnerability))

    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { shieldCdBuff: timeline.modifiers.has(me, cd), targetVulnerability: followingUp || has(enemy) },
      }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { targetVulnerability: has(enemy) } }),
    }
  },
}
