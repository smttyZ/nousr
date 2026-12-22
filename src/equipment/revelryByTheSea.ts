import { setWithoutBehaviour } from './equipment'

/**
 * Revelry by the Sea (set 322), an ornament, from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 322`).
 * Summary: 2 pieces, ATK +12%; while the wearer's ATK is at least 2400 / 3600, its DoT DMG +12% / 24%.
 *
 * Registered with `setWithoutBehaviour`: Fribbels adds the ATK and evaluates the thresholds itself on the wearer's in-combat ATK
 * (`sets/ornaments/RevelryByTheSea.ts`, `p2t`, `>=`), with no conditional to supply. The script agrees: it follows ATK as it changes.
 */
export const RevelryByTheSea = setWithoutBehaviour({
  type: 'ornament',
  name: 'Revelry by the Sea',
  setId: '322',
  reason: "its DoT DMG thresholds are a continuous function of the wearer's in-combat ATK that Fribbels evaluates itself",
})
