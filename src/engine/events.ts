import type { HitPart } from '../battle/battle'
import type { Modifier } from './modifiers'

export type UnitId = string

/** Why an enemy's turn passed without an action. */
export type SkipReason = 'frozen' | 'sublimation' | 'breakExtended'

/** One turn of one unit. The same object is passed to turnStart, the turn handler and turnEnd. */
export interface TurnInfo {
  unit: UnitId
  /** Counts every turn taken by anyone in the battle, from 1. */
  serial: number
  /** Counts this unit's own turns, from 1. */
  index: number
  /** Elapsed action value when the turn happens. */
  at: number
  /** Cycle the turn falls in. The first cycle is 1. */
  cycle: number
  /** True for an extra turn (`Timeline.grantExtraTurn`): taken outside the gauge, right after an action. Absent otherwise. */
  extra?: true
}

/**
 * Every event the simulator can emit, with its payload.
 * Steps 5 and 6 add the kit-facing events from DESIGN.md here (attack, Ultimate, follow-up,
 * debuff applied, SP spent, HP lost, energy gained).
 */
export interface EngineEvents {
  battleStart: { at: number }
  cycleStart: { cycle: number, startsAt: number, endsAt: number }
  cycleEnd: { cycle: number, at: number }
  /** The unit's gauge is still 0 here; it refills right after this event, before the unit acts. */
  turnStart: TurnInfo
  turnEnd: TurnInfo
  unitAdded: { unit: UnitId, at: number }
  unitRemoved: { unit: UnitId, at: number }
  /** `Timeline.suspend`: the unit left the order but keeps its gauge. */
  unitSuspended: { unit: UnitId, at: number }
  /** `Timeline.resume`: the unit is back in the order with `gauge`. */
  unitResumed: { unit: UnitId, at: number, gauge: number }
  gaugeChanged: { unit: UnitId, before: number, after: number, cause: 'advance' | 'delay' }
  modifierApplied: { modifier: Modifier, previous: Modifier | undefined }
  modifierRemoved: { modifier: Modifier, reason: 'expired' | 'removed' | 'unitRemoved' }

  // ---- HP, shields, energy (src/battle/party.ts). Amounts are expected values and can be fractional.
  /**
   * HP actually lost, after shields. `cause` is 'damage' for a hit and 'consume' for HP a unit
   * spends itself. `source` is who caused it.
   */
  hpLost: { unit: UnitId, amount: number, cause: 'damage' | 'consume', source: UnitId }
  /** `amount` is HP actually restored; `overheal` is the part that did not fit under max HP. */
  healed: { unit: UnitId, amount: number, overheal: number, source: UnitId }
  /** `amount` is energy actually added, after Energy Regeneration Rate and the cap. */
  energyGained: { unit: UnitId, amount: number }
  /** Energy that did not fit under the cap, after Energy Regeneration Rate, for a kit that keeps it (Mortenax Blade stores up to 80). */
  energyOverflowed: { unit: UnitId, amount: number }
  unitDowned: { unit: UnitId, at: number }
  /**
   * A knockdown guard (`Party.addKnockdownGuard`) held `unit` at `hp` instead of letting it be downed. `hpLost` for the
   * blow came just before it. `by` is the guard's id, `source` who caused the loss.
   */
  knockdownPrevented: { unit: UnitId, hp: number, by: string, source: UnitId }
  /**
   * A shield was applied or refreshed upward (`Party.setShield`): `amount` is the new value of the shield stored under `key`,
   * `previous` what that key held before (0 for a new one). `source` is who provided it (the shielded unit itself when the
   * caller did not say). Not emitted when a shield is removed, lowered, or set to the amount it already has.
   */
  shieldGranted: { unit: UnitId, key: string, amount: number, previous: number, source: UnitId }
  /**
   * A memosprite's HP reached 0 (src/battle/party.ts). The battle removes it and then emits `memospriteRemoved`. It is NOT a
   * `unitDowned`: a memosprite is not a character, so it never fails the "no downed characters" objective.
   */
  memospriteDefeated: { unit: UnitId, at: number }
  /** A memosprite joined the field (`Battle.addMemosprite`). */
  memospriteAdded: { unit: UnitId, owner: UnitId, at: number }
  /** A memosprite left the field: its HP reached 0, its owner was downed, or its kit removed it. */
  memospriteRemoved: { unit: UnitId, owner: UnitId, reason: 'hp' | 'ownerDowned' | 'removed', at: number }
  /**
   * Damage moved from one ally to another by a redirect rule (`Party.addRedirect`; Fu Xuan's Matrix of Prescience).
   * `amount` is what `from` would have taken and `to` is given instead (before `to`'s shields). `source` is the attacker.
   */
  damageRedirected: { from: UnitId, to: UnitId, amount: number, source: UnitId }
  /**
   * A backup rule (`Party.addBackup`; Netherwing) made `by` bear HP loss that `unit` could not: `unit` was held at 1 HP, `excess`
   * is the part of the loss it did not take, `requested` is `excess` times the rule's multiplier, `lost` is what `by` actually
   * lost. `by`'s own `hpLost` event comes just before this one (source: the original cause), so listeners that only count
   * hpLost see both the covered unit's and the backup's loss.
   */
  hpBorne: { unit: UnitId, by: UnitId, excess: number, requested: number, lost: number, cause: 'damage' | 'consume', source: UnitId }

