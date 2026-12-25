import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Mydei (1404), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1404`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1400/Mydei.ts. Ability script: `ability-script.mjs 1404`.
 * Destruction, Imaginary, Max Energy 160. Everything he deals scales on his Max HP. Values are E0 (E3 / E5 in brackets).
 *
 * - Basic ATK: 50% (55%), +20 energy, +1 SP.  Skill: no SP; 50% of current HP (never below 1), 90% (99%) / 50% (55%) blast, +30.
 * - Ultimate (160, +5): heal 20% (21%) Max HP, +20 Charge, 160% (172.8%) / 100% (108%) blast, Taunt on those 3 for 2 turns.
 * - Talent: 1 Charge per 1% of Max HP lost (cap 200). Damage from enemies counts (1 + B3 ratio) times.
 *   At 100 Charge (not yet in Vendetta, HP above 0): after the current action, -100, Vendetta, heal 25% (27%), advance 100%.
 *   Vendetta: Max HP +50%, DEF 0, Basic ATK disabled, the turn's ability is Kingslayer Be King (35% current HP, 110% (121%) /
 *   66% (72.6%), +30 energy). At 150 Charge (E6: 100): an extra turn with Godslayer Be God (-150, 280% (308%) / 168%
 *   (184.8%), +10 energy, no Charge gained while it is used).
 *   Killing blow in Vendetta: heal 50% Max HP, Charge 0, Vendetta ends. B1: 3 times per battle he stays in Vendetta and keeps
 *   his Charge instead (script: InsertExit does not clear it).
 * - B3: at battle start, per 100 Max HP above 4000 (at most 4000 counted): CRIT Rate +1.2%, Charge from enemy DMG +2.5%, HP
 *   restored when healed +0.75%. Fribbels' code uses 5000 and 1.6% (its own text says 4000 and 1.2%): its switch is off and
 *   the text's CRIT Rate is injected.
 * - E1: Godslayer +30% on the main multiple, all enemies take the main multiple.  E2: DEF ignore 15% in Vendetta; in
 *   Vendetta 40% of HP healed becomes Charge (as % of Max HP), at most 40, the tally resetting after any action or turn.
 *   E4: in Vendetta CRIT DMG +30% and 10% Max HP after an enemy's attack on him.  E6: Vendetta from the start, Godslayer 100.
 *   E2 and E4 hang on the Vendetta modifier in the script, so Fribbels' E4 switch is only on in Vendetta.
 * - Technique: Taunt on all enemies 1 turn and +50 Charge.
 * - Cyrene's Ode to Strife (once per battle): in Vendetta a free Godslayer in an extra turn, CRIT DMG +200% (220%) for that
 *   attack only (Fribbels would give it to every enhanced Skill); otherwise advance 100%.
 *
 * IN-GAME CHECK: whether gaining Max HP on entering Vendetta raises current HP by the same amount (read as yes, as Phainon).
 * IN-GAME CHECK: whether E2 counts overheal (read as yes: the whole heal, as Contained Dark Tide does).
 * IN-GAME CHECK: whether his own heals get his Outgoing Healing Boost and B3's healing received (read as yes).
 * IN-GAME CHECK: E4's heal against a multi-ally or multi-hit attack (read as 10% x the chance he was hit, once per attack).
 *
 * NOT MODELLED:
 * - Healing received from OTHER units is not raised by B3 (or Flame of Blood): `Party.heal` has no incoming-healing hook.
 * - The Technique's 80% Max HP hit (the kernel has no Technique ability to price it on).
 * - Crowd Control immunity and dispels (allies carry no debuffs).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const GODSLAYER_ENERGY = 10

const CHARGE_CAP = 200
const VENDETTA_COST = 100
const GODSLAYER_COST = 150
const E6_GODSLAYER_COST = 100
const ULT_CHARGE = 20
const TECHNIQUE_CHARGE = 50
const E6_START_CHARGE = 100
const REVIVES = 3

const SKILL_HP_SHARE = 0.5
const KINGSLAYER_HP_SHARE = 0.35
const VENDETTA_HP_SHARE = 0.5
const REVIVE_HEAL = 0.5
const E1_BONUS = 0.3
const E2_SHARE = 0.4
const E2_CAP = 40
const E4_HEAL = 0.1

const B3_BASE_HP = 4000
const B3_MAX_EXCESS = 4000
const B3_CRIT_RATE = 0.012
const B3_CHARGE_RATIO = 0.025
const B3_HEAL_TAKEN = 0.0075

const ULT_TAUNT_TURNS = 2
const TECHNIQUE_TAUNT_TURNS = 1

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_ULT_ADJACENT = 60
const TOUGHNESS_GODSLAYER = 90
const TOUGHNESS_GODSLAYER_ADJACENT = 60
const EPSILON = 1e-9

export function mydeiScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 0.55 : 0.5,
    skill: e3 ? 0.99 : 0.9,
    skillAdjacent: e3 ? 0.55 : 0.5,
    kingslayer: e3 ? 1.21 : 1.1,
    kingslayerAdjacent: e3 ? 0.726 : 0.66,
    godslayer: e3 ? 3.08 : 2.8,
    godslayerAdjacent: e3 ? 1.848 : 1.68,
    ult: e5 ? 1.728 : 1.6,
    ultAdjacent: e5 ? 1.08 : 1.0,
    ultHeal: e5 ? 0.21 : 0.2,
    vendettaHeal: e5 ? 0.27 : 0.25,
  }
}

export const Mydei: Kit = {
  characterId: '1404',
  path: 'Destruction',
  element: 'Imaginary',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = mydeiScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '140401', 0),
      skill: base.skill * lv.ratio('skill', '140402', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '140402', 1),
      kingslayer: base.kingslayer * lv.ratio('skill', '140409', 0),
      kingslayerAdjacent: base.kingslayerAdjacent * lv.ratio('skill', '140409', 1),
      godslayer: base.godslayer * lv.ratio('skill', '140411', 0),
      godslayerAdjacent: base.godslayerAdjacent * lv.ratio('skill', '140411', 1),
      ult: base.ult * lv.ratio('ult', '140403', 0),
      ultAdjacent: base.ultAdjacent * lv.ratio('ult', '140403', 1),
      ultHeal: base.ultHeal + lv.delta('ult', '140403', 2),
      vendettaHeal: base.vendettaHeal + lv.delta('talent', '140404', 0),
    }
    const godslayerCost = e >= 6 ? E6_GODSLAYER_COST : GODSLAYER_COST
    const taunt = `mydei.taunt:${me}`
    const guardKey = `mydei.vendetta:${me}`

    let charge = 0
    let vendetta = false
    let entering = false
    let revives = lv.major(1) ? REVIVES : 0
    /** Godslayers waiting for their extra turn: 'charge' pays, 'ode' is Cyrene's free one. */
    let queue: ('charge' | 'ode')[] = []
    let usingGodslayer = false
    let odeAttack = false
    let odeUsed = false
    /** E2: Charge converted from healing since the last action. */
    let healTally = 0
    /** B3, fixed at battle start: the number of 100s of Max HP above 4000. */
    let steps = 0
    let maxHpBonus = 0
    let baseDef = 0

    const alive = () => !party.get(me).downed && party.get(me).hp > 0

    const queueGodslayer = () => {
      if (!vendetta || queue.includes('charge') || charge < godslayerCost - EPSILON) return
      queue.push('charge')
      battle.grantExtraTurn(me)
    }
    const gainCharge = (amount: number) => {
      if (!(amount > 0)) return
      charge = Math.min(CHARGE_CAP, charge + amount)
      queueGodslayer()
    }

    /** A heal he gives himself. */
    const selfHeal = (share: number) => {
      if (party.get(me).downed) return
      const boost = 1 + battle.combatStats(me).OHB + (lv.major(3) ? B3_HEAL_TAKEN * steps : 0)
      party.heal(me, share * party.get(me).maxHp * boost, me)
    }

    // ---------------------------------------------------------------- Vendetta

    const enterVendetta = () => {
      if (entering || vendetta || charge < VENDETTA_COST - EPSILON || !alive()) return
      entering = true
      charge -= VENDETTA_COST
      battle.performAction(me, 'vendetta', 'trigger', () => {
        const before = battle.combatStats(me).HP
        vendetta = true
        maxHpBonus = Math.max(0, battle.combatStats(me).HP - before)
        baseDef = party.get(me).def
        party.setStats(me, { maxHp: party.get(me).maxHp + maxHpBonus, def: 0 })
        party.gainHp(me, maxHpBonus)
        selfHeal(s.vendettaHeal)
        timeline.advance(me, 1)
      })
      entering = false
      queueGodslayer()
    }

    const exitVendetta = () => {
      if (!vendetta) return
      vendetta = false
      charge = 0
      // The queued Godslayers go with the state (script: the inserted turn is aborted).
      if (queue.length > 0) timeline.cancelExtraTurns(me)
      queue = []
      party.setStats(me, { maxHp: party.get(me).maxHp - maxHpBonus, def: baseDef })
      maxHpBonus = 0
    }

    /** The Talent's entry is an inserted ability: it waits for the action or enemy turn in progress to finish. */
    const flush = () => {
      if (battle.actionSerialInProgress === undefined) enterVendetta()
    }

    party.addKnockdownGuard(guardKey, ({ unit }) => (unit === me && vendetta ? 1 : undefined))
    timeline.bus.on('knockdownPrevented', ({ unit, by, hp }) => {
      if (unit !== me || by !== guardKey) return
      const boost = 1 + battle.combatStats(me).OHB + (lv.major(3) ? B3_HEAL_TAKEN * steps : 0)
      party.heal(me, REVIVE_HEAL * party.get(me).maxHp * boost - hp, me)
      if (revives > 0) {
        revives -= 1
        queueGodslayer()
      } else exitVendetta()
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit !== me) return
      queue = []
      charge = 0
    })

    // ---------------------------------------------------------------- Charge

    timeline.bus.on('hpLost', ({ unit, amount, source }) => {
      if (unit !== me || usingGodslayer) return
      const ratio = enemies.has(source) && lv.major(3) ? B3_CHARGE_RATIO * steps : 0
      gainCharge((amount / party.get(me).maxHp) * 100 * (1 + ratio))
    })
    timeline.bus.on('healed', ({ unit, amount, overheal }) => {
      if (unit !== me || e < 2 || !vendetta || usingGodslayer) return
      const gained = Math.min(E2_CAP - healTally, ((amount + overheal) / party.get(me).maxHp) * 100 * E2_SHARE)
      if (!(gained > 0)) return
      healTally += gained
      gainCharge(gained)
    })
    timeline.bus.on('allyHit', ({ unit, hits }) => {
      if (unit !== me || e < 4 || !vendetta || !alive()) return
      selfHeal(E4_HEAL * Math.min(1, hits))
    })

    // ---------------------------------------------------------------- entry points and Cyrene's Ode

    const useOde = () => {
      if (odeUsed || !alive() || !battle.cyreneEffect(me).active) return
      odeUsed = true
      if (vendetta) {
        queue.push('ode')
        battle.grantExtraTurn(me)
      } else timeline.advance(me, 1)
    }

    timeline.bus.on('actionUsed', () => {
      healTally = 0
      flush()
      if (battle.actionSerialInProgress === undefined) useOde()
      // Late: what else reacts to the action sees him as he was during it.
    }, { priority: -100 })
    timeline.bus.on('turnStart', () => flush())
    timeline.bus.on('turnEnd', () => {
      healTally = 0
      flush()
    })

    // ---------------------------------------------------------------- actions

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
      })

    const blast = (scaling: number, adjacent: number, toughness: number, adjacentToughness: number): HitPart => ({
      shape: 'blast',
      scaling,
      adjacent,
      hit: 0,
      toughness,
      adjacentToughness,
    })

    /** Skill and Kingslayer: the HP cost, the energy, the blast. */
    const skillUse = (name: 'skill' | 'kingslayer') =>
      battle.performAction(me, name, 'skill', () => {
        const enhanced = name === 'kingslayer'
        party.consumeHp(me, (enhanced ? KINGSLAYER_HP_SHARE : SKILL_HP_SHARE) * party.get(me).hp, me)
        party.gainEnergy(me, SKILL_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [
            blast(enhanced ? s.kingslayer : s.skill, enhanced ? s.kingslayerAdjacent : s.skillAdjacent, TOUGHNESS_SKILL, TOUGHNESS_SKILL_ADJACENT),
          ],
        })
      })

    const godslayer = () => {
      const kind = queue.shift()!
      if (kind === 'charge') charge = Math.max(0, charge - godslayerCost)
      else odeAttack = true
      usingGodslayer = true
      battle.performAction(me, 'godslayer', 'skill', () => {
        party.gainEnergy(me, GODSLAYER_ENERGY)
        const main = s.godslayer + (e >= 1 ? E1_BONUS : 0)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [e >= 1
            ? { shape: 'aoe', scaling: main, hit: 0, toughness: TOUGHNESS_GODSLAYER }
            : blast(main, s.godslayerAdjacent, TOUGHNESS_GODSLAYER, TOUGHNESS_GODSLAYER_ADJACENT)],
        })
      })
      usingGodslayer = false
      odeAttack = false
      queueGodslayer()
    }

    const skill = () => {
      if (!vendetta) {
        skillUse('skill')
        return
      }
      const turn = timeline.activeTurn
      if (turn?.unit === me && turn.extra && queue.length > 0) godslayer()
      else skillUse('kingslayer')
    }

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
        party.gainEnergy(me, ULT_ENERGY)
        selfHeal(s.ultHeal)
        gainCharge(ULT_CHARGE)
        battle.attack({ attacker: me, ability: 'ULT', parts: [blast(s.ult, s.ultAdjacent, TOUGHNESS_ULT, TOUGHNESS_ULT_ADJACENT)] })
        for (const enemy of [battle.primary, ...battle.adjacentEnemies(battle.primary)]) applyTaunt(enemy, ULT_TAUNT_TURNS)
      })

    function applyTaunt(enemy: UnitId, turns: number): void {
      battle.applyDebuff({ id: taunt, target: enemy, source: me, duration: { turns, tick: 'turnEnd' } })
      enemies.setForcedTarget(enemy, me)
    }
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === taunt) enemies.setForcedTarget(modifier.target, undefined)
    })

    const critRate = (): InjectedBuff[] =>
      lv.major(3) && steps > 0 ? [{ stat: 'CRIT_RATE', value: B3_CRIT_RATE * steps, target: 'self', label: 'Mydei Bloodied Chiton' }] : []

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => !vendetta, use: basic },
        skill: { kind: 'skill', canUse: () => true, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => party.get(me).energy >= MAX_ENERGY, use: ultimate },
      },

      quantities: {
        vendetta: () => vendetta,
        charge: () => charge,
        godslayer_pending: () => queue.length > 0,
        revives: () => revives,
      },

      attackerState: () => ({
        characterConditionals: {
          skillEnhances: usingGodslayer ? 2 : vendetta ? 1 : 0,
          vendettaState: vendetta,
          hpToCrConversion: false,
          cyreneSpecialEffect: odeAttack,
          e1EnhancedSkillBuff: true,
          e2DefPen: true,
          e4CdBuff: vendetta,
        },
        injectedBuffs: critRate(),
      }),

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        const excess = Math.min(B3_MAX_EXCESS, Math.max(0, battle.combatStats(me).HP - B3_BASE_HP))
        steps = Math.floor(excess / 100 + EPSILON)
        if (e >= 6) gainCharge(E6_START_CHARGE)
        if (techniques) {
          for (const enemy of enemies.ids) applyTaunt(enemy, TECHNIQUE_TAUNT_TURNS)
          gainCharge(TECHNIQUE_CHARGE)
        }
        flush()
      },
    }
  },
}
