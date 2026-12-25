import { setWithoutBehaviour } from './equipment'

/**
 * Cosmic Life Sciences Institute (328), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 328`) and the script
 * (`Ability53281`). 2-piece: on entering combat, with Max Energy of 200 or more, DMG +0.2% per point above 200, up to 32%.
 * The value is fixed for the battle and Fribbels derives it from the wearer's Max Energy, so there is nothing to track.
 * NOT MODELLED: a Max Energy raised by another effect before combat.
 */
export const CosmicLifeSciencesInstitute = setWithoutBehaviour({
  type: 'ornament',
  name: 'Cosmic Life Sciences Institute',
  setId: '328',
  reason: "fixed at battle start from Max Energy, which Fribbels reads itself (CosmicLifeSciencesInstitute.ts, p2x)",
})