  // ---- ally actions (src/battle/battle.ts)
  /**
   * An action (`actionUsed`) is about to start. For what applies "when X uses its Skill / launches a Follow-Up ATK" and so already
   * holds for that action's own damage (the game's `OnBeforeSkillUse` and `OnBeforeAttack`). What it hit is not known yet.
   */
  actionStarted: Pick<EngineEvents['actionUsed'], 'actor' | 'owner' | 'summon' | 'action' | 'kind' | 'followUp'>
  /** An ally that has left the field (`Party.setDeparted`) would have acted now: its action did not happen. */
  actionPrevented: Pick<EngineEvents['actionUsed'], 'actor' | 'action' | 'kind'>
  /**
   * An ally finished a Basic ATK, Skill, Ultimate or follow-up. `debuffed` lists the enemies it put a
   * debuff on. `serial` numbers actions from 1.
   *
   * Two views of "who was hit" (DESIGN.md, K17):
   * - `enemiesHit` is the set of enemies the action COULD have hit: every enemy any part of it reaches,
   *   including every enemy a random-target part (a bounce, Lightning-Lord's hits) may land on. Use it where
   *   the set itself matters (candidates for a choice, "does any hit enemy carry X").
   * - `hitChance` is, per enemy of that set, the probability that the action hit it at least once. A
   *   single, blast or AoE part hits with probability 1. Each random hit lands on a given enemy with
   *   probability 1/N (a blast's splash also reaches the neighbours of the chosen enemy); an enemy missed by all
   *   random hits has probability the product of (1 - p) over the hits, and any deterministic hit makes it 1.
   *   `expectedEnemiesHit` is the sum of `hitChance`: use it for every effect that counts "per enemy hit".
   *   For 3 random single hits on 5 enemies it is 5 x (1 - (4/5)^3) = 2.44, while `enemiesHit` has all 5.
   */
  actionUsed: {
    actor: UnitId
    /**
     * Set when the actor is a memosprite: the member that owns it. The damage is priced as, and credited to, the owner
     * (`damageDealt.attacker` is the owner); `actor` is the memosprite so the log shows who acted.
     */
    owner?: UnitId
    /**
     * Set when an untargetable summon did this on its own turn (Lightning-Lord, the Souldragon), which the log books under its owner.
     * The game's scripts leave these out of "after an ally attacks" (`RemoveBattleEvent`), so a listener for that skips them.
     */
    summon?: UnitId
    action: string
    /**
     * 'trigger' is something an ally's effect does on its own that is not an attack (Jiaoqiu's Zone adding a stack when an
     * enemy acts). It is an action so that listeners see its debuffs, but it is not a Follow-Up ATK and no action count has it.
     */
    kind: 'basic' | 'skill' | 'ultimate' | 'followUp' | 'elationSkill' | 'trigger'
    /**
     * Whether the game counts it as launching a Follow-Up ATK: every action of kind 'followUp', and those a kit's text also calls
     * one ("is considered as launching a Follow-Up ATK", `Battle.countAsFollowUp`: Feixiao's Ultimate). A listener for "after a
     * Follow-Up ATK" reads this, not `kind`.
     */
    followUp: boolean
    serial: number
    /** Action value when the action started (`timeline.now`). */
    at: number
    /** Cycle the action started in (the timeline's own count, which keeps counting past the battle's last cycle). */
    cycle: number
    /**
     * Damage booked while this action was the innermost one in progress: what resolved inside it, Break DMG included. Damage
     * a unit deals in reaction to this action (Tribbie's Additional DMG, listened for on `actionUsed`) is booked after the action
     * has ended and is added to it (K35), as is a reaction to that reaction; a follow-up the listener performs is its own action
     * with its own line. The log's damage plus `BattleResult.unattributedDamage` is the run's total. So this number can grow after
     * the event is emitted: read it from the log, not in a listener.
     */
    damage: number
    /** Team Skill Points when the action started and when it finished. */
    skillPointsBefore: number
    skillPointsAfter: number
    enemiesHit: UnitId[]
    hitChance: Record<UnitId, number>
    expectedEnemiesHit: number
    debuffed: UnitId[]
    /**
     * Per enemy of `debuffed`, the probability that at least one debuff landed on it during the action (K22), the way
     * `hitChance` is for hits: 1 for a deterministic application, the chance it landed there for a random-target one,
     * independent applications combined as 1 - the product of their misses. `debuffed` stays 'could have been debuffed'.
     * Break effects count as debuffs on the enemy while they last (K24) but are not recorded here: a break is not an
     * ability inflicting a debuff (the IN-GAME CHECK in `Battle.weaknessBreak`).
     */
    debuffChance: Record<UnitId, number>
  }
  /**
   * A `Battle.attack` call is about to be priced and dealt: enemies, breaks and buffs are as its first hit finds them. For damage that
   * joins that attack ("the first hit on each enemy deals more", This Is Me!). Do not mutate the parts.
   */
  attackStarted: {
    attacker: UnitId
    ability: string
    parts: readonly HitPart[]
  }
  /**
   * One `Battle.attack` call has resolved (after its `damageDealt` events), with the parts it was given, read-only.
   * `damageDealt` is one event per enemy with the parts summed, so it cannot say how many hits an attack had; a
   * listener that counts hits (The Ashblazing Grand Duke) reads the parts here. Do not mutate them.
   */
  attackResolved: {
    attacker: UnitId
    ability: string
    parts: readonly HitPart[]
    /** Per enemy, the toughness this attack call took off while the enemy was already broken (what Super Break DMG counts). Absent: none. */
    brokenToughness?: Record<UnitId, number>
  }
  /** One enemy's damage from one part of an attack. `scaling` is the ATK multiple that produced it. */
  damageDealt: {
    attacker: UnitId
    enemy: UnitId
    ability: string
    scaling: number
    damage: number
    /**
     * Set only for a flat amount of damage (`Battle.dealFlatDamage`), which the kernel did not price: 'TRUE' for True DMG.
     * Absent for everything the kernel priced. A tally of "non-True DMG" skips `kind === 'TRUE'`.
     */
    kind?: 'TRUE' | 'FLAT'
    /**
     * The probability that the enemy was hit at least once by the attack call this event belongs to (K17): 1 for a
     * single, blast or AoE part or for Break DMG, below 1 for an enemy only random-target parts reach, and 0 for an
     * enemy reached only by Additional DMG that rides on hits dealt elsewhere. Effects that react to "the wearer hit an
     * enemy" apply at this chance (Along the Passing Shore's Mirage Fizzle).
     */
    chance: number
    at: number
    cycle: number
  }

