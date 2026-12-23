import type { Battle } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { Modifier } from '../engine/modifiers'

/** "Slowed" is any SPD-reducing debuff (the game's `STAT_SpeedDown` flag), Imprisonment included. As Dan Heng and Welt read it. */
export const isSlow = (modifier: Modifier): boolean => modifier.debuff && (modifier.spdPct < 0 || modifier.spdFlat < 0)

/** The chance that the enemy is Slowed. Exactly 0 or 1 in a priced world. */
export const slowedChance = (battle: Battle, enemy: UnitId): number => battle.anyPresent(enemy, isSlow)
