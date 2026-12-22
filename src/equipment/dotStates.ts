import type { Modifier } from '../engine/modifiers'

/**
 * Which enemy debuffs are DoT states, by modifier id, for the effects that read them (Those Many Springs' Cornered,
 * Prisoner in Deep Confinement's DEF ignore). A modifier has no DoT tag of its own, so every DoT-like debuff the
 * simulator applies is listed here: add a new one with the kit or module that applies it. Ids end in `:<applier>`.
 * Weakness Break DoTs are not modelled at all (DESIGN.md, K7b).
 */
export const ASHEN_ROAST = 'jiaoqiu.ashen_roast'
/** Trend of the Universal Market's Burn. */
const TREND_BURN = 'lightcone.21016.burn'

export const isDotState = (modifier: Modifier): boolean =>
  modifier.debuff && [ASHEN_ROAST, TREND_BURN].some((id) => modifier.id.startsWith(`${id}:`))
