import { setWithoutBehaviour } from './equipment'

/**
 * Belobog of the Architects (set 304), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 304`) and its ability
 * script (`ability-script.mjs --set 304`). 2 pieces (an ornament): DEF +15%; with 50% Effect Hit Rate or more, another 15%.
 *
 * - DEF +15%: always on. Fribbels adds it itself (`p2c`).
 * - The second 15%: a threshold on the wearer's Effect Hit Rate, which the script follows continuously. Fribbels evaluates it
 *   itself (dynamic conditional `BelobogOfTheArchitectsConditional`), so there is nothing to supply.
 *
 * NOT MODELLED: the second 15% in the DEF the party takes damage with, where that is read from the build's basic stats and not
 * from the kernel's in-combat stats.
 */
export const BelobogOfTheArchitects = setWithoutBehaviour({
  type: 'ornament',
  name: 'Belobog of the Architects',
  setId: '304',
  reason:
    'the DEF +15% is always on and Fribbels adds it; the further 15% at 50% Effect Hit Rate is a threshold Fribbels evaluates ' +
    'itself (dynamic conditional, no setConditionals key)',
})
