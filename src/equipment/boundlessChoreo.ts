import { certain } from '../battle/battle'
import { isDefDownState } from './defDownStates'
import type { LightConeModule } from './equipment'
import { isSlow } from './slowed'

/**
 * Boundless Choreo (21044), from `node tools/gamedata/lc-text.mjs 21044`; script `--lc 21044`; Fribbels `4star/BoundlessChoreo.ts`.
 * Text: "Increase the wearer's CRIT Rate by 8% (10 / 12 / 14 / 16%). The wearer deals 24% (30 / 36 / 42 / 48%) more CRIT DMG to
 * enemies that are currently Slowed or have reduced DEF."
 *
 * CRIT Rate is always on (Fribbels adds it). `enemyDefReducedSlowed` is on by default in Fribbels; this module supplies it per enemy
 * (script: `OnBeforeHitAll`, `STAT_SpeedDown` or `STAT_DefenceDown`). DEF reductions are those listed in `defDownStates.ts`.
 * Nihility wearers only.
 */
export const BoundlessChoreo: LightConeModule = {
  kind: 'lightCone',
  id: '21044',
  name: 'Boundless Choreo',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    return {
      attackerState: (enemy) => ({
        lightConeConditionals: { enemyDefReducedSlowed: certain(battle.anyPresent(enemy, (m) => isSlow(m) || isDefDownState(m))) },
      }),
    }
  },
}
