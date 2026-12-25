import { lightConeWithoutBehaviour } from './equipment'

/**
 * Perfect Timing (21014), from the 4.7.0 in-game text (`lc-text.mjs 21014`) and script (`ability-script.mjs --lc 21014`).
 * Text: Effect RES +16% (20/24/28/32%) and Outgoing Healing equal to 33% (36/39/42/45%) of Effect RES, at most 15%
 * (18/21/24/27%). Both are always on: Fribbels adds the Effect RES and derives the healing from the wearer's live Effect RES
 * (switch `resToHealingBoost`, default on, capped), so nothing is left for the timeline.
 */
export const PerfectTiming = lightConeWithoutBehaviour({
  id: '21014',
  name: 'Perfect Timing',
  reason: 'the Effect RES is always on and Fribbels derives the Outgoing Healing from the live Effect RES, capped',
})
