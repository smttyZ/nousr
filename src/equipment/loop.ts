import { certain } from '../battle/battle'
import type { LightConeModule } from './equipment'
import { slowedChance } from './slowed'

/**
 * Loop (20011), from `node tools/gamedata/lc-text.mjs 20011`; script `--lc 20011`; Fribbels `3star/Loop.ts`.
 * Text: "Increases DMG dealt from its wearer to Slowed enemies by 24% (30 / 36 / 42 / 48%)."
 *
 * Fribbels has `enemySlowedDmgBuff`, on by default; this module supplies it per enemy at every pricing (script: `OnBeforeHitAll`,
 * `STAT_SpeedDown`). Slowed is any SPD-reducing debuff (`slowed.ts`). Nihility wearers only.
 */
export const Loop: LightConeModule = {
  kind: 'lightCone',
  id: '20011',
  name: 'Loop',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    return { attackerState: (enemy) => ({ lightConeConditionals: { enemySlowedDmgBuff: certain(slowedChance(battle, enemy)) } }) }
  },
}
