import type { UnitId } from '../engine/events'
import type { Battle } from './battle'

/**
 * For tests: has an untargetable summon of `owner`'s (Lightning-Lord, the Souldragon) do `act` on a turn of its own, the way the battle
 * runs one, then stops the battle there. A summon's turn only exists inside `Battle.run`, so this starts it: use it once per battle, last.
 */
export function onSummonTurn(battle: Battle, owner: UnitId, act: () => void): void {
  const stop = new Error('the summon has acted')
  battle.addSummon({ id: `${owner}.summon`, owner, baseSpd: 1e6, takeTurn: () => { act(); throw stop } })
  try {
    battle.run()
  } catch (error) {
    if (error !== stop) throw error
  }
}
