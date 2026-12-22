import { setWithoutBehaviour } from './equipment'

/**
 * Firmament Frontline: Glamoth (ornament set 311), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 311`).
 * Summary: 2 pieces, ATK +12% (always on). With SPD 135 / 160 or more, the wearer's DMG +12% / +18%.
 *
 * Registered with `setWithoutBehaviour`: Fribbels evaluates both thresholds itself from the wearer's SPD in the kernel
 * (vendor/hsr-optimizer/src/lib/sets/ornaments/FirmamentFrontlineGlamoth.ts), which follows the live value as the script
 * does (`MRelic_311_Main`, `OnAbilityPropertyChange` on Speed). The integration test shows both steps.
 */

export const FirmamentFrontlineGlamoth = setWithoutBehaviour({
  type: 'ornament',
  name: 'Firmament Frontline: Glamoth',
  setId: '311',
  reason: "its 135 / 160 SPD thresholds are evaluated by Fribbels itself from the wearer's SPD",
})
