import { setWithoutBehaviour } from './equipment'

/**
 * Talia: Kingdom of Banditry (set 307), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 307`) and its
 * script (`ability-script.mjs --set 307`). 2 pieces: Break Effect +16%, and +20% more while the wearer's SPD is 145 or higher.
 * The script watches the SPD property (`OnAbilityPropertyChange`, greater or equal), so it follows the live SPD. Fribbels does
 * the same inside its calculation (`TaliaKingdomOfBanditryConditional`, SPD >= 145), on the SPD of the request, so there is
 * nothing for a module to supply.
 */
export const TaliaKingdomOfBanditry = setWithoutBehaviour({
  type: 'ornament',
  name: 'Talia: Kingdom of Banditry',
  setId: '307',
  reason: 'its one conditional is a SPD threshold that Fribbels evaluates itself',
})
