import { lightConeWithoutBehaviour } from './equipment'

/**
 * A Dream Scented in Wheat (21060), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21060`) and script
 * (`ability-script.mjs --lc 21060`). Erudition. "Increases the wearer's CRIT Rate by 12% (to 20%). The Ultimate DMG and Follow-Up
 * ATK DMG dealt by the wearer increase by 24% (to 40%)."
 *
 * No condition (script: every hit of type Ultra or Insert). Fribbels adds the CRIT Rate, and its switch `ultFuaDmgBoost`, on by
 * default, is right for the whole battle.
 */
export const ADreamScentedInWheat = lightConeWithoutBehaviour({
  id: '21060',
  name: 'A Dream Scented in Wheat',
  reason: 'its CRIT Rate and Ultimate / Follow-Up DMG are always on and Fribbels applies both',
})
