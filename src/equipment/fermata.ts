import { certain } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * Fermata (21022), from `node tools/gamedata/lc-text.mjs 21022`; script `--lc 21022`; Fribbels `4star/Fermata.ts`.
 * Text: "Increases the wearer's Break Effect by 16% (20 / 24 / 28 / 32%), and increases their DMG to enemies afflicted with Shock
 * or Wind Shear by 16% (to 32%). This also applies to DoT."
 *
 * Break Effect is always on (Fribbels adds it). `enemyShockWindShear` is on by default in Fribbels; this module supplies it per
 * enemy from the DoTs on it (`battle.dots`; script flags `STAT_DOT_Electric`, `STAT_DOT_Poison`). Nihility wearers only.
 *
 * NOT MODELLED: Shock and Wind Shear from a Weakness Break (the simulator has no break DoTs, K7b).
 */
export const Fermata: LightConeModule = {
  kind: 'lightCone',
  id: '21022',
  name: 'Fermata',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const { dots } = battle
    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { enemyShockWindShear: certain(dots.chance(enemy, 'shock')) || certain(dots.chance(enemy, 'windShear')) },
      }),
    }
  },
}
