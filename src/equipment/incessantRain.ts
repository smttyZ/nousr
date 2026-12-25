import { certain } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { CHANCE_EPSILON } from '../engine/modifiers'
import type { LightConeModule } from './equipment'

/**
 * Incessant Rain (23007), from the in-game text (`node tools/gamedata/lc-text.mjs 23007`), the ability script
 * (`ability-script.mjs --lc 23007`) and Fribbels' `lightcone/5star/IncessantRain.ts`. Effect Hit Rate +24 to 40% (a stat). "When the
 * wearer deals DMG to an enemy that currently has 3 or more debuffs, increases the wearer's CRIT Rate by 12% (14 / 16 / 18 / 20%).
 * After the wearer uses their Basic ATK, Skill, or Ultimate, there is a 100% base chance to implant Aether Code on a random hit target
 * that does not yet have it. Targets with Aether Code receive 12% (14 / 16 / 18 / 20%) increased DMG for 1 turn."
 *
 * - CRIT Rate: read for the enemy being priced (`debuffCount` of 3 or more). Fribbels' `enemy3DebuffsCrBoost`.
 * - Aether Code comes after the ability (script: `OnAfterSkillUse`), so that ability does not have it, and it is one of the
 *   debuffs that ability inflicted: it is added to the action's `debuffed` and `debuffChance` before the other listeners read them.
 * - One random enemy among those hit that do not have it. Expected value: each enemy is a candidate with the chance it was hit and
 *   does not already have it, and gets 1 / (number of candidates) of the pick.
 * - There is one Aether Code however many wearers: an enemy that has another wearer's is not picked. The wearer who put it on
 *   supplies Fribbels' `targetCodeDebuff`, for its own attacks and its teammates'.
 * - 1 turn of the enemy's, counted at its end.
 *
 * Approximation: a new chance of Aether Code on an enemy that may already have it restarts the one duration for both (K22).
 * IN-GAME CHECK: that the 1 turn ends at the end of the enemy's turn.
 * IN-GAME CHECK: that Aether Code counts as a debuff the ability inflicted (Acheron's Talent).
 * The passive works only for a wearer on the Path of Nihility (Fribbels drops it for any other, so the module does nothing then).
 */

const BY_SUPERIMPOSITION = [0.12, 0.14, 0.16, 0.18, 0.2] as const

export const AETHER_CODE = 'lightcone.23007.aether_code'

/** For each candidate `i`, the chance it is the one picked: it is a candidate, and then 1 in (1 + how many others are). */
export function pickChances(candidates: readonly number[]): number[] {
  return candidates.map((mine, i) => {
    // The distribution of how many of the others are candidates (independent).
    let others = [1]
    candidates.forEach((q, j) => {
      if (j === i) return
      const next = new Array<number>(others.length + 1).fill(0)
      others.forEach((p, k) => {
        next[k] = next[k]! + p * (1 - q)
        next[k + 1] = next[k + 1]! + p * q
      })
      others = next
    })
    return mine * others.reduce((sum, p, k) => sum + p / (1 + k), 0)
  })
}

export const IncessantRain: LightConeModule = {
  kind: 'lightCone',
  id: '23007',
  name: 'Incessant Rain',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (BY_SUPERIMPOSITION[level - 1] === undefined) throw new Error(`Incessant Rain: superimposition must be 1 to 5, got ${level}`)

    const implant = (action: EngineEvents['actionUsed']) => {
      const enemies = action.enemiesHit
      const had = enemies.map((enemy) => battle.presence(enemy, AETHER_CODE))
      const landing = pickChances(enemies.map((enemy, i) => (action.hitChance[enemy] ?? 0) * (1 - had[i]!)))
      enemies.forEach((enemy, i) => {
        const chance = landing[i]!
        if (chance <= CHANCE_EPSILON) return
        // The modifier combines applications as independent ones; this much on top of `had` adds exactly `chance`.
        timeline.modifiers.apply({
          id: AETHER_CODE,
          target: enemy,
          source: me,
          debuff: true,
          chance: Math.min(1, chance / (1 - had[i]!)),
          duration: { turns: 1, tick: 'turnEnd' },
        })
        const before = action.debuffChance[enemy] ?? 0
        if (!action.debuffed.includes(enemy)) action.debuffed.push(enemy)
        action.debuffChance[enemy] = 1 - (1 - before) * (1 - chance)
      })
    }

    // Before the other listeners, which read what the action inflicted.
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || party.get(me).downed) return
      if (action.kind === 'basic' || action.kind === 'skill' || action.kind === 'ultimate') implant(action)
    }, { priority: 50 })

    const mine = (enemy: UnitId) =>
      timeline.modifiers.get(enemy, AETHER_CODE)?.source === me && certain(battle.presence(enemy, AETHER_CODE))

    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { enemy3DebuffsCrBoost: battle.debuffCount(enemy) >= 3 - 1e-9, targetCodeDebuff: mine(enemy) },
      }),
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { targetCodeDebuff: mine(enemy) } }),
    }
  },
}
