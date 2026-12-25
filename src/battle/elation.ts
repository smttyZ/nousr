import type { TurnInfo, UnitId } from '../engine/events'
import type { Modifier } from '../engine/modifiers'
import type { Battle } from './battle'

/**
 * The Elation path's shared rules: Punchline, Aha and their turns, Elation Skills and Certified Banger. One place for all of it (Smitty,
 * 2026-12-22), because every Elation kit reads and changes the same numbers. Nothing here belongs to one character: what a character
 * changes about the rules (Aeon ★ Aha raises Aha's base SPD, returns Punchline and ascends the path) goes through a method.
 *
 * Sources: the tutorial text (TextMapEN: "At the start of battle, gains a certain number of Punchlines based on the number of Elation
 * characters present", "After gaining Punchline, Aha is added to the action bar", "When Aha takes action, Aha Instant is triggered ...
 * all units capable of using an Elation Skill will use them in sequence", "Characters participating in the Aha Instant gain the Certified
 * Banger state ... lasting for 2 turns ... The duration of each is tracked independently"), and the game's own script for them,
 * Config/ConfigAbility/BattleEvent/StageAbility_Elation.json at the pinned 4.7 commit:
 * - Start of battle: +1 Punchline per Elation character on the field, and 20 Certified Banger to each (`AddElationEchoPoint`, AddValue 20).
 * - After every Aha turn, one that consumed nothing included: +1 Punchline per Elation character on the field (OnListenElationTimeEnd).
 * - Aha has no place in the Action Order while Punchline is 0 or below (`MLevel_ElationBE_ActionStateFalse`).
 * - A natural Aha Instant reads the live Punchline: `OverrideElationPoint` is -1 unless the turn came with a fixed amount
 *   (`ElationTime_OverrideElationPointTemp`). So Punchline gained during it counts for the Elation Skills still to come, and is consumed
 *   with the rest at the end. (Also https://honkai-star-rail.fandom.com/wiki/Aha_Instant: the count "can increase during the Aha Instant".)
 * - Each Certified Banger is a modifier of its own, 2 turns, stacking `Multiple`.
 * - Aha's SPD is a base plus a share of each Elation character's SPD, sorted fastest first, updated whenever one's SPD changes
 *   (`MBattleEvent_Elation_BaseSpeed`). The script does not hold the numbers: 80 and 20 / 10 / 5 / 2.5% are players' measurements
 *   (https://www.icy-veins.com/honkai-star-rail/yao-guang-guide-best-builds for the first two shares,
 *   https://www.youtube.com/watch?v=9Cj9YpOxeWk for all four).
 *
 * The damage itself is Fribbels' (`ElationDamageFunction`): a kit passes the count that applies to a hit as its `punchlineStacks` (an
 * Elation Skill: `accounted`) or `certifiedBangerStacks` (everything else: `certifiedBanger(unit)`) conditional.
 *
 * NOT MODELLED: "Let There Be Laughter", the skill Aha uses when nobody has an Elation Skill (Aha's turn then only spends the
 * Punchline), and the removal of Crowd Control (allies are never controlled).
 */

/**
 * Participant IDs by character: who goes first in an Aha Instant (lowest first), and what "a Participant ID lower than" compares
 * (Evanescia). From the game's own table, ExcelOutput/ElationSkill.json at the pinned 4.7 commit (`PriorityValue`; Aeon ★ Aha has
 * none, and always goes last).
 */
export const PARTICIPANT_IDS: Readonly<Record<string, number>> = {
  '1501': 144, // Sparxie
  '1502': 116, // Yao Guang
  '1503': 104, // Pearl
  '1505': 146, // Evanescia
  '1506': 999, // Silver Wolf LV.999
  '1511': 0, // Aeon ★ Aha
  '1513': 156, // Aventurine • Waveflair
  '8009': 120, // Trailblazer
  '8010': 120,
}

/** Aha's unit id on the timeline. */
export const AHA = 'aha'
export const AHA_BASE_SPD = 80
/** Share of each Elation character's SPD that Aha gets, fastest first. */
export const AHA_SPD_SHARES: readonly number[] = [0.2, 0.1, 0.05, 0.025]
const START_BANGER = 20
const BANGER_TURNS = 2
const AHA_SPD = 'elation.aha_spd'
const BANGER = 'elation.certified_banger'
const EPSILON = 1e-9

/** What an Elation Skill is used with. */
export interface ElationSkillUse {
  /** The Punchline taken into account. */
  punchline: number
  /** True inside an Aha Instant, false when something else had the character use it. */
  instant: boolean
  /** Inside an Instant: the non-True DMG allies have dealt in it so far (Aeon ★ Aha's share of it). 0 outside one. */
  dealt: () => number
}

