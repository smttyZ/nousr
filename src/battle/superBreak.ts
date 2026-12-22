import type { UnitId } from '../engine/events'
import type { Battle } from './battle'

/**
 * Super Break DMG: the toughness an attack takes off an enemy that is already Weakness Broken, turned into damage. One place for it,
 * because the game has one rule and every kit that grants it (Harmony Trailblazer, Fugue, The Dahlia, Firefly, Rappa) uses that rule.
 *
 * Sources, at the pinned 4.7 commit: the shared task `DealSuperBreakDamage` (GlobalTaskListTemplate.json) and the battle-wide tally
 * `MStageAbility_BattleCommonRule_SuperBreak_SubOnEnemy` (Level_BattleCommonRule_Ability.json).
 * - A hit's toughness reduction counts only if the enemy was Weakness Broken BEFORE that hit (OnBeforeBeingStanceDamage). The hit that
 *   breaks the enemy does not count; later hits of the same attack do. `HitPart.toughnessHits` says how a part is split into hits.
 * - The exception is a flag that makes an unbroken enemy count too (The Dahlia's Zone): `countUnbroken`.
 * - After the whole attack (OnAfterAttack) each grant deals one instance per enemy: Break DMG x its percentage x toughness / 30. It is
 *   the attacker's damage: their Break Effect, their element. Two grants deal two instances.
 *
 * The price is Fribbels' (`SuperBreakDamageFunction`), asked for one unit of toughness at 100%. A kit keeps Fribbels' own Super Break
 * switches off (the adapter checks), since their amount is not the live one.
 */

/** Toughness, in the profile's units, that one unit of the kernel's price stands for (the script's 30; Fribbels' 10). */
export const SUPER_BREAK_UNIT = 30

/** One enemy an attack took toughness from while it was broken. */
export interface SuperBreakHit {
  /** The member the damage is priced as and credited to. */
  attacker: string
  /** Who acted: the attacker, or its memosprite or summon. */
  actor: UnitId
  enemy: UnitId
}

/** A kit's Super Break percentage for this hit, as a fraction (Fugue: 1). 0 for one that gives none. */
export type SuperBreakRatio = (hit: SuperBreakHit) => number

export class SuperBreak {
  private readonly grants = new Map<string, SuperBreakRatio>()
  private readonly unbroken = new Map<string, (hit: SuperBreakHit) => boolean>()

  constructor(private readonly battle: Battle) {}

  /** Whether anything can deal Super Break DMG in this battle. The kernel is asked for its price only then. */
  get active(): boolean {
    return this.grants.size > 0
  }

  /** Declares who deals Super Break DMG after an attack, and how much. Once per id, usually when the kit is created. */
  grant(id: string, ratio: SuperBreakRatio): void {
    if (this.grants.has(id)) throw new Error(`Super Break grant ${id} is already defined`)
    this.grants.set(id, ratio)
  }

  /** Declares when toughness taken from an enemy that is not Weakness Broken counts as well (The Dahlia's Zone). */
  countUnbroken(id: string, when: (hit: SuperBreakHit) => boolean): void {
    if (this.unbroken.has(id)) throw new Error(`Super Break rule ${id} is already defined`)
    this.unbroken.set(id, when)
  }

  /** Whether a hit on this enemy counts now, before the hit lands. Called by the battle. */
  counts(hit: SuperBreakHit): boolean {
    if (this.battle.enemies.isBroken(hit.enemy)) return true
    for (const when of this.unbroken.values()) if (when(hit)) return true
    return false
  }

  /** The attack is over: every grant deals its instance for the toughness that counted. Called by the battle. Returns the damage. */
  resolve(hit: SuperBreakHit, toughness: number): number {
    let total = 0
    for (const [id, ratio] of this.grants) {
      const share = ratio(hit)
      if (!(share >= 0)) throw new Error(`Super Break grant ${id}: the percentage must not be negative, got ${share}`)
      total += this.deal(hit, share, toughness)
    }
    return total
  }

  /**
   * Deals one instance now, for a kit with its own moment (Rappa: after each hit of her Enhanced Basic ATK; read the toughness from
   * `attackResolved.brokenToughness`). `toughness` is what was taken off, Weakness Break Efficiency included.
   */
  deal(hit: Pick<SuperBreakHit, 'attacker' | 'enemy'>, ratio: number, toughness: number): number {
    if (!(ratio > 0) || !(toughness > 0)) return 0
    if (!this.active) throw new Error('Super Break DMG has no price: declare the grant with `superBreak.grant` when the kit is created (0 if it deals its own)')
    return this.battle.dealSuperBreak(hit.attacker, hit.enemy, (ratio * toughness) / SUPER_BREAK_UNIT)
  }
}
