import type { UnitId } from '../engine/events'
import { isDotState } from './dotStates'
import type { LightConeModule } from './equipment'

/**
 * Those Many Springs (23029), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23029`).
 * Summary: Effect Hit Rate +60% (70, 80, 90, 100% at superimpositions 2 to 5). After the wearer uses Basic ATK, Skill or
 * Ultimate to attack an enemy, 60% base chance of "Unarmored": the enemy takes 10% more DMG (12, 14, 16, 18%) for 2 turns.
 * If the enemy is under a DoT of the wearer's, 60% base chance to upgrade the wearer's Unarmored to "Cornered", a further
 * 14% (16, 18, 20, 22%), for 2 turns, during which the wearer cannot inflict Unarmored on it.
 *
 * - The Effect Hit Rate is always on and Fribbels adds it itself. The two vulnerabilities are Fribbels' switches
 *   `unarmoredVulnerability` and `corneredVulnerability` (`ThoseManySprings.ts`; values by superimposition match the text),
 *   read per enemy from the debuffs on it, for the wearer's damage and every teammate's.
 * - Both base chances are read as landing (DESIGN.md, decision 4), `BASE_CHANCE`. Flipping it works for Unarmored (K22);
 *   the upgrade then happens at the Unarmored's chance x BASE_CHANCE.
 * - Unarmored goes on each enemy when the wearer's Basic / Skill / Ultimate hits it (after that hit's price), at the chance
 *   the hit landed there, and counts as a debuff of that action. The upgrade is checked when the action ends, so that a DoT
 *   the same attack inflicts (Jiaoqiu's Ashen Roast) counts. Which debuffs are DoTs: `dotStates.ts`.
 * - Cornered replaces Unarmored (one debuff) and is not refreshed while it lasts. Both count the enemy's turns, at turn end.
 *
 * IN-GAME CHECK: whether one attack can inflict Unarmored and upgrade it at once when that attack also inflicts the DoT.
 * Read as yes.
 * IN-GAME CHECK: whether Cornered's 2 turns are refreshed by further attacks. Read as no: it runs out, then the next attack
 * inflicts Unarmored again (and upgrades it).
 */

export const UNARMORED = 'lightcone.23029.unarmored'
export const CORNERED = 'lightcone.23029.cornered'
/** The chance each 60% base chance is taken to succeed. */
const BASE_CHANCE = 1
const TURNS = 2
const ATTACKS = ['BASIC', 'SKILL', 'ULT']

export const ThoseManySprings: LightConeModule = {
  kind: 'lightCone',
  id: '23029',
  name: 'Those Many Springs',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const unarmored = `${UNARMORED}:${me}`
    const cornered = `${CORNERED}:${me}`
    const duration = { turns: TURNS, tick: 'turnEnd' } as const

    timeline.bus.on('damageDealt', (hit) => {
      if (hit.attacker !== me || !ATTACKS.includes(hit.ability) || !(hit.chance > 0)) return
      if (battle.actionSerialInProgress === undefined || timeline.modifiers.has(hit.enemy, cornered)) return
      battle.applyDebuff({ id: unarmored, target: hit.enemy, source: me, chance: hit.chance * BASE_CHANCE, duration })
    })

    // Priority 1: the upgrade is in place before other listeners of the same event price anything.
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind === 'followUp' || action.kind === 'trigger') return
      for (const enemy of action.enemiesHit) {
        const state = timeline.modifiers.get(enemy, unarmored)
        if (!state || !timeline.modifiers.on(enemy).some((m) => m.source === me && isDotState(m))) continue
        const chance = state.chance * BASE_CHANCE
        if (chance >= 1) timeline.modifiers.remove(enemy, unarmored)
        timeline.modifiers.apply({ id: cornered, target: enemy, source: me, debuff: true, chance, duration })
      }
    }, { priority: 1 })

    const state = (enemy: UnitId) => {
      const isCornered = battle.presence(enemy, cornered) >= 1
      return {
        lightConeConditionals: {
          unarmoredVulnerability: isCornered || battle.presence(enemy, unarmored) >= 1,
          corneredVulnerability: isCornered,
        },
      }
    }

    return { attackerState: state, teammateState: (_attacker, enemy) => state(enemy) }
  },
}