/** A kit's Elation Skill (`KitInstance.elationSkill`). */
export interface ElationSkill {
  /** Participant ID: lower goes first (`PARTICIPANT_IDS`). */
  order: number
  /** For one that "always gets used at the end of Aha Instant regardless of Participant ID". */
  last?: true
  /** Performs it, with `performAction` of kind 'elationSkill'. Read the count from `use.punchline`, or from `Elation.accounted` in `attackerState`. */
  use(use: ElationSkillUse): void
}

/** An extra turn of Aha's that takes a fixed amount of Punchline into account and consumes none (Yao Guang's Ultimate: 20). */
export interface FixedInstant {
  punchline: number
  by?: UnitId
}

/** What ascending the path does besides turning on each kit's Innate Trace (`Elation.ascension`). */
export interface Ascension {
  /** Level of the Innate Traces: 1, or 2 with Aeon ★ Aha's E2. */
  level: 1 | 2
  /** Share of the Punchline an Instant consumed that comes back as Bliss when it ends (0.1). */
  refund: number
}

export class Elation {
  private count = 0
  private ahaBase = AHA_BASE_SPD
  private readonly ahaFlat = new Map<string, number>()
  private readonly fixedQueue: FixedInstant[] = []
  private readonly ascensions = new Map<string, Ascension>()
  private bangerSerial = 0
  private readonly bangerTurns = new Map<UnitId, number>()
  private readonly bangerShares = new Map<string, (unit: UnitId, points: number) => number>()
  private started = false
  private accountedNow: number | undefined
  /** Non-True DMG dealt by allies in the Instant in progress; undefined outside one. */
  private tally: number | undefined

  constructor(private readonly battle: Battle) {}

  /** The Elation characters still on the field, in team order. */
  members(): UnitId[] {
    return this.battle.members.filter((m) => m.kit.path === 'Elation' && !this.battle.party.get(m.key).downed).map((m) => m.key)
  }

  /** Whether these rules are running: the battle has started with an Elation character on the team. */
  get active(): boolean {
    return this.started
  }

  /** The team's Punchline (Bliss while the path is ascended: "Gaining Bliss is considered as gaining Punchline"). */
  get punchline(): number {
    return this.count
  }

  /** The Punchline taken into account by the Elation Skill being used now, or undefined when none is. */
  get accounted(): number | undefined {
    return this.accountedNow
  }

  /** The strongest ascension in place, or undefined. Kits turn their Innate Trace on with it. */
  get ascension(): Ascension | undefined {
    let best: Ascension | undefined
    for (const a of this.ascensions.values()) if (best === undefined || a.level > best.level) best = a
    return best
  }

  /** Called by the battle once, before the kits' own start-of-battle effects. Does nothing for a team with no Elation character. */
  start(): void {
    const members = this.members()
    if (members.length === 0) return
    this.started = true
    const { timeline } = this.battle
    if (timeline.has(AHA)) throw new Error(`The member key "${AHA}" is taken by Aha, who acts on the timeline of every team with an Elation character: give the member another key`)
    timeline.addUnit({ id: AHA, baseSpd: AHA_BASE_SPD })
    timeline.suspend(AHA)
    this.syncSpd()
    timeline.bus.on('modifierApplied', ({ modifier }) => this.onModifier(modifier.target))
    timeline.bus.on('modifierRemoved', ({ modifier }) => this.onModifier(modifier.target))
    timeline.bus.on('turnStart', () => this.syncSpd())
    timeline.bus.on('unitDowned', () => this.syncSpd())
    timeline.bus.on('damageDealt', (hit) => {
      if (this.tally !== undefined && hit.kind !== 'TRUE') this.tally += hit.damage
    })
    for (const member of members) this.gainCertifiedBanger(member, START_BANGER)
    this.gainPunchline(members.length)
  }

  // ---------------------------------------------------------------- Punchline

  /** The team gains Punchline. `by` is who gained it. */
  gainPunchline(amount: number, by?: UnitId): void {
    if (!(amount >= 0)) throw new Error(`Punchline gained must not be negative, got ${amount}`)
    this.requireStarted('gain Punchline')
    if (amount === 0) return
    this.setPunchline(this.count + amount, by)
  }

  /** Takes Punchline away without an Aha Instant (Pearl's extra turn ends). Never below 0. */
  losePunchline(amount: number, by?: UnitId): void {
    if (!(amount >= 0)) throw new Error(`Punchline lost must not be negative, got ${amount}`)
    this.setPunchline(Math.max(0, this.count - amount), by)
  }