  // ---- the Elation path (src/battle/elation.ts)
  /** The team's Punchline moved. `by` is the character who gained it; absent for the rules' own changes. */
  punchlineChanged: { before: number, after: number, by?: UnitId }
  certifiedBangerGained: { unit: UnitId, points: number }
  /**
   * An Aha Instant starts. `punchline` is the count now: a natural one follows the live count from here, an `extra` one (an extra turn
   * with a fixed amount, which consumes none) keeps it. `by`: who gave the extra turn; absent for the period's.
   */
  ahaInstantStart: { punchline: number, extra: boolean, by?: UnitId }
  /**
   * It has ended: Certified Banger given, Punchline consumed and the next ones gained. `punchline` is the count at its end (what the
   * Certified Banger is worth), `dealt` the non-True DMG allies dealt in it.
   */
  ahaInstantEnd: { punchline: number, extra: boolean, by?: UnitId, participants: readonly UnitId[], dealt: number }
  /** The path ascended to this level, or stopped (0). */
  ascensionChanged: { level: 0 | 1 | 2 }

  // ---- damage over time (src/battle/dots.ts)
  /**
   * One instance of DoT is about to hit an enemy, and has not been priced yet. For what the scripts hang on
   * `OnBeforeBeingHitAll`, which that instance's own damage already has (Guinaifen's Firekiss).
   */
  dotDealing: Omit<EngineEvents['dotDealt'], 'damage'>
  /**
   * One instance of DoT hit an enemy. `source` inflicted it and is credited with `damage`; `by` set it off early, for reason
   * 'detonated' ('extra': an instance an effect added, `by` its owner). `chance` is the chance the DoT was there (K22), already in `damage`.
   */
  dotDealt: {
    enemy: UnitId
    id: string
    /** What the DoT counts as. Empty for an instance an effect added that is none of the four. */
    types: readonly ('windShear' | 'bleed' | 'burn' | 'shock')[]
    source: UnitId
    reason: 'turn' | 'detonated' | 'extra'
    share: number
    chance: number
    damage: number
    by?: UnitId
  }

