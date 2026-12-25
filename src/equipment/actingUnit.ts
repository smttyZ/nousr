import type { Battle } from '../battle/battle'

/**
 * The unit whose own state decides a per-ally buff of `owner`'s damage: the memosprite of `owner` that is acting right now,
 * else `owner`. A memosprite's hits are priced as its owner's (the same reading as `memorysCurtainNeverFalls.ts`).
 */
export function actingUnit(battle: Battle, owner: string): string {
  const acting = battle.timeline.activeTurn?.unit
  return acting !== undefined && battle.isMemosprite(acting) && battle.ownerOf(acting) === owner ? acting : owner
}