  private setPunchline(next: number, by?: UnitId): void {
    const before = this.count
    if (Math.abs(next - before) < EPSILON) return
    this.count = next
    const { timeline } = this.battle
    if (next > EPSILON && timeline.isSuspended(AHA)) timeline.resume(AHA)
    else if (next <= EPSILON && !timeline.isSuspended(AHA)) timeline.suspend(AHA)
    timeline.bus.emit('punchlineChanged', { before, after: next, ...(by !== undefined && { by }) })
  }

  // ---------------------------------------------------------------- Certified Banger

  /** How many turns every Certified Banger this character gains from now on lasts (Yao Guang's trace: 3). Set when the kit is created. */
  setBangerTurns(unit: UnitId, turns: number): void {
    if (!Number.isInteger(turns) || turns < 1) throw new Error(`Certified Banger must last a whole number of turns, got ${turns}`)
    this.bangerTurns.set(unit, turns)
  }

  /** Gives a character a Certified Banger of `points`, a state of its own with its own `turns`. */
  gainCertifiedBanger(unit: UnitId, points: number, turns = this.bangerTurns.get(unit) ?? BANGER_TURNS): void {
    if (!(points >= 0)) throw new Error(`Certified Banger must not be negative, got ${points}`)
    for (const [id, keep] of this.bangerShares) {
      const kept = keep(unit, points)
      if (!(kept >= 0 && kept <= points)) throw new Error(`Certified Banger rule ${id}: must keep between 0 and ${points}, got ${kept}`)
      points = kept
    }
    if (points === 0) return
    this.battle.timeline.modifiers.apply({
      id: `${BANGER}#${++this.bangerSerial}`,
      target: unit,
      source: unit,
      stacks: points,
      duration: { turns, tick: 'turnEnd' },
    })
    this.battle.timeline.bus.emit('certifiedBangerGained', { unit, points })
  }

  /**
   * Lets a kit take part of every Certified Banger someone else is about to gain (Evanescia "converts 50% of it into her own"): `keep`
   * returns what is left for `unit`. The kit gives itself its share with `gainCertifiedBanger`, which asks the rules again. Once per id.
   */
  shareCertifiedBanger(id: string, keep: (unit: UnitId, points: number) => number): void {
    if (this.bangerShares.has(id)) throw new Error(`Certified Banger rule ${id} is already defined`)
    this.bangerShares.set(id, keep)
  }

  /** Whether a modifier is a Certified Banger, for a kit that reacts to one ending (`modifierRemoved`; its worth is `stacks`). */
  isCertifiedBanger(modifier: Pick<Modifier, 'id'>): boolean {
    return modifier.id.startsWith(`${BANGER}#`)
  }

  /** A character's Certified Banger: every one it holds, added up ("combined for the calculation"). */
  certifiedBanger(unit: UnitId): number {
    let points = 0
    for (const m of this.battle.timeline.modifiers.on(unit)) if (this.isCertifiedBanger(m)) points += m.stacks
    return points
  }

  // ---------------------------------------------------------------- Aha

  /** Raises Aha's base SPD ("The base SPD of Aha Instant increases from 80 to Aeon ★ Aha's base SPD"). */
  setAhaBaseSpd(baseSpd: number): void {
    if (!(baseSpd > 0)) throw new Error(`Aha's base SPD must be positive, got ${baseSpd}`)
    this.ahaBase = baseSpd
    if (this.started) this.syncSpd()
  }

  /** Flat SPD for Aha under `key` (Aventurine • Waveflair: +25 per teammate attack until the Instant ends). 0 removes it. */
  setAhaSpdBonus(key: string, flat: number): void {
    if (flat === 0) this.ahaFlat.delete(key)
    else this.ahaFlat.set(key, flat)
    if (this.started) this.syncSpd()
  }

  /** Aha's SPD now. */
  ahaSpd(): number {
    const { timeline } = this.battle
    const spds = this.members().map((m) => timeline.spd(m)).sort((a, b) => b - a)
    let spd = this.ahaBase
    spds.forEach((s, i) => (spd += s * (AHA_SPD_SHARES[i] ?? 0)))
    for (const flat of this.ahaFlat.values()) spd += flat
    return spd
  }

  /** Aha's action advances (Aeon ★ Aha's Ultimate: 20%). Nothing while Aha is not in the Action Order. */
  advanceAha(fraction: number): void {
    this.requireStarted("advance Aha's action")
    if (!this.battle.timeline.isSuspended(AHA)) this.battle.timeline.advance(AHA, fraction)
  }

