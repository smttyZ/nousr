import type { LightConeModule } from './equipment'

/**
 * Cruising in the Stellar Sea (24001), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 24001`) and script
 * (`ability-script.mjs --lc 24001`). CRIT Rate +8% (to 16% at S5), always on. Against an enemy at 50% HP or less, the same
 * again (the script's OnBeforeHitAll compares the defender's HP ratio, at or below). On defeating an enemy, ATK +20% (to 40%).
 *
 * - The passive CRIT Rate is added by Fribbels. The module supplies the extra one from the enemy's live HP.
 * - Enemies never die here, so the defeat ATK buff is never on. Fribbels' default for it is on, so the module turns it off.
 */

const HP_THRESHOLD = 0.5

export const CruisingInTheStellarSea: LightConeModule = {
  kind: 'lightCone',
  id: '24001',
  name: 'Cruising in the Stellar Sea',

  create(battle) {
    return {
      attackerState: (enemy) => {
        const { current, max } = battle.enemyHp(enemy)
        return { lightConeConditionals: { enemyHp50CrBoost: current <= HP_THRESHOLD * max, enemyDefeatedAtkBuff: false } }
      },
    }
  },
}
