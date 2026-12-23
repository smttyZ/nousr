import { lightConeWithoutBehaviour } from './equipment'

/**
 * A Little Getaway (21066), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21066`) and script
 * (`ability-script.mjs --lc 21066`). Elation. "Increases the wearer's Elation by 20% (to 40%). During the use of Elation Skill by
 * the wearer, ignores 8% (to 16%) of the target's DEF."
 *
 * Fribbels adds the Elation, and its switch `elationSkillDefPen` (on by default) gives the DEF ignore to Elation Skill damage
 * only, which is what "during the use" covers (script: from before the Elation Skill to after it).
 */
export const ALittleGetaway = lightConeWithoutBehaviour({
  id: '21066',
  name: 'A Little Getaway',
  reason: 'always-on Elation, and a DEF ignore Fribbels already limits to Elation Skills',
})
