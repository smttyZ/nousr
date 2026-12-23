import { lightConeWithoutBehaviour } from './equipment'

/**
 * Return to Darkness (21031), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21031`) and script
 * (`ability-script.mjs --lc 21031`). The Hunt. "Increases the wearer's CRIT Rate by 12% (to 24%). After a CRIT Hit, there is a 16%
 * (to 32%) fixed chance to dispel 1 buff on the target enemy."
 *
 * The CRIT Rate is a stat Fribbels adds. Enemies carry no buffs here, so the dispel has nothing to act on.
 */
export const ReturnToDarkness = lightConeWithoutBehaviour({
  id: '21031',
  name: 'Return to Darkness',
  reason: 'always-on CRIT Rate that Fribbels adds; its dispel has no enemy buff to remove',
})
