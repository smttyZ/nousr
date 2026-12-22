import type { Battle } from '../battle/battle'

/**
 * The chance that an ally was attacked at least once by one enemy attack, from its `allyHit` event (`hits` is the expected
 * number of hits it took). For "when attacked" effects, which fire once per attack and not once per hit. A single, blast or
 * AoE attack hits an ally at most once, so the expected hits are the chance; a bounce of n hits on a share p = hits / n of
 * the aggro reaches the ally with 1 - (1 - p)^n. Shared by Aventurine's Talent and Moment of Victory.
 */
export function attackedChance(battle: Battle, hit: { attack: string, hits: number }): number {
  const attack = battle.enemies.profile.pattern.find((a) => a.id === hit.attack)
  if (attack !== undefined && attack.target === 'bounce' && attack.hits > 0) {
    return 1 - (1 - Math.min(1, hit.hits / attack.hits)) ** attack.hits
  }
  return Math.min(1, Math.max(0, hit.hits))
}
