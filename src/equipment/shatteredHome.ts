import type { LightConeModule } from './equipment'

/**
 * Shattered Home (20009), from `node tools/gamedata/lc-text.mjs 20009`; script `--lc 20009`; Fribbels `3star/ShatteredHome.ts`.
 * Text: "The wearer deals 20% (25 / 30 / 35 / 40%) more DMG to enemy targets whose HP percentage is greater than 50%."
 *
 * Fribbels' `enemyHp50Buff` is on by default; this module supplies it from the attacked enemy's current HP at each pricing (script:
 * `OnBeforeHitAll`, `ByCompareHPRatio` Greater), so it needs an enemy profile with "hp". Destruction wearers only.
 */
export const ShatteredHome: LightConeModule = {
  kind: 'lightCone',
  id: '20009',
  name: 'Shattered Home',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Destruction') return {}
    return {
      attackerState: (enemy) => {
        const { current, max } = battle.enemyHp(enemy)
        return { lightConeConditionals: { enemyHp50Buff: current > 0.5 * max } }
      },
    }
  },
}
