import { lightConeWithoutBehaviour } from './equipment'

/**
 * Cornucopia (20001), from the 4.7.0 in-game text (`lc-text.mjs 20001`) and script (`ability-script.mjs --lc 20001`).
 * Text: "When the wearer uses their Skill or Ultimate, their Outgoing Healing increases by 12% (15/18/21/24%)."
 * The script adds it before the use and removes it after (`OnBeforeSkillUse` / `OnAfterSkillUse`), so it covers that use only.
 * Fribbels' switch `healingBuff` (default on) reaches heal hits tagged Skill or Ultimate only, so the default is right.
 *
 * IN-GAME CHECK: whether a heal of another kind made during the Skill or Ultimate (a Talent's) gets the bonus. No.
 */
export const Cornucopia = lightConeWithoutBehaviour({
  id: '20001',
  name: 'Cornucopia',
  reason: 'Fribbels applies the Outgoing Healing to Skill and Ultimate heals only, which is exactly when the script has it',
})
