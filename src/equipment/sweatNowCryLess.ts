import type { LightConeModule } from './equipment'

/**
 * Sweat Now, Cry Less (21052), from `node tools/gamedata/lc-text.mjs 21052`; script `--lc 21052`; Fribbels `4star/SweatNowCryLess.ts`.
 * Text: "Increases the wearer's CRIT Rate by 12% (to 20%). When the wearer's memosprite is on the field, increases the DMG dealt by
 * the wearer and their memosprite by 24% (27 / 30 / 33 / 36%)."
 *
 * CRIT Rate is always on (Fribbels adds it). Fribbels' `dmgBoost` is on by default; this module supplies whether a memosprite of the
 * wearer's is on the field. Remembrance wearers only.
 */
export const SweatNowCryLess: LightConeModule = {
  kind: 'lightCone',
  id: '21052',
  name: 'Sweat Now, Cry Less',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    return { attackerState: () => ({ lightConeConditionals: { dmgBoost: battle.memospritesOf(me).length > 0 } }) }
  },
}
