import type { Battle, HitPart, Member } from '../battle/battle'
import { attackedChance } from '../equipment/attackedChance'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Blade (1205), buffed ("Nova Flare") version 1, from the in-game text (`node tools/gamedata/kit-text.mjs 1205 --version 1`).
 * Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/BladeB1.ts. Ability script: `ability-script.mjs 1205 --version 1`
 * (the internal name is Ren). Destruction, Wind, Max Energy 130. Everything scales on Max HP. Values are E0 (E3 / E5 in brackets).
 *
 * - Basic ATK: 50% (55%), +20 energy, +1 SP.
 * - Skill (-1 SP, no energy): spends 30% Max HP (down to 1), Hellscape for 3 turns counting this one (DMG +40% (45.6%), aggro
 *   +1000%, no Skill). The turn does not end: the Enhanced Basic ATK follows at once, as part of the same policy step.
 * - Enhanced Basic ATK: spends 10% Max HP (down to 1), 130% (143%) on the target, 52% (57.2%) adjacent, +30 energy, no SP.
 * - Ultimate (130, +5): HP set to 50% Max HP (a loss if he was above; counted like any other), then 150% (162%) Max HP + 120%
 *   (129.6%) of the tally to the target, 60% (64.8%) + 60% (64.8%) to adjacent. Then the tally is cleared to 0, or to 50% of
 *   itself (B1).
 * - Tally: every HP he loses (hits and HP spent, whoever makes him spend it), capped at 90% of Max HP.
 * - Talent: 1 Charge each time he spends HP, and each enemy attack that takes his HP (at most 1 per attack). At 5 (E6: 4):
 *   Follow-Up ATK 130% (143%) on all, +10 energy, heals 25% Max HP, Charge to 0. It waits for the action in progress to end.
 * - B1: above. B2: healing he receives +20%, and 25% of the healed amount (overheal included) goes to the tally.
 *   B3: Talent DMG +20% (Fribbels), +15 energy.
 * - E1: Enhanced Basic and Ultimate add 150% of the tally on the primary target. E2: CRIT Rate +15% in Hellscape.
 *   E4: when HP falls from above 50% to 50% or below, Max HP +20% of base, 2 times. E6: 4 Charge, Talent +50% Max HP.
 * - Technique: spends 20% Max HP (counts for tally and Charge; its damage is left out).
 *
 * Expected value: a single-target attack takes HP with his share of aggro, so Charge and the tally can be fractions and the
 * thresholds (5 Charge, 50% HP) are read on the expected values. A fully shielded hit takes no HP and gives no Charge (script:
 * OnHPChange), although the text says "sustains DMG".
 *
 * The healing bonus is added after a heal with `Party.gainHp`, since `Party.heal` has no hook for healing received.
 *
 * IN-GAME CHECK: whether an ally spending his HP (Jingliu) gives him Charge (script: any HP loss; read as yes).
 * IN-GAME CHECK: whether the 25% of healing counts overheal (read as yes).
 * IN-GAME CHECK: whether gaining Max HP from E4 raises current HP by the same amount (read as yes).
 * IN-GAME CHECK: whether a fully shielded hit gives Charge (read as no).
 * IN-GAME CHECK: whether one Skill gives 3 Forest of Swords, counting the one in the same turn (read as yes).
 *
 * NOT MODELLED:
 * - The Ultimate window between the Skill and the Enhanced Basic ATK that follows it (an Ultimate is used after both).
 * - The Technique's damage.
 */

const ID = '1205'
const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 10
const B3_ENERGY = 15

const SKILL_HP_SHARE = 0.3
const ENHANCED_HP_SHARE = 0.1
const TECHNIQUE_HP_SHARE = 0.2
const ULT_HP_SHARE = 0.5
const TALLY_CAP = 0.9
const B1_KEPT = 0.5
const B2_HEAL_BONUS = 0.2
const B2_HEAL_TALLY = 0.25
const CHARGE_MAX = 5
const E6_CHARGE_MAX = 4
const FUA_HEAL = 0.25
const E1_TALLY = 1.5
const E4_HP = 0.2
const E4_STACKS = 2
const E6_EXTRA = 0.5
const HELLSCAPE_TURNS = 3
const HELLSCAPE_AGGRO = 10

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 60
const TOUGHNESS_ENHANCED_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_ULT_ADJACENT = 60
const TOUGHNESS_FUA = 30
/** The script's hit splits (HitSplitRatio). */
const BASIC_HITS = [0.5, 0.5]
const FUA_HITS = [0.33, 0.33, 0.34]
const EPSILON = 1e-9

