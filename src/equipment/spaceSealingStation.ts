import { setWithoutBehaviour } from './equipment'

/**
 * Space Sealing Station (ornament set 301), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 301`).
 * Summary: 2 pieces, ATK +12% (always on). With SPD 120 or more, ATK +12% more.
 *
 * Registered with `setWithoutBehaviour`: Fribbels evaluates the threshold itself from the wearer's SPD in the kernel
 * (vendor/hsr-optimizer/src/lib/sets/ornaments/SpaceSealingStation.ts), which follows the live value as the script does
 * (`MRelic_301_Main`, `OnAbilityPropertyChange` on Speed). The integration test shows both sides of the threshold.
 */
export const SpaceSealingStation = setWithoutBehaviour({
  type: 'ornament',
  name: 'Space Sealing Station',
  setId: '301',
  reason: "its 120 SPD threshold is evaluated by Fribbels itself from the wearer's SPD",
})