  /** "Aha immediately gains 1 extra turn where a fixed amount of Punchline is taken into account. This turn does not consume Punchline." */
  grantFixedInstant(fixed: FixedInstant): void {
    this.requireStarted("give Aha an extra turn")
    this.fixedQueue.push(fixed)
    this.battle.timeline.grantExtraTurn(AHA)
  }

  /** Aha's turn, regular or extra. Called by the battle. */
  takeTurn(turn: TurnInfo): void {
    const fixed = turn.extra ? this.fixedQueue.shift() : undefined
    if (turn.extra && fixed === undefined) throw new Error('Aha has an extra turn that nothing granted')
    this.instant(fixed)
  }

  private instant(fixed: FixedInstant | undefined): void {
    const { bus } = this.battle.timeline
    const now = () => fixed?.punchline ?? this.count
    const about = { extra: fixed !== undefined, ...(fixed?.by !== undefined && { by: fixed.by }) }
    this.tally = 0
    bus.emit('ahaInstantStart', { punchline: now(), ...about })
    // The order is fixed when the Instant starts; someone downed during it is skipped.
    const participants: UnitId[] = []
    for (const { unit, skill } of this.skills()) {
      if (this.battle.party.get(unit).downed) continue
      this.perform(skill, { punchline: now(), instant: true, dealt: () => this.tally ?? 0 })
      participants.push(unit)
    }
    const dealt = this.tally
    this.tally = undefined
    const punchline = now()
    // "When the Aha Instant ends, participating characters gain the Certified Banger state for the Punchline points taken into account this time."
    for (const unit of participants) if (!this.battle.party.get(unit).downed) this.gainCertifiedBanger(unit, punchline)
    if (fixed === undefined) {
      this.setPunchline(0)
      const refund = this.ascension?.refund ?? 0
      if (refund > 0) this.gainPunchline(punchline * refund)
    }
    this.gainPunchline(this.members().length)
    bus.emit('ahaInstantEnd', { punchline, ...about, participants, dealt })
  }

  // ---------------------------------------------------------------- Elation Skills

  /**
   * Has a character use its Elation Skill outside an Aha Instant, with a fixed count (the Trailblazer's Ultimate, Evanescia's E1). It is
   * not a participant of anything: no Certified Banger from it, no Punchline consumed.
   */
  useElationSkill(unit: UnitId, punchline: number): void {
    const skill = this.battle.member(unit).instance.elationSkill
    if (skill === undefined) throw new Error(`${unit} has no Elation Skill`)
    this.perform(skill, { punchline, instant: false, dealt: () => 0 })
  }

  private perform(skill: ElationSkill, use: ElationSkillUse): void {
    const outer = this.accountedNow
    this.accountedNow = use.punchline
    try {
      skill.use(use)
    } finally {
      this.accountedNow = outer
    }
  }

  private skills(): Array<{ unit: UnitId, skill: ElationSkill }> {
    return this.battle.members
      .flatMap((m) => (m.instance.elationSkill === undefined ? [] : [{ unit: m.key, skill: m.instance.elationSkill }]))
      .sort((a, b) => Number(a.skill.last ?? false) - Number(b.skill.last ?? false) || a.skill.order - b.skill.order)
  }

  // ---------------------------------------------------------------- ascension

  /** Ascends the path under `source` (Aeon ★ Aha enters Faces of Elation), or ends it with undefined. Emits `ascensionChanged` when what holds changes. */
  setAscension(source: string, ascension: Ascension | undefined): void {
    const before = this.ascension
    if (ascension === undefined) this.ascensions.delete(source)
    else this.ascensions.set(source, ascension)
    const after = this.ascension
    if (before?.level !== after?.level) this.battle.timeline.bus.emit('ascensionChanged', { level: after?.level ?? 0 })
  }

  // ---------------------------------------------------------------- internals

  private requireStarted(what: string): void {
    if (!this.started) throw new Error(`Cannot ${what}: the battle has not started, or the team has no Elation character`)
  }

  private onModifier(target: UnitId): void {
    if (target !== AHA) this.syncSpd()
  }

  private syncSpd(): void {
    const { timeline } = this.battle
    const flat = this.ahaSpd() - AHA_BASE_SPD
    const now = timeline.modifiers.get(AHA, AHA_SPD)?.spdFlat ?? 0
    if (Math.abs(flat - now) < EPSILON) return
    timeline.modifiers.apply({ id: AHA_SPD, target: AHA, source: AHA, spdFlat: flat })
  }
}
