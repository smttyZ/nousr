import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * A Secret Vow (21012), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21012`) and its ability script
 * (`ability-script.mjs --lc 21012`). Destruction. DMG +20% (to 40%) is always on and Fribbels adds it. The wearer also deals
 * that much more again to enemies whose current HP percentage is equal to or higher than the wearer's: Fribbels'
 * `enemyHpHigherDmgBoost`, read here per enemy at every pricing (script: before each hit).
 *
 * A profile with no HP has enemies that never lose any, so they count as full.
 *
 * The comparison is made on expected HP (DESIGN.md, thresholds on expected values).
 */

const EPS = 1e-9

export const ASecretVow: LightConeModule = {
  kind: 'lightCone',
  id: '21012',
  name: 'A Secret Vow',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Destruction') return {}
    const { party, enemies } = battle

    const higher = (enemy: UnitId): boolean => {
      const unit = party.get(me)
      const share = enemies.profile.hp === undefined ? 1 : enemies.hp(enemy) / enemies.maxHp(enemy)
      return share >= unit.hp / unit.maxHp - EPS
    }

    return {
      attackerState: (enemy) => ({ lightConeConditionals: { enemyHpHigherDmgBoost: higher(enemy) } }),
    }
  },
}
