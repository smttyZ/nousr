import type { Modifier } from '../engine/modifiers'

/**
 * Which enemy debuffs are a "DEF reduction state", by modifier id, for the effects that read it (Divine-Querying Master Smith).
 * A modifier has no DEF tag of its own, so every DEF-reducing debuff the simulator applies is listed here: add a new one with the
 * kit or module that applies it. An id is either exactly the entry or the entry followed by `:<applier>`.
 */
export const BALEFIRE_BIND = 'mortenax_blade.balefire_bind'
const DEF_DOWN = [
  BALEFIRE_BIND,
  'silver_wolf.ult_def',
  'silver_wolf.bug_def',
  'pela.exposed',
  'pela.technique_def',
  'hysilens.zone_def',
  'blackSwan.def_down',
  'sparkle.e2_def_down',
  'lingsha.e1_def_down',
  'misha.e2_def_down',
  'fugue.def_down',
  'theDahlia.wilt',
  'welt.weightless',
  'anaxa.e1_def_down',
  'ashveil.bait_def_down',
  'lightcone.21015.ensnared',
  'lightcone.23041.smelt_def',
  'lightcone.23043.bamboozle',
  'lightcone.23043.theft',
]

export const isDefDownState = (modifier: Modifier): boolean =>
  modifier.debuff && DEF_DOWN.some((id) => modifier.id === id || modifier.id.startsWith(`${id}:`))
