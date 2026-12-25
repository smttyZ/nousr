import { isDefDownState } from './defDownStates'
import type { LightConeModule } from './equipment'

/**
 * Before the Tutorial Mission Starts (22000), from `node tools/gamedata/lc-text.mjs 22000`; script `--lc 22000`.
 * Text: "Increases the wearer's Effect Hit Rate by 20% (to 40%). When the wearer attacks DEF-reduced enemies, regenerates 4 (5 / 6 /
 * 7 / 8) Energy."
 *
 * Effect Hit Rate is always on (Fribbels adds it, and has no conditional). The Energy is once per attack, however many enemies it
 * hit (script: `OnAfterAttack`, one target), at the chance the attack hit at least one DEF-reduced enemy. Scaled by Energy
 * Regeneration Rate. DEF reductions are those in `defDownStates.ts`. Nihility wearers only.
 */

const ENERGY = [4, 5, 6, 7, 8] as const

export const BeforeTheTutorialMissionStarts: LightConeModule = {
  kind: 'lightCone',
  id: '22000',
  name: 'Before the Tutorial Mission Starts',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`Before the Tutorial Mission Starts: superimposition must be 1 to 5, got ${level}`)

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.summon !== undefined || action.kind === 'trigger') return
      let none = 1
      for (const enemy of action.enemiesHit) none *= 1 - (action.hitChance[enemy] ?? 0) * battle.anyPresent(enemy, isDefDownState)
      if (none < 1) battle.party.gainEnergy(me, energy * (1 - none))
    })
    return {}
  },
}
