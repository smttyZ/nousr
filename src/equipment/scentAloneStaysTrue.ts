import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Scent Alone Stays True (23032), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23032`) and script (`--lc 23032`).
 * Break Effect +60% (to 100% at S5). After the wearer's Ultimate attacks enemies, they are "Woefree" for 2 turns: they take 10%
 * (12, 14, 16, 18%) more DMG, and 8% (10, 12, 14, 16%) more again if the wearer's Break Effect is 150% or higher.
 *
 * - The Break Effect is always on and Fribbels adds it. The script (`OnAfterAttack`) reads the wearer's Break Effect when it puts
 *   the state on, and the state keeps that value: a later change of Break Effect does not move it. The text says "current Break
 *   Effect"; the script is followed. The Ultimate itself does not get it.
 * - A teammate's damage takes Fribbels' `woefreeState` and `additionalVulnerability`. The wearer's own would read Fribbels' live
 *   Break Effect instead of the snapshot, so its switch is off and the value is injected.
 * - The 2 turns are counted at the end of the enemy's turns.
 */

export const WOEFREE = 'lightcone.23032.woefree'
const BASE = [0.1, 0.12, 0.14, 0.16, 0.18]
const EXTRA = [0.08, 0.1, 0.12, 0.14, 0.16]
const BE_THRESHOLD = 1.5
const TURNS = 2
/** The modifier's stacks say which value it carries. */
const PLAIN = 1
const BOOSTED = 2

export const ScentAloneStaysTrue: LightConeModule = {
  kind: 'lightCone',
  id: '23032',
  name: 'Scent Alone Stays True',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const woefree = `${WOEFREE}:${me}`
    const s = wearer.kernel.unit.superimposition - 1

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate' || action.enemiesHit.length === 0) return
      const stacks = battle.combatStats(me).BE >= BE_THRESHOLD - 1e-9 ? BOOSTED : PLAIN
      for (const enemy of action.enemiesHit) {
        const chance = action.hitChance[enemy] ?? 0
        if (!(chance > 0)) continue
        timeline.modifiers.apply({ id: woefree, target: enemy, source: me, debuff: true, chance, stacks, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    }, { priority: 1 })

    const stacksOn = (enemy: UnitId) => (battle.presence(enemy, woefree) > 0 ? timeline.modifiers.get(enemy, woefree)!.stacks : 0)

    return {
      attackerState: (enemy) => {
        const stacks = stacksOn(enemy)
        return {
          lightConeConditionals: { woefreeState: false },
          injectedBuffs: stacks > 0
            ? [{ stat: 'VULNERABILITY' as const, value: BASE[s]! + (stacks === BOOSTED ? EXTRA[s]! : 0), target: 'self' as const, label: 'Woefree' }]
            : [],
        }
      },
      teammateState: (_attacker, enemy) => {
        const stacks = stacksOn(enemy)
        return { lightConeConditionals: { woefreeState: stacks > 0, additionalVulnerability: stacks === BOOSTED } }
      },
    }
  },
}
