import { lightConeWithoutBehaviour } from './equipment'

/**
 * See You at the World's End! (22009), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22009`) and script
 * (`ability-script.mjs --lc 22009`). Elation. "For every Elation character on the team, increase the wearer's CRIT DMG by 6% (to
 * 10%). When Aeon Aha is on the field, the wearer's CRIT DMG additionally increases by 12% (to 20%)."
 *
 * Both are read once, on entering battle (script: `OnEnterBattle`). Fribbels derives both from the team it is given (it counts the
 * Elation characters and looks for Aha, id 1511), so there is nothing to supply.
 */
export const SeeYouAtTheWorldsEnd = lightConeWithoutBehaviour({
  id: '22009',
  name: "See You at the World's End!",
  reason: 'its CRIT DMG depends only on the team, which Fribbels counts itself',
})
