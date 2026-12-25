import type { DotType } from '../battle/dots'
import type { LightConeModule } from './equipment'

/**
 * Reforged Remembrance (light cone 23022), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23022`) and its
 * script (`ability-script.mjs --lc 23022`). Effect Hit Rate +40% (S1) is always on. "When the wearer deals DMG to an enemy
 * inflicted with Wind Shear, Burn, Shock, or Bleed, each respectively grants 1 stack of Prophet" (once per type and battle, at
 * most 4): ATK +5% a stack and DoT ignores 7.2% DEF a stack (Fribbels: `prophetStacks`).
 *
 * The script grants and raises on `OnBeforeHitAll`, so the hit that earns a stack already has it: a hit is priced with the
 * types the wearer has had plus those on the enemy it hits. A type seen only with a chance (K22) counts at that chance.
 *
 * NOT MODELLED: Weakness Break DoTs (K7b), which would also count.
 */

const NAME = 'Reforged Remembrance'
const TYPES: readonly DotType[] = ['windShear', 'bleed', 'burn', 'shock']

export const ReforgedRemembrance: LightConeModule = {
  kind: 'lightCone',
  id: '23022',
  name: NAME,

  create(battle, wearer) {
    /** Per type, the chance the wearer has had its stack. */
    const had = new Map<DotType, number>()

    battle.timeline.bus.on('damageDealt', (hit) => {
      if (hit.attacker !== wearer.key) return
      for (const type of TYPES) {
        const chance = battle.dots.chance(hit.enemy, type) * hit.chance
        if (chance > 0) had.set(type, 1 - (1 - (had.get(type) ?? 0)) * (1 - chance))
      }
    })

    return {
      attackerState: (enemy) => ({
        lightConeConditionals: {
          prophetStacks: TYPES.reduce((sum, type) => {
            const before = had.get(type) ?? 0
            return sum + before + (1 - before) * battle.dots.chance(enemy, type)
          }, 0),
        },
      }),
    }
  },
}
