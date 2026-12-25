import type { LightConeModule } from './equipment'

/**
 * Sneering (20023), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20023`) and script (`ability-script.mjs --lc 20023`).
 * Elation. "When Aha Instant is activated, the wearer's Elation increases by 16% (to 32%), lasting until Aha Instant ends."
 *
 * - Fribbels' switch `elationBuff` (on by default) gives the Elation to Elation Skills only, at any time. It is off.
 * - The script holds the Elation from the start of the Instant to its end, for everything the wearer deals in it, so the module
 *   injects it then. An Elation Skill used outside an Instant (the Trailblazer's Ultimate) gets nothing.
 */

const ELATION = [0.16, 0.2, 0.24, 0.28, 0.32] as const

export const Sneering: LightConeModule = {
  kind: 'lightCone',
  id: '20023',
  name: 'Sneering',

  create(battle, wearer) {
    const level = wearer.kernel.unit.superimposition
    const value = ELATION[level - 1]
    if (value === undefined) throw new Error(`Sneering: superimposition must be 1 to 5, got ${level}`)
    let instant = false
    if (wearer.kit.path !== 'Elation') return {}
    battle.timeline.bus.on('ahaInstantStart', () => (instant = true))
    battle.timeline.bus.on('ahaInstantEnd', () => (instant = false))
    return {
      attackerState: () => ({
        lightConeConditionals: { elationBuff: false },
        ...(instant && { injectedBuffs: [{ stat: 'ELATION' as const, value, target: 'self' as const, label: 'Sneering' }] }),
      }),
    }
  },
}
