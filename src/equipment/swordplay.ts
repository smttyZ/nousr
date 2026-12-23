import type { Battle, HitPart } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Swordplay (light cone 21010), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21010`) and the script
 * (`ability-script.mjs --lc 21010`): for each time the wearer hits the same target, DMG +8% (superimposition 1), at most
 * 5 times; gone when the wearer changes targets.
 *
 * The script counts single hits: a hit on a new target gets nothing and starts the count, each later hit on it gets one
 * stack more. The module gives the kernel the count for the enemy being priced (Fribbels `sameTargetHitStacks`, whose
 * default of 5 would otherwise be always on) and adds an attack's hits after it: one per part, or per entry of the
 * part's `toughnessHits` (the script's hit split).
 *
 * APPROXIMATION: every hit of one attack is priced with the count the attack started with, so the hits within an attack
 * do not see each other's stacks (at most 5 stacks, only while the count builds up).
 *
 * A wearer of another Path than The Hunt gets nothing (Fribbels' switch is held at 0).
 *
 * IN-GAME CHECK: an attack on several enemies. The hits alternate between targets, so the count is read as restarting:
 * afterwards the last enemy in standing order holds its own hits of that attack.
 * IN-GAME CHECK: whether Additional DMG instances count as hits (read: no).
 */
export const MAX_STACKS = 5

/** Hits each enemy takes from the parts. Additional DMG is left out. */
function hitsByEnemy(battle: Battle, parts: readonly HitPart[]): Map<UnitId, number> {
  const out = new Map<UnitId, number>()
  const add = (enemy: UnitId, n: number) => out.set(enemy, (out.get(enemy) ?? 0) + n)
  for (const part of parts) {
    if (!(part.scaling > 0) || part.additional) continue
    const n = part.toughnessHits?.length ?? 1
    switch (part.shape) {
      case 'single':
        add(part.target ?? battle.primary, n)
        break
      case 'blast': {
        const target = part.target ?? battle.primary
        add(target, n)
        if (part.adjacent > 0) for (const neighbour of battle.adjacentEnemies(target)) add(neighbour, n)
        break
      }
      case 'aoe':
        for (const enemy of battle.enemies.ids) add(enemy, n)
        break
      case 'bounce':
        for (const enemy of battle.enemies.ids) add(enemy, part.hits / battle.enemies.ids.length)
        break
    }
  }
  return out
}

export const Swordplay: LightConeModule = {
  kind: 'lightCone',
  id: '21010',
  name: 'Swordplay',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Hunt') return { attackerState: () => ({ lightConeConditionals: { sameTargetHitStacks: 0 } }) }
    let target: UnitId | undefined
    let count = 0

    battle.timeline.bus.on('attackResolved', (attack) => {
      if (attack.attacker !== me || attack.ability === 'EXTRA') return
      const hits = hitsByEnemy(battle, attack.parts)
      if (hits.size === 0) return
      const only = hits.size === 1
      const last = battle.enemies.ids.filter((enemy) => hits.has(enemy)).at(-1)!
      count = Math.min(MAX_STACKS, (only && last === target ? count : 0) + Math.round(hits.get(last)!))
      target = last
    })

    return {
      attackerState: (enemy) => ({ lightConeConditionals: { sameTargetHitStacks: enemy === target ? count : 0 } }),
    }
  },
}
