import type { LightConeModule } from './equipment'

/**
 * The Birth of the Self (21006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21006`) and the script
 * (`ability-script.mjs --lc 21006`).
 * Summary: the wearer's Follow-Up ATK DMG +24% (30 to 48%), and as much again against an enemy at 50% HP or less.
 *
 * The first half is always on and Fribbels adds it. `enemyHp50FuaBuff` follows the attacked enemy's current HP at each
 * pricing (`OnBeforeHitAll`, `ByCompareHPRatio` LessEqual), so it needs an enemy profile with "hp". A wearer of another Path
 * gets nothing.
 */
export const TheBirthOfTheSelf: LightConeModule = {
  kind: 'lightCone',
  id: '21006',
  name: 'The Birth of the Self',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Erudition') return {}
    return {
      attackerState: (enemy) => {
        const { current, max } = battle.enemyHp(enemy)
        return { lightConeConditionals: { enemyHp50FuaBuff: current <= 0.5 * max } }
      },
    }
  },
}
