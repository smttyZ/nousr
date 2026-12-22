import type { Battle } from '../battle/battle'
import type { EngineEvents } from '../engine/events'

/**
 * The probability that an `allyHit` event's ally was hit at least once by that attack. `hits` is the expected number of
 * hits, which for a single, blast or AoE attack is already that probability (the main target and the neighbours of a blast
 * are disjoint choices). A bounce of n hits with share h / n per hit reaches the ally with 1 - (1 - h / n)^n.
 */
export function allyHitChance(battle: Battle, hit: Pick<EngineEvents['allyHit'], 'attack' | 'hits'>): number {
  const attack = battle.enemies.profile.attacks.find((a) => a.id === hit.attack)
  if (attack?.target !== 'bounce') return Math.min(1, hit.hits)
  return 1 - (1 - Math.min(1, hit.hits / attack.hits)) ** attack.hits
}
