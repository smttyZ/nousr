import type { UnitId } from '../engine/events'
import type { Modifier } from '../engine/modifiers'
import type { Battle } from './battle'

/**
 * Damage over time that characters and light cones inflict (Jiaoqiu's Ashen Roast, Kafka's Shock, Hysilens's four states), in one
 * place because kits act on each other's: Kafka and Hysilens make every DoT on an enemy deal its damage at once, whoever inflicted
 * it, Hysilens and Black Swan react to every instance, and equipment counts them. DoT from a Weakness Break is not modelled (K7b).
 *
 * A DoT is an ordinary debuff (`Battle.applyDebuff`) whose id was declared here with `define`. The debuff says whether it is there,
 * for how long and with what chance (K22); the definition says what it counts as and how it deals its damage.
 *
 * At the start of an enemy's turn each DoT on it deals once, in the order they were first applied, before that turn's countdown.
 * An instance is priced when it happens, with the inflicter's stats and the enemy's state at that moment, a detonated one too
 * ("DMG equal to 75% of the original DMG" is 75% of what the DoT would deal now).
 */

export type DotType = 'windShear' | 'bleed' | 'burn' | 'shock'

export interface DotDefinition {
  /** What the debuff counts as. Several for a state that counts as more than one (Black Swan's Arcana: all four). */
  types: readonly DotType[]
  /**
   * Deals one instance on `enemy` at `share` of its full damage and returns the damage. Weight it by the debuff's presence; `kernelDot`
   * does. Left out for a DoT whose damage is not modelled: it still counts as a DoT, and deals nothing.
   */
  deal?: (enemy: UnitId, share: number) => number
}

/** Why an instance was dealt: the enemy's turn started, something set it off early, or an effect added an instance of its own. */
export type DotReason = 'turn' | 'detonated' | 'extra'

/** A `deal` for a DoT that Fribbels prices as `attacker`'s 'DOT' ability: `scaling` is the multiple of the scaling stat, read each time. */
export const kernelDot =
  (battle: Battle, attacker: UnitId, id: string, scaling: (enemy: UnitId) => number, hit = 0) =>
  (enemy: UnitId, share: number): number =>
    battle.attack({
      attacker,
      ability: 'DOT',
      // `additional`: nothing may read a DoT as an ally attacking.
      parts: [{ shape: 'single', target: enemy, scaling: scaling(enemy) * share, hit, additional: true, worldWeight: () => battle.presence(enemy, id) }],
    })

export class Dots {
  private readonly definitions = new Map<string, DotDefinition>()

  constructor(private readonly battle: Battle) {}

  /** Declares that the debuff with this id is a DoT. Once per id, usually when the kit is created. */
  define(id: string, definition: DotDefinition): void {
    if (this.definitions.has(id)) throw new Error(`DoT ${id} is already defined`)
    if (definition.types.length === 0) throw new Error(`DoT ${id} needs at least one type`)
    this.definitions.set(id, definition)
  }

  isDot(modifier: Modifier): boolean {
    return modifier.debuff && this.definitions.has(modifier.id)
  }

  /** The DoTs on an enemy, in the order they were first applied. */
  on(enemy: UnitId): Modifier[] {
    return this.battle.timeline.modifiers.on(enemy).filter((m) => this.isDot(m))
  }

  /** The expected number of DoTs on an enemy, from any source (K22). A whole number in a priced world. */
  count(enemy: UnitId): number {
    return this.on(enemy).reduce((sum, m) => sum + this.battle.presence(enemy, m.id), 0)
  }

  /** The probability that an enemy has a DoT, or one of the given type. Exactly 0 or 1 in a priced world. */
  chance(enemy: UnitId, type?: DotType): number {
    return this.battle.anyPresent(enemy, (m) => this.isDot(m) && (type === undefined || this.definitions.get(m.id)!.types.includes(type)))
  }

  /**
   * Makes every DoT now on `enemy` deal `share` of its damage at once (Kafka's "all DoTs currently placed on that enemy immediately
   * produce DMG equal to 75% of the original DMG"). `by` is who set them off; the damage stays each inflicter's own. Durations do not move.
   * With `type`, only the DoTs that count as it (Guinaifen's Ultimate: Burns). Returns the total.
   */
  detonate(enemy: UnitId, share: number, by: UnitId, type?: DotType): number {
    if (!(share >= 0)) throw new Error(`Detonating DoTs: share must not be negative, got ${share}`)
    return this.dealAll(enemy, share, 'detonated', by, type)
  }

  /**
   * Announces an instance of DoT that is not one of the debuffs (Hysilens's "for every 1 instance of DoT taken, deals Physical DoT").
   * `deal` returns its damage; `types` is what it counts as, if anything. Listeners of `dotDealt` must skip reason 'extra' where the text says it "cannot repeatedly trigger".
   */
  extra(enemy: UnitId, source: UnitId, id: string, chance: number, deal: () => number, types: readonly DotType[] = []): number {
    const instance = { enemy, id, types, source, reason: 'extra' as const, share: 1, chance, by: source }
    this.battle.timeline.bus.emit('dotDealing', instance)
    const damage = deal()
    this.battle.timeline.bus.emit('dotDealt', { ...instance, damage })
    return damage
  }

  /** The start of an enemy's turn. Called by the battle. */
  tick(enemy: UnitId): void {
    this.dealAll(enemy, 1, 'turn')
  }

  private dealAll(enemy: UnitId, share: number, reason: DotReason, by?: UnitId, type?: DotType): number {
    let total = 0
    // The list is fixed before the first one deals: a DoT that a reaction adds meanwhile waits for the next time.
    for (const { id, source } of this.on(enemy)) {
      const { deal, types } = this.definitions.get(id)!
      if (type !== undefined && !types.includes(type)) continue
      const chance = this.battle.presence(enemy, id)
      if (deal === undefined || !(chance > 0)) continue
      const instance = { enemy, id, types, source, reason, share, chance, ...(by !== undefined && { by }) }
      this.battle.timeline.bus.emit('dotDealing', instance)
      const damage = deal(enemy, share)
      total += damage
      this.battle.timeline.bus.emit('dotDealt', { ...instance, damage })
    }
    return total
  }
}
