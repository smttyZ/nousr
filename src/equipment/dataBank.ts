import { lightConeWithoutBehaviour } from './equipment'

/**
 * Data Bank (20006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20006`) and script (`ability-script.mjs --lc 20006`).
 * Erudition. "Increases DMG dealt by the wearer's Ultimate by 28% (to 56%)."
 *
 * No condition (script: every hit of type Ultra). Fribbels' switch `ultDmgBuff`, on by default, is right for the whole battle.
 */
export const DataBank = lightConeWithoutBehaviour({
  id: '20006',
  name: 'Data Bank',
  reason: 'its Ultimate DMG is always on and Fribbels applies it',
})
