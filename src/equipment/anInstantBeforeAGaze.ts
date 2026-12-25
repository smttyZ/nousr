import { lightConeWithoutBehaviour } from './equipment'

/**
 * An Instant Before a Gaze (23018), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23018`) and script
 * (`ability-script.mjs --lc 23018`).
 * CRIT DMG +36% (S1; a stat Fribbels adds). The Ultimate's DMG +0.36% (S1) per point of the wearer's Max Energy, 180 at most: the
 * script reads Max Energy at the start and adds the DMG to Ultimate hits only. Fribbels does the same from the character's Max
 * Energy (`maxEnergyDmgBoost`, on by default), so there is nothing to track.
 */
export const AnInstantBeforeAGaze = lightConeWithoutBehaviour({
  id: '23018',
  name: 'An Instant Before a Gaze',
  reason: 'the CRIT DMG is a stat and the Ultimate DMG follows the fixed Max Energy, which Fribbels derives itself',
})