export const HELLSCAPE = 'blade.hellscape'

export function bladeScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e5 ? 0.55 : 0.5,
    enhanced: e5 ? 1.43 : 1.3,
    enhancedAdjacent: e5 ? 0.572 : 0.52,
    ult: e3 ? 1.62 : 1.5,
    ultTally: e3 ? 1.296 : 1.2,
    ultAdjacent: e3 ? 0.648 : 0.6,
    ultAdjacentTally: e3 ? 0.648 : 0.6,
    fua: e3 ? 1.43 : 1.3,
  }
}

export const Blade: Kit = {
  characterId: ID,
  path: 'Destruction',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = bladeScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '1120501', 0),
      enhanced: max.enhanced * lv.ratio('basic', '1120508', 1),
      enhancedAdjacent: max.enhancedAdjacent * lv.ratio('basic', '1120508', 2),
      ult: max.ult * lv.ratio('ult', '1120503', 0),
      ultTally: max.ultTally * lv.ratio('ult', '1120503', 4),
      ultAdjacent: max.ultAdjacent * lv.ratio('ult', '1120503', 2),
      ultAdjacentTally: max.ultAdjacentTally * lv.ratio('ult', '1120503', 5),
      fua: max.fua * lv.ratio('talent', '1120504', 1),
    }
    /** Fribbels applies the Skill's DMG boost at the maximum level (K15a). */
    const hellscapeDelta = lv.delta('skill', '1120502', 3)
    const chargeMax = e >= 6 ? E6_CHARGE_MAX : CHARGE_MAX

    let charge = 0
    let firing = false
    let tally = 0
    let maxHpStacks = 0
    let overHalf = true
    /** Whether the enemy attack in progress has taken HP from him. */
    let bled = false

    const inHellscape = () => timeline.modifiers.has(me, HELLSCAPE)
    const alive = () => !party.get(me).downed

    const addTally = (amount: number) => {
      tally = Math.min(TALLY_CAP * party.get(me).maxHp, tally + amount)
    }
    const gainCharge = (amount: number) => {
      if (!firing) charge = Math.min(chargeMax, charge + amount)
    }

    /** E4. */
    const checkHalf = () => {
      const c = party.get(me)
      if (c.hp > 0.5 * c.maxHp + EPSILON) {
        overHalf = true
        return
      }
      if (!overHalf) return
      overHalf = false
      if (e < 4 || maxHpStacks >= E4_STACKS || !alive()) return
      const before = battle.combatStats(me).HP
      maxHpStacks += 1
      const bonus = Math.max(0, battle.combatStats(me).HP - before)
      party.setStats(me, { maxHp: party.get(me).maxHp + bonus })
      party.gainHp(me, bonus)
      checkHalf()
    }

    timeline.bus.on('hpLost', ({ unit, amount, cause }) => {
      if (unit !== me) return
      addTally(amount)
      if (cause === 'consume') gainCharge(1)
      else bled = true
      checkHalf()
    })
    timeline.bus.on('enemyAttack', () => {
      bled = false
    })
    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit !== me || !bled) return
      bled = false
      gainCharge(attackedChance(battle, hit))
    })
    timeline.bus.on('healed', ({ unit, amount, overheal }) => {
      if (unit !== me) return
      if (lv.major(2)) {
        const requested = amount + overheal
        party.gainHp(me, B2_HEAL_BONUS * requested)
        addTally(B2_HEAL_TALLY * (1 + B2_HEAL_BONUS) * requested)
      }
      checkHalf()
    })

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === HELLSCAPE && modifier.target === me) party.setAggroModifier(me, HELLSCAPE, undefined)
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      charge = 0
      tally = 0
      timeline.modifiers.remove(me, HELLSCAPE)
    })

    // ---------------------------------------------------------------- Talent

    const followUp = () => {
      firing = true
      battle.performAction(me, 'talent_fua', 'followUp', () => {
        party.gainEnergy(me, FUA_ENERGY + (lv.major(3) ? B3_ENERGY : 0))
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'aoe', scaling: s.fua + (e >= 6 ? E6_EXTRA : 0), hit: 0, toughness: TOUGHNESS_FUA, toughnessHits: FUA_HITS }],
        })
        party.heal(me, FUA_HEAL * party.get(me).maxHp * (1 + battle.combatStats(me).OHB), me)
      })
      charge = 0
      firing = false
    }

    const flush = () => {
      if (!firing && charge >= chargeMax - EPSILON && alive() && battle.actionSerialInProgress === undefined) followUp()
    }
    timeline.bus.on('actionUsed', () => flush(), { priority: -100 })
    timeline.bus.on('turnStart', () => flush())
    timeline.bus.on('turnEnd', () => flush())
    // A hit's Charge launches the Follow-Up ATK at once, before the enemy turn's Ultimate window, and after everything else that
    // answers the hit (The Unreachable Side's buff is on it).
    timeline.bus.on('allyHit', () => flush(), { priority: -100 })

    // ---------------------------------------------------------------- actions

    /** The tally as a share of Max HP. */
    const tallyShare = () => Math.min(TALLY_CAP, tally / party.get(me).maxHp)

    const neighbours = (scaling: number, toughness: number): HitPart[] =>
      battle.adjacentEnemies(battle.primary).map((target) => ({ shape: 'single', target, scaling, hit: 0, toughness }))

    const basic = () => {
      if (!inHellscape()) {
        battle.performAction(me, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          party.gainEnergy(me, BASIC_ENERGY)
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC, toughnessHits: BASIC_HITS }] })
        })
        return
      }
      battle.performAction(me, 'forest_of_swords', 'basic', () => {
        party.consumeHp(me, ENHANCED_HP_SHARE * party.get(me).maxHp, me)
        party.gainEnergy(me, ENHANCED_ENERGY)
        const extra = e >= 1 ? E1_TALLY * tallyShare() : 0
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [
            { shape: 'single', scaling: s.enhanced + extra, hit: 0, toughness: TOUGHNESS_ENHANCED, toughnessHits: BASIC_HITS },
            ...neighbours(s.enhancedAdjacent, TOUGHNESS_ENHANCED_ADJACENT),
          ],
        })
      })
    }

    const skill = () => {
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        party.consumeHp(me, SKILL_HP_SHARE * party.get(me).maxHp, me)
        timeline.modifiers.apply({
          id: HELLSCAPE,
          target: me,
          source: me,
          duration: { turns: HELLSCAPE_TURNS, tick: 'turnEnd', countApplicationTurn: true },
        })
        party.setAggroModifier(me, HELLSCAPE, HELLSCAPE_AGGRO)
      })
      // "Using this Skill does not end the current turn."
      if (alive()) basic()
    }

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
        party.gainEnergy(me, ULT_ENERGY)
        const target = ULT_HP_SHARE * party.get(me).maxHp
        if (party.get(me).hp > target) party.consumeHp(me, party.get(me).hp - target, me)
        else {
          party.gainHp(me, target - party.get(me).hp)
          checkHalf()
        }
        const share = tallyShare()
        const main = s.ult + s.ultTally * share + (e >= 1 ? E1_TALLY * share : 0)
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [
            { shape: 'single', scaling: main, hit: 0, toughness: TOUGHNESS_ULT },
            ...neighbours(s.ultAdjacent + s.ultAdjacentTally * share, TOUGHNESS_ULT_ADJACENT),
          ],
        })
        tally = lv.major(1) ? B1_KEPT * Math.min(tally, TALLY_CAP * party.get(me).maxHp) : 0
      })

    const buffs = (): InjectedBuff[] => [
      ...(inHellscape() ? levelBuff('DMG_PERCENT', hellscapeDelta, 'self', 'Blade Hellscape') : []),
      // B3 locked: Fribbels always gives the Follow-Up ATK +20%, so it is taken off again.
      ...(lv.major(3) ? [] : [{ stat: 'DMG_PERCENT', value: -0.2, target: 'self', damageType: 'FUA', label: 'Blade B3 locked' } as const]),
    ]

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => !inHellscape() && battle.skillPoints >= 1, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => party.get(me).energy >= MAX_ENERGY - EPSILON, use: ultimate },
      },

      quantities: {
        hellscape: inHellscape,
        charge: () => charge,
        tally_share: tallyShare,
        max_hp_stacks: () => maxHpStacks,
      },

      attackerState: () => ({
        characterConditionals: {
          enhancedStateActive: inHellscape(),
          hpPercentLostTotal: 0,
          e1BasicUltMultiBoost: true,
          e2CrBuff: true,
          e4MaxHpIncreaseStacks: maxHpStacks,
        },
        injectedBuffs: buffs(),
      }),

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        party.consumeHp(me, TECHNIQUE_HP_SHARE * party.get(me).maxHp, me)
        flush()
      },
    }
  },
}
