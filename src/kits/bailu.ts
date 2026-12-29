import type { Battle, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import { attackedChance } from '../equipment/attackedChance'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Bailu (1211), Abundance, Lightning, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1211`) and her ability script
 * (`ability-script.mjs 1211`). Fribbels (`Bailu.ts`) prices her hits and heals. Ability levels are the eidolon's (E3: Skill and Talent
 * up; E5: Ultimate and Basic ATK up).
 *
 * - Basic ATK: 100% (110%) ATK, one enemy, toughness 30, +20 energy, +1 Skill Point.
 * - Skill: -1 SP, +30 energy. Heals one ally for 11.7% Max HP + 312 (12.48% + 347.1), then two heals on random allies at 85% and then
 *   72.25% of that (script: each multiplies the one before by 1 - 15%). A random heal is split evenly over the standing allies,
 *   memosprites included (expected value).
 * - Ultimate (100, then +5): heals all for 13.5% + 360 (14.4% + 400.5), then Invigoration on every ally: 2 turns, or +1 turn if it is
 *   already there (the script adds lifetime only, so used triggers stay used). Then E2.
 * - Invigoration: 2 turns, counted at the end of the holder's turns, the turn it went on counted (script `LifeStepImmediately`). When
 *   the holder is hit it is healed for 5.4% + 144 (5.76% + 160.2), at most 2 times (B2: 3). Once per enemy attack, at the chance it was
 *   attacked, the trigger count kept as a probability distribution.
 * - Revive: a teammate (a character) that would be knocked down is kept up and healed for 18% + 480 (19.2% + 534), once per battle
 *   (E6: twice). Built as a knockdown guard (`Party.addKnockdownGuard`). Bailu must be standing.
 * - B1: a heal of hers that goes over Max HP raises that ally's Max HP by 10% for 2 turns (turn end). A heal split by chance gives the
 *   buff at that chance, kept as a probability; the kernel gets 10% x that chance (`HP_PERCENT`), Fribbels' own switch off.
 * - B3: Invigorated allies take 10% less damage.
 * - E1: when Invigoration ends on an ally at full HP, it regains 8 energy (fixed). E2: after the Ultimate, Outgoing Healing +15% for 2
 *   turns (Fribbels). E4: each heal of the Skill gives +10% DMG for 2 turns, up to 3 stacks (Fribbels' slider, given the expected
 *   stacks). E6: one more revive.
 * - Technique: Invigoration on all allies for 2 turns at the start of battle.
 *
 * IN-GAME CHECK:
 * - Whether a Max HP gain (B1) raises current HP too. Read as no (as Hyacine's After Rain).
 * - Whether the revive also saves a memosprite. Read as no (script removes summons from its targets).
 * - Whether a random heal can pick an ally at full HP when others are hurt. Read as yes (script: uniform, `ByRandom`).
 * - Invigoration's trigger heal on a hit that downs the ally: read as no heal and no trigger spent, the revive coming after it (script
 *   asks HP > 0).
 * - Whether Invigoration still heals once Bailu is downed. Read as no.
 *
 * NOT MODELLED: the revive's dispel (allies carry no debuffs), Bailu being crowd controlled (which stops the revive), B1's Max HP for
 * memosprites (their HP belongs to their owner's kit), the Technique's attack.
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5

const RANDOM_HEALS = 2
const HEAL_DECAY = 0.15
const INVIGORATION_TURNS = 2
const TRIGGERS = 2
const B2_TRIGGERS = 1
const B1_HP = 0.1
const B1_TURNS = 2
const B3_REDUCTION = 0.1
const E1_ENERGY = 8
const E2_TURNS = 2
const E4_TURNS = 2
const E4_STACKS = 3

const TOUGHNESS_BASIC = 30
const EPSILON = 1e-9

export const INVIGORATION = 'bailu.invigoration'
export const E2_BUFF = 'bailu.e2_healing'
const B3_KEY = 'bailu.b3'

export const reviveGuardId = (me: string) => `bailu.revive:${me}`

/** Ability multiples by eidolon (in-game Lv6/7 lines). */
export function bailuScalings(eidolon: number) {
  return { basic: eidolon >= 5 ? 1.1 : 1 }
}

type HealAbility = 'SKILL_HEAL' | 'ULT_HEAL' | 'TALENT_HEAL'
const HEAL_ROWS = {
  SKILL_HEAL: { key: 'skill', skill: '121102', share: 0, flat: 1 },
  ULT_HEAL: { key: 'ult', skill: '121103', share: 0, flat: 1 },
  TALENT_HEAL: { key: 'talent', skill: '121104', share: 0, flat: 1 },
} as const
/** The revive's share of Max HP and flat value by eidolon, where no level table is at hand. */
const REVIVE = { low: { share: 0.18, flat: 480 }, high: { share: 0.192, flat: 534 } }

/**
 * A buff whose presence is a chance: per unit, the probability of each (stacks, turns left) state. Stacks refresh the duration, and
 * a buff applied during the holder's own turn is not counted down by that turn.
 */
class ChanceBuff {
  private readonly units = new Map<UnitId, Map<string, number>>()

  constructor(private readonly maxStacks: number, private readonly turns: number) {}

  add(unit: UnitId, chance: number, ownTurn: boolean): void {
    if (!(chance > 0)) return
    const before = this.units.get(unit) ?? new Map<string, number>()
    const after = new Map<string, number>()
    const put = (stacks: number, turns: number, p: number) => {
      if (p > EPSILON) after.set(`${stacks},${turns}`, (after.get(`${stacks},${turns}`) ?? 0) + p)
    }
    let held = 0
    for (const [state, p] of before) {
      const [stacks, turns] = state.split(',').map(Number) as [number, number]
      held += p
      put(stacks, turns, p * (1 - chance))
      put(Math.min(this.maxStacks, stacks + 1), this.turns + (ownTurn ? 1 : 0), p * chance)
    }
    put(1, this.turns + (ownTurn ? 1 : 0), (1 - held) * chance)
    this.units.set(unit, after)
  }

  turnEnd(unit: UnitId): void {
    const before = this.units.get(unit)
    if (!before) return
    const after = new Map<string, number>()
    for (const [state, p] of before) {
      const [stacks, turns] = state.split(',').map(Number) as [number, number]
      if (turns > 1) after.set(`${stacks},${turns - 1}`, (after.get(`${stacks},${turns - 1}`) ?? 0) + p)
    }
    this.units.set(unit, after)
  }

  /** The expected number of stacks (for one stack at most: the chance it is there). */
  expected(unit: UnitId): number {
    let total = 0
    for (const [state, p] of this.units.get(unit) ?? []) total += Number(state.split(',')[0]) * p
    return total
  }

  drop(unit: UnitId): void {
    this.units.delete(unit)
  }
}

export const Bailu: Kit = {
  characterId: '1211',
  path: 'Abundance',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = { basic: bailuScalings(e).basic * lv.ratio('basic', '121101', 0) }
    const maxTriggers = TRIGGERS + (lv.major(2) ? B2_TRIGGERS : 0)

    /** Per holder of Invigoration: the probability of having used 0, 1, ... triggers. */
    const used = new Map<UnitId, number[]>()
    const maxHpBuff = new ChanceBuff(1, B1_TURNS)
    const dmgBuff = new ChanceBuff(E4_STACKS, E4_TURNS)
    /** Max HP applied to each character by B1 so far. */
    const hpApplied = new Map<UnitId, number>()
    let revives = e >= 6 ? 2 : 1
    let suppressHp = false
    /** True while a heal of this kit lands: it books B1 itself, at the chance it happened. */
    let healing = false

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)
    const ownTurn = (unit: UnitId) => timeline.activeTurn?.unit === unit

    // ---------------------------------------------------------------- B1: Max HP

    const syncHp = (unit: UnitId) => {
      if (!battle.isCharacter(unit) || !standing(unit)) return
      let target = 0
      if (maxHpBuff.expected(unit) > 0) {
        const withBuff = battle.combatStats(unit).HP
        suppressHp = true
        try {
          target = withBuff - battle.combatStats(unit).HP
        } finally {
          suppressHp = false
        }
      }
      const applied = hpApplied.get(unit) ?? 0
      if (Math.abs(applied - target) < EPSILON) return
      party.setStats(unit, { maxHp: party.get(unit).maxHp - applied + target })
      hpApplied.set(unit, target)
    }
    const raiseMaxHp = (unit: UnitId, chance: number) => {
      if (!lv.major(1) || !(chance > 0)) return
      maxHpBuff.add(unit, chance, ownTurn(unit))
      syncHp(unit)
    }

    /** One heal of hers that lands with `chance` for `amount`: the expected HP, and B1 at the chance the full heal would go over. */
    const heal = (unit: UnitId, amount: number, chance = 1) => {
      const c = party.get(unit)
      const over = amount > c.maxHp - c.hp + EPSILON
      healing = true
      try {
        party.heal(unit, amount * chance, me)
      } finally {
        healing = false
      }
      if (over) raiseMaxHp(unit, chance)
    }
    // Her other heals (a light cone's) go over Max HP too.
    timeline.bus.on('healed', ({ unit, overheal, source }) => {
      if (!healing && source === me && overheal > EPSILON) raiseMaxHp(unit, 1)
    })

    timeline.bus.on('turnEnd', (turn) => {
      maxHpBuff.turnEnd(turn.unit)
      dmgBuff.turnEnd(turn.unit)
      syncHp(turn.unit)
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      maxHpBuff.drop(unit)
      dmgBuff.drop(unit)
      hpApplied.delete(unit)
    })

    // ---------------------------------------------------------------- heal amounts

    /** The kernel's heal (maximum level, Outgoing Healing in it) scaled by the member's level's formula. */
    const healOf = (ability: HealAbility): number => {
      const amount = battle.healAmount(me, ability)
      const row = HEAL_ROWS[ability]
      if (!lv.below(row.key)) return amount
      const hp = battle.combatStats(me).HP
      const at = (level: number) => lv.value(row.key, row.skill, row.share, level) * hp + lv.value(row.key, row.skill, row.flat, level)
      return (amount * at(lv.level(row.key))) / at(lv.max(row.key))
    }
    const reviveAmount = (): number => {
      const stats = battle.combatStats(me)
      const base = e >= 3 ? REVIVE.high : REVIVE.low
      const share = lv.table ? lv.value('talent', '121104', 2) : base.share
      const flat = lv.table ? lv.value('talent', '121104', 3) : base.flat
      return (share * stats.HP + flat) * (1 + stats.OHB)
    }

    // ---------------------------------------------------------------- revive

    const guard = reviveGuardId(me)
    party.addKnockdownGuard(guard, ({ unit }) => {
      if (revives <= 0 || unit === me || !battle.isCharacter(unit) || !standing(me) || party.isDeparted(me)) return undefined
      revives -= 1
      // A token amount holds the unit up; the heal itself follows in `knockdownPrevented`, so that everything that reacts to a heal sees it.
      return 1e-6
    })
    /**
     * Allies revived by the attack that is landing. In the game they are at 0 HP when "after being attacked" is asked and the revive runs
     * after the attack, so Invigoration neither heals them nor spends a trigger on it (script: `ByCompareHP` > 0).
     */
    const revivedNow = new Set<UnitId>()
    timeline.bus.on('turnEnd', () => revivedNow.clear())
    timeline.bus.on('knockdownPrevented', ({ unit, by }) => {
      if (by !== guard) return
      revivedNow.add(unit)
      heal(unit, reviveAmount())
    })

    // ---------------------------------------------------------------- Invigoration

    const invigorate = (unit: UnitId) => {
      const current = modifiers.get(unit, INVIGORATION)
      if (current === undefined) used.set(unit, [1, ...Array<number>(maxTriggers).fill(0)])
      modifiers.apply({
        id: INVIGORATION,
        target: unit,
        source: me,
        duration: {
          turns: current === undefined ? INVIGORATION_TURNS : (current.turnsLeft ?? 0) + 1,
          tick: 'turnEnd',
          countApplicationTurn: true,
        },
      })
      if (lv.major(3)) party.setDamageReduction(unit, B3_KEY, B3_REDUCTION)
    }
    timeline.bus.on('modifierRemoved', ({ modifier, reason }) => {
      if (modifier.id !== INVIGORATION || modifier.source !== me) return
      const unit = modifier.target
      used.delete(unit)
      if (!party.has(unit)) return
      party.setDamageReduction(unit, B3_KEY, undefined)
      if (e >= 1 && reason !== 'unitRemoved' && standing(unit) && party.get(unit).hp >= party.get(unit).maxHp - 1e-6) {
        party.gainEnergy(unit, E1_ENERGY, { fixed: true })
      }
    })
    timeline.bus.on('allyHit', (hit: EngineEvents['allyHit']) => {
      if (revivedNow.delete(hit.unit)) return
      const spent = used.get(hit.unit)
      if (!spent || !standing(hit.unit) || !standing(me)) return
      const attacked = attackedChance(battle, hit)
      let chance = 0
      for (let k = maxTriggers - 1; k >= 0; k--) {
        const moved = spent[k]! * attacked
        chance += moved
        spent[k]! -= moved
        spent[k + 1]! += moved
      }
      if (chance > EPSILON) heal(hit.unit, healOf('TALENT_HEAL'), chance)
    })

    // ---------------------------------------------------------------- the kernel

    const kernelState = (unit: UnitId) => ({
      // B1 is injected at its chance, so Fribbels' own switch stays off.
      healingMaxHpBuff: false,
      talentDmgReductionBuff: lv.major(3) && modifiers.has(unit, INVIGORATION),
      e4SkillHealingDmgBuffStacks: e >= 4 ? dmgBuff.expected(unit) : 0,
    })
    const hpBuffs = (unit: UnitId, target: 'self' | 'team'): InjectedBuff[] => {
      const chance = maxHpBuff.expected(unit)
      return chance > 0 && !suppressHp ? [{ stat: 'HP_PERCENT', value: B1_HP * chance, target, label: 'Bailu B1 Max HP' }] : []
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            if (target === undefined || !standing(target)) throw new PolicyError(`Bailu ${me}: her Skill heals one ally first, so the rule needs a standing "target"`)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const one = (unit: UnitId, amount: number, chance: number) => {
                heal(unit, amount, chance)
                if (e >= 4) dmgBuff.add(unit, chance, ownTurn(unit))
              }
              one(target, healOf('SKILL_HEAL'), 1)
              let amount = healOf('SKILL_HEAL')
              for (let i = 0; i < RANDOM_HEALS; i++) {
                amount *= 1 - HEAL_DECAY
                const pool = allies()
                for (const unit of pool) one(unit, amount, 1 / pool.length)
              }
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - MAX_ENERGY))
              const amount = healOf('ULT_HEAL')
              for (const unit of allies()) heal(unit, amount)
              for (const unit of allies()) invigorate(unit)
              if (e >= 2) modifiers.apply({ id: E2_BUFF, target: me, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        revives: () => revives,
      },

      attackerState: () => ({
        characterConditionals: { ...kernelState(me), e2UltHealingBuff: e >= 2 && modifiers.has(me, E2_BUFF) },
        injectedBuffs: hpBuffs(me, 'self'),
      }),

      teammateState: (attacker: Member) => ({
        characterConditionals: kernelState(attacker.key),
        injectedBuffs: hpBuffs(attacker.key, 'team'),
      }),

      onBattleStart: ({ techniques }) => {
        if (techniques) for (const unit of allies()) invigorate(unit)
      },
    }
  },
}
