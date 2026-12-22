import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { attackedChance } from '../equipment/attackedChance'
import type { UnitId } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Aventurine (1304, the original, not Waveflair), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1304`), his
 * ability script (`ability-script.mjs 1304`, Avatar_Aventurine_00_Ability.json) and Fribbels'
 * vendor/hsr-optimizer/src/lib/conditionals/character/1300/Aventurine.ts. Preservation, Imaginary, 110 energy, DEF scaling.
 * Values are Lv10 / Lv6 (and the eidolon level in brackets).
 *
 * - Basic ATK (Straight Bet): 100% of DEF (110% from E3), +20 energy, +1 Skill Point, toughness 30. E2: first puts -12% All-Type
 *   RES on the target for 3 turns (script: the debuff is added before the damage).
 * - Skill (Cornerstone Deluxe): +30 energy, -1 Skill Point, a Fortified Wager shield of 24% DEF + 320 (25.6% + 356 from E5) on
 *   every ally for 3 turns. Every Fortified Wager stacks on the ally's, up to 200% of the Skill's shield (at his DEF at that
 *   moment), and renews the 3 turns (counted on the holder's turns, ending at the end of the third).
 * - Ultimate (Roulette Shark): costs 110, +5 energy. First gains 1 to 7 Blind Bet (script: `Skill03_CoinAdd` comes before the
 *   debuff and the damage), then Unnerved on the target for 3 turns, then 270% of DEF (291.6% from E3), toughness 90. Unnerved:
 *   allies' hits on it have +15% CRIT DMG (16.2%). E1: afterwards a Fortified Wager on all allies, 100% of the Skill's.
 * - Talent (Shot Loaded Right): an ally holding his Fortified Wager has +50% Effect RES (55%), and when it is attacked he gains
 *   1 Blind Bet. He gains 1 more when he himself is attacked (script: only while he holds a Wager, so 2 per attack on him).
 *   At 7 Blind Bet he uses 7 for a Follow-Up ATK of 7 hits (10 at E4), each 25% DEF (27.5% from E5) on a random enemy, +1
 *   energy and 10 toughness per hit. Blind Bet is capped at 10.
 * - B1 (Leverage): CRIT Rate from DEF above 1600 (Fribbels' conversion). B2 (Hot Hand): at battle start every ally gets the
 *   Skill's shield for 3 turns. B3 (Bingo!): an ally holding his Wager that launches a Follow-Up ATK gives him 1 Blind Bet, 3
 *   times, reset at the start of his turn. After his own Follow-Up ATK every ally gets a Wager of 7.2% DEF + 96, and the ally
 *   with the lowest shield one more.
 * - E1 +20% CRIT DMG for allies holding the Wager (Fribbels). E4: before the Follow-Up ATK DEF +40% for 2 turns, +3 hits. E6:
 *   +50% DMG per teammate holding a shield (any shield), up to 150%.
 * - Technique (The Red or the Black): all allies' DEF +24%, +36% or +60% for 3 turns. The text gives no odds, so the expected
 *   value uses the rates players observed over 400 uses (29% / 60.25% / 10.75%, https://wikiwiki.jp/star-rail/ Aventurine page),
 *   rounded to 30 / 60 / 10: +34.8%. A GUESS until Smitty decides (see the report).
 *
 * Expected value (DESIGN.md): an attack is spread over the allies, so Blind Bet, shields and counts are fractional; the
 * Ultimate's random 1 to 7 is the average of min(n, room under the cap) for n = 1..7; the 7-point threshold is read on the
 * expected count. A follow-up triggered during an action runs after that action; one triggered by an enemy's attack at the
 * end of the enemy's turn.
 *
 * Where the text and Fribbels differ: the B3 shield is 7.2% DEF + 96 in the text (and in the data), 7% + 96 in Fribbels. The kit
 * computes shields itself from the text. Every other value matches.
 *
 * IN-GAME CHECK: the Fortified Wager's 3 turns end at the end of the holder's third turn (read as yes).
 * IN-GAME CHECK: B3's "lowest Shield Effect": the ally is picked before the all-ally shield; a tie goes to the lowest HP.
 *
 * NOT MODELLED:
 * - Resisting Crowd Control (allies are never crowd controlled), and the Talent's Effect RES at a level below the maximum (no
 *   injectable stat, and it changes no damage).
 * - Shield Effect bonuses on him (Self-Enshrouded Recluse and the like), which the kernel's stats do not carry.
 * - The Technique's DEF does not reduce the damage allies take (the party's DEF is fixed); it does raise every DEF-based number.
 * - Aventurine's Technique attack (none: it is a defence Technique).
 */

const MAX_ENERGY = 110
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_HIT_ENERGY = 1

const BLIND_BET_THRESHOLD = 7
const BLIND_BET_CAP = 10
const BLIND_BET_MAX_ROLL = 7
const SELF_ATTACKED_BET = 2
const BINGO_LIMIT = 3
const FUA_HITS = 7
const E4_EXTRA_HITS = 3
const E4_DEF_TURNS = 2
const E2_TURNS = 3
const UNNERVED_TURNS = 3
const SHIELD_TURNS = 3
const SHIELD_CAP_OF_SKILL = 2
const TRACE_SHIELD_DEF = 0.072
const TRACE_SHIELD_FLAT = 96
/** Expected DEF% of the Technique: 30% x 24 + 60% x 36 + 10% x 60 (see the header). */
export const TECHNIQUE_DEF = 0.3 * 0.24 + 0.6 * 0.36 + 0.1 * 0.6
const TECHNIQUE_TURNS = 3
const E6_PER_TEAMMATE = 1

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA_HIT = 10

const EPS = 1e-9

export const SHIELD_KEY = 'aventurine.wager'
export const SHIELD_MODIFIER = 'aventurine.wager'
export const UNNERVED = 'aventurine.unnerved'
export const E2_RES_DOWN = 'aventurine.e2_res_down'
export const E4_DEF = 'aventurine.e4_def'
export const TECHNIQUE_MODIFIER = 'aventurine.technique_def'

/** Ability multiples and shield formula by eidolon (E3: Ultimate, Basic ATK; E5: Skill, Talent). */
export function aventurineScalings(eidolon: number) {
  const ultUp = eidolon >= 3
  const skillUp = eidolon >= 5
  return {
    basic: ultUp ? 1.1 : 1.0,
    ult: ultUp ? 2.916 : 2.7,
    unnervedCd: ultUp ? 0.162 : 0.15,
    skillShield: skillUp ? { defShare: 0.256, flat: 356 } : { defShare: 0.24, flat: 320 },
    fuaHit: skillUp ? 0.275 : 0.25,
  }
}

/** Expected Blind Bet gained from the Ultimate's 1 to 7 with `held` already held, under the cap of 10. */
export function expectedUltimateBet(held: number): number {
  const room = Math.max(0, BLIND_BET_CAP - held)
  let total = 0
  for (let n = 1; n <= BLIND_BET_MAX_ROLL; n++) total += Math.min(n, room)
  return total / BLIND_BET_MAX_ROLL
}

export const Aventurine: Kit = {
  characterId: '1304',
  path: 'Preservation',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = aventurineScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '130401', 0),
      ult: max.ult * lv.ratio('ult', '130403', 1),
      unnervedCd: max.unnervedCd * lv.ratio('ult', '130403', 2),
      skillShield: {
        defShare: max.skillShield.defShare * lv.ratio('skill', '130402', 0),
        flat: max.skillShield.flat * lv.ratio('skill', '130402', 1),
      },
      fuaHit: max.fuaHit * lv.ratio('talent', '130404', 2),
    }
    const fuaHits = FUA_HITS + (e >= 4 ? E4_EXTRA_HITS : 0)

    let blindBet = 0
    let bingoCount = 0
    let depth = 0
    let flushing = false

    const downed = () => party.get(me).downed
    const addBet = (n: number) => {
      if (downed() || !(n > 0)) return
      blindBet = Math.min(BLIND_BET_CAP, blindBet + n)
    }

    /** Every ally a shield reaches: the characters and the memosprites on the field, standing. */
    const allies = (): UnitId[] =>
      battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter((id) => party.has(id) && !party.get(id).downed)

    const wagered = (id: UnitId) => party.has(id) && party.shieldOf(id, SHIELD_KEY) > EPS

    // ---------------------------------------------------------------- shields

    const def = () => battle.combatStats(me).DEF
    const skillShieldAt = (currentDef: number) => s.skillShield.defShare * currentDef + s.skillShield.flat

    const addShield = (ally: UnitId, amount: number, cap: number) => {
      if (party.get(ally).downed) return
      const current = party.shieldOf(ally, SHIELD_KEY)
      const next = Math.max(current, Math.min(current + amount, cap))
      // Removed first so that every application is announced (`shieldGranted`), a capped one too.
      party.setShield(ally, SHIELD_KEY, undefined)
      party.setShield(ally, SHIELD_KEY, next, me)
      modifiers.apply({ id: SHIELD_MODIFIER, target: ally, source: me, duration: { turns: SHIELD_TURNS, tick: 'turnEnd' } })
    }

    /** `amount` (by default the Skill's shield) to every ally, stacking up to 200% of the Skill's. */
    const shieldAll = (currentDef: number, amount = skillShieldAt(currentDef)) => {
      const cap = SHIELD_CAP_OF_SKILL * skillShieldAt(currentDef)
      for (const ally of allies()) addShield(ally, amount, cap)
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === SHIELD_MODIFIER && party.has(modifier.target)) party.setShield(modifier.target, SHIELD_KEY, undefined)
    })

    // ---------------------------------------------------------------- Follow-Up ATK

    const followUp = () => {
      battle.performAction(me, 'follow_up', 'followUp', () => {
        if (e >= 4) modifiers.apply({ id: E4_DEF, target: me, source: me, duration: { turns: E4_DEF_TURNS, tick: 'turnEnd' } })
        blindBet = Math.max(0, blindBet - BLIND_BET_THRESHOLD)
        party.gainEnergy(me, FUA_HIT_ENERGY * fuaHits)
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [{ shape: 'bounce', scaling: s.fuaHit, hits: fuaHits, hit: 0, toughness: TOUGHNESS_FUA_HIT }],
        })
        if (lv.major(3)) {
          const currentDef = def()
          const amount = TRACE_SHIELD_DEF * currentDef + TRACE_SHIELD_FLAT
          const lowest = allies().reduce<UnitId | undefined>((best, id) => {
            if (best === undefined) return id
            const diff = party.shield(id) - party.shield(best)
            return diff < -EPS || (Math.abs(diff) <= EPS && party.get(id).hp < party.get(best).hp - EPS) ? id : best
          }, undefined)
          shieldAll(currentDef, amount)
          if (lowest !== undefined) addShield(lowest, amount, SHIELD_CAP_OF_SKILL * skillShieldAt(currentDef))
        }
      })
    }

    /** Uses the Talent's Follow-Up ATK while Blind Bet is at 7: after the action that filled it, not inside it. */
    const flush = () => {
      if (flushing || depth > 0) return
      flushing = true
      try {
        while (blindBet >= BLIND_BET_THRESHOLD - EPS && !downed() && !party.isDeparted(me)) followUp()
      } finally {
        flushing = false
      }
    }

    // ---------------------------------------------------------------- what is attacked, and what teammates do

    /** Who held a Wager when the enemy's attack began: a hit can use it up before `allyHit` is heard. */
    let wageredAtAttack = new Set<UnitId>()
    timeline.bus.on('enemyAttack', () => { wageredAtAttack = new Set(allies().filter(wagered)) })
    timeline.bus.on('allyHit', (hit) => {
      if (!wageredAtAttack.has(hit.unit)) return
      addBet(attackedChance(battle, hit) * (hit.unit === me ? SELF_ATTACKED_BET : 1))
    })

    timeline.bus.on('actionStarted', () => { depth++ })
    timeline.bus.on('actionUsed', () => { depth-- }, { priority: 10 })
    timeline.bus.on('actionUsed', (action) => {
      if (!lv.major(3) || downed() || action.kind !== 'followUp' || action.summon !== undefined) return
      if (action.actor === me || action.owner === me || !wagered(action.actor) || action.enemiesHit.length === 0) return
      if (bingoCount >= BINGO_LIMIT) return
      bingoCount++
      addBet(1)
    })
    timeline.bus.on('actionUsed', () => flush(), { priority: -10 })
    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit === me) bingoCount = 0
    })
    timeline.bus.on('turnEnd', () => flush())

    // ---------------------------------------------------------------- the debuffs

    const unnerved = (enemy: UnitId) => certain(battle.presence(enemy, UNNERVED))
    const resDown = (enemy: UnitId) => certain(battle.presence(enemy, E2_RES_DOWN))
    const teammatesShielded = () => Math.min(3, E6_PER_TEAMMATE * allies().filter((id) => id !== me && party.shield(id) > EPS).length)

    const debuffSwitches = (enemy: UnitId): ConditionalValues => ({ enemyUnnervedDebuff: unnerved(enemy), e2ResShred: resDown(enemy) })

    const unnervedLevel = (enemy: UnitId, target: 'self' | 'team'): InjectedBuff[] =>
      unnerved(enemy) ? levelBuff('CRIT_DMG', s.unnervedCd - max.unnervedCd, target, 'Aventurine Unnerved') : []

    const techniqueDef = (unit: string, target: 'self' | 'team'): InjectedBuff[] =>
      modifiers.has(unit, TECHNIQUE_MODIFIER)
        ? [{ stat: 'DEF_PERCENT', value: TECHNIQUE_DEF, target, label: 'Aventurine Technique' }]
        : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              if (e >= 2) {
                battle.applyDebuff({ id: E2_RES_DOWN, target: battle.primary, source: me, duration: { turns: E2_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - EPS,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              shieldAll(def())
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              addBet(expectedUltimateBet(blindBet))
              battle.applyDebuff({ id: UNNERVED, target: battle.primary, source: me, duration: { turns: UNNERVED_TURNS, tick: 'turnEnd' } })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              if (e >= 1) shieldAll(def())
            }),
        },
      },

      quantities: {
        blind_bet: () => blindBet,
        bingo_count: () => bingoCount,
        /** The shield he holds from this kit. */
        wager: () => (party.has(me) ? party.shieldOf(me, SHIELD_KEY) : 0),
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          defToCrBoost: lv.major(1),
          fuaHitsOnTarget: fuaHits,
          fortifiedWagerBuff: wagered(me),
          e4DefBuff: modifiers.has(me, E4_DEF),
          e6ShieldStacks: teammatesShielded(),
          ...debuffSwitches(enemy),
        },
        injectedBuffs: [...unnervedLevel(enemy, 'self'), ...techniqueDef(me, 'self')],
      }),

      teammateState: (attacker, enemy) => ({
        characterConditionals: { fortifiedWagerBuff: wagered(attacker.key), ...debuffSwitches(enemy) },
        injectedBuffs: [...unnervedLevel(enemy, 'team'), ...techniqueDef(attacker.key, 'team')],
      }),

      onBattleStart: ({ techniques }) => {
        // Technique first (script priority -80), so the Hot Hand shield is sized with its DEF.
        if (techniques) {
          for (const id of allies()) {
            modifiers.apply({ id: TECHNIQUE_MODIFIER, target: id, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
          }
        }
        if (lv.major(2)) shieldAll(def())
      },
    }
  },
}