  // ---- Skill Points (src/battle/battle.ts)
  /**
   * The team recovered (`amount` above 0) or consumed (below 0) Skill Points. `amount` is what the count really moved by; what a
   * recovery lost to the limit is `overflow`, so a recovery at the limit has `amount` 0 and still emits. `by` is the ally whose
   * action it was; absent outside an action. Emitted at once, inside that action, so before its `actionUsed`.
   */
  skillPointsChanged: { by?: UnitId, amount: number, before: number, after: number, overflow: number }

  // ---- enemy turns (src/battle/enemies.ts)
  enemyAttack: { enemy: UnitId, attack: string }
  /**
   * The enemy's turn came and it did not act: Freeze, a kit's `Enemies.skipNextTurn` (Anaxa's Sublimation), or a break that goes on
   * (`Enemies.extendBreak`, Ruan Mei's Thanatoplum Rebloom).
   */
  enemyTurnSkipped: { enemy: UnitId, reason: SkipReason }

  // ---- toughness (src/battle/enemies.ts, src/battle/battle.ts; DESIGN.md K7 and K7b)
  /**
   * An attack took the last of an enemy's toughness: the enemy counts as broken, and nothing else has happened yet. For what the
   * scripts hang on `OnBeforeBeingBreak`, which the Break DMG itself already has (Long Road Leads Home's Charring).
   */
  weaknessBreaking: { enemy: UnitId, attacker: UnitId }
  /**
   * An attack took the last of an enemy's toughness. Emitted after the Break DMG has been dealt and the
   * delays and element effect applied. `element` is the breaker's element.
   */
  weaknessBroken: { enemy: UnitId, attacker: UnitId, element: string, at: number, cycle: number }
  /** The bar refilled at the start of the enemy's turn and the broken state ended. */
  toughnessRecovered: { enemy: UnitId, at: number }
  /**
   * One ally's share of an enemy attack. `hits` is the expected number of times it was hit:
   * for a single-target attack that is its chance of being the target.
   */
  allyHit: { unit: UnitId, enemy: UnitId, attack: string, hits: number, damage: number }
}

export type Handler<P> = (payload: P) => void
export type Unsubscribe = () => void

interface Subscription {
  handler: Handler<never>
  priority: number
  seq: number
  active: boolean
}

/**
 * Synchronous publish/subscribe with a fixed, reproducible call order: higher priority first, then
 * the order the handlers subscribed in. A handler that emits another event has that event fully
 * delivered before the outer delivery continues.
 */
export class EventBus<E extends object> {
  private readonly subs = new Map<keyof E, Subscription[]>()
  private seq = 0

  on<K extends keyof E>(type: K, handler: Handler<E[K]>, options: { priority?: number } = {}): Unsubscribe {
    const sub: Subscription = {
      handler: handler as Handler<never>,
      priority: options.priority ?? 0,
      seq: this.seq++,
      active: true,
    }
    const list = this.subs.get(type) ?? []
    list.push(sub)
    list.sort((a, b) => b.priority - a.priority || a.seq - b.seq)
    this.subs.set(type, list)

    return () => {
      sub.active = false
      const current = this.subs.get(type)
      if (current) this.subs.set(type, current.filter((s) => s !== sub))
    }
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    const list = this.subs.get(type)
    if (!list) return
    // Iterate a copy: handlers added during delivery start with the next emit, and handlers
    // removed during delivery are skipped.
    for (const sub of [...list]) {
      if (sub.active) (sub.handler as Handler<E[K]>)(payload)
    }
  }
}
