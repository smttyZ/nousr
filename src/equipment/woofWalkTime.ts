import { certain } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * Woof! Walk Time! (21026), from `node tools/gamedata/lc-text.mjs 21026`; script `--lc 21026`; Fribbels `4star/WoofWalkTime.ts`.
 * Text: "Increases the wearer's ATK by 10% (to 20%), and increases their DMG to enemies afflicted with Burn or Bleed by 16% (20 / 24
 * / 28 / 32%). This also applies to DoT."
 *
 * ATK is always on (Fribbels adds it). `enemyBurnedBleeding` is on by default in Fribbels; this module supplies it per enemy from the
 * DoTs on it (`battle.dots`; script flags `STAT_DOT_Bleed`, `STAT_DOT_Burn`). Destruction wearers only.
 *
 * NOT MODELLED: Burn and Bleed from a Weakness Break (the simulator has no break DoTs, K7b).
 */
export const WoofWalkTime: LightConeModule = {
  kind: 'lightCone',
  id: '21026',
  name: 'Woof! Walk Time!',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Destruction') return {}
    const { dots } = battle
    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { enemyBurnedBleeding: certain(dots.chance(enemy, 'burn')) || certain(dots.chance(enemy, 'bleed')) },
      }),
    }
  },
}
