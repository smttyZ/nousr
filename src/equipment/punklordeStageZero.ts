import { setWithoutBehaviour } from './equipment'

/**
 * Punklorde Stage Zero (ornament set 325), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 325`) and the game's
 * script (`Ability53251`, `MRelic_325_Main`). 2-piece: Elation +8%; when the wearer's Elation first reaches 40% / 80% in combat,
 * CRIT DMG +20% / +32%. Nothing here depends on who wears it.
 *
 * Fribbels adds the Elation and checks the wearer's current Elation on every calculation, so there is nothing for the timeline
 * to track and no switch to set.
 *
 * NOT MODELLED: the latch. The script sets a flag the first time a threshold is reached and keeps the CRIT DMG for the rest of
 * the battle; Fribbels drops it if Elation later falls below the threshold (a temporary Elation buff running out).
 */
export const PunklordeStageZero = setWithoutBehaviour({
  type: 'ornament',
  name: 'Punklorde Stage Zero',
  setId: '325',
  reason: 'Fribbels adds the Elation and the CRIT DMG from the wearer\'s current Elation; only the once-reached latch is left out',
})
