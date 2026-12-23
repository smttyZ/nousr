import { lightConeWithoutBehaviour } from './equipment'

/**
 * See You at the End (21062), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21062`) and script
 * (`ability-script.mjs --lc 21062`). The Hunt. "Increases the wearer's CRIT DMG by 24% (to 40%). The Skill DMG and Follow-Up ATK
 * DMG dealt by the wearer increase by 24% (to 40%)."
 *
 * No condition and no timing (script: every hit of type BPSkill or Insert). Fribbels adds the CRIT DMG, and its switch
 * `skillFuaDmgBoost`, on by default, is right for the whole battle.
 */
export const SeeYouAtTheEnd = lightConeWithoutBehaviour({
  id: '21062',
  name: 'See You at the End',
  reason: 'its CRIT DMG and Skill / Follow-Up DMG are always on and Fribbels applies both',
})
