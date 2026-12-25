import type { Battle, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { BALEFIRE_BIND } from '../equipment/defDownStates'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Mortenax Blade (1507), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1507`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1500/MortenaxBlade.ts. Ability script: `ability-script.mjs 1507`.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 160. Basic ATK: 50% (55%) Max HP, enhanced 100% (110%), +20 energy, +1 SP, Taunts the target for 1 turn.
 * - Skill (only in Infinite Fury and above 1 HP, no SP): consumes 10% Max HP (down to 1), 72% (79.2%) Max HP to all and 4 x
 *   24% (26.4%) on random enemies, +30 energy.
 * - Ultimate "Fornax Ex Corpore" (160 energy, +5): Balefire Bind on all enemies (DEF -30% (32%), DMG taken +50% (54%), 2
 *   turns), consumes 20% Max HP, deploys the Zone (Infinite Fury: CRIT Rate +20%, CRIT DMG +60% (66%)). No damage. The ability
 *   script then refills his energy to full (`Skill03_Phase02` ModifySPNew AddRatio 1), which the text does not say; followed.
 * - Ultimate "Tenax Per Ignem" (in the Zone, 160, +5): 350% (378%) Max HP to all (E6: x1.5).
 * - Infinite Fury ends at the start of the countdown's turn (SPD 70), or on a killing blow, which instead restores 50% Max HP.
 * - Talent (in the Zone): after each attack an ally makes on an enemy (his own too), Balefire Bind on the enemies it hit and 1
 *   Charge. At 9 (E2: 7) Charge and above 1 HP: consume them, +25 (27) energy, use the Skill once as a Follow-Up ATK.
 * - B1: 75% energy at the start of battle and when the Zone is dispelled. Energy above the cap is stored (max 80); after an
 *   Ultimate the store empties into his energy, and what does not fit is stored again (script: `PointB1_ReturnSpValue`). B2: in the Zone, +1000% aggro, 50% DMG taken off, a
 *   hit on him binds the attacker and gives 1 Charge. B3: in the Zone, allies deal 50% more DMG; 75% more Ultimate DMG for all
 *   if there is another Nihility character, else 75% more DMG for him (Fribbels).
 * - E1: enemies -20% All-Type RES in the Zone (Fribbels); the extra Skill delays the countdown 15%. E2: allies' Ultimate is a
 *   Follow-Up ATK and Follow-Up ATK DMG +75% (Fribbels; not zone-gated). E4: B3 +50% more. E6: in the Zone, losing HP gives 1
 *   Charge, again after any turn ends; Tenax x1.5.
 * - Technique: Taunts all enemies 1 turn, he takes 90% less DMG for 2 turns.
 *
 * Fribbels ties the Bind's DEF -30% and +50% DMG taken to the Zone. Here they follow the debuff on each enemy (it can outlast
 * the Zone, or lapse in it): the difference is injected.
 *
 * Balefire Bind from the Talent and B2 is applied outside the ally's action, so it is logged as an action of his own,
 * `balefire_bind` (kind `trigger`), as Jiaoqiu's Zone is. The extra Skill is level-tied to the Skill; its own skill row (150709)
 * holds only the 10% HP cost, the same at every level.
 *
 * IN-GAME CHECK: the Fornax energy refill (above).
 * IN-GAME CHECK: whether Balefire Bind from the Talent gives Acheron a Slashed Dream on top of the ally's own debuff. Read as yes.
 * IN-GAME CHECK: whether a summon that is not a memosprite (Lightning-Lord) is an "ally target". Read as no.
 * IN-GAME CHECK: which turn phase counts down Balefire Bind and Taunt. Read as the end of the enemy's turn.
 * IN-GAME CHECK: whether Charge is kept when Infinite Fury ends. Read as kept.
 *
 * NOT MODELLED:
 * - B1's dispel of debuffs on himself (allies carry none) and B2's Incoming Healing +50% (no hook).
 * - The technique's attack (its toughness damage included).
 */

const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
/** B1: the most overflow energy he stores. */
const STORE_CAP = 80
/** B1: the share of Max Energy he is filled to. */
const START_SHARE = 0.75

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_BOUNCE = 15
const TOUGHNESS_ULT = 60
const BOUNCES = 4

const SKILL_HP_COST = 0.1
const ULT_HP_COST = 0.2
const RESTORE_HP = 0.5
const COUNTDOWN_SPD = 70
const BIND_TURNS = 2
const TAUNT_TURNS = 1
const TECHNIQUE_REDUCTION = 0.9
const TECHNIQUE_TURNS = 2
const FURY_REDUCTION = 0.5
const FURY_AGGRO = 10
const E1_DELAY = 0.15
const E6_ULT = 1.5
const CHARGE_CAP = 9
const E2_CHARGE_CAP = 7
const EPSILON = 1e-9

/** Fribbels' values for the B3 and E4 boosts, to take off again when B3 is locked. */
const HEART_ALLY = 0.5
const HEART_EXTRA = 0.75

export function mortenaxBladeScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 0.55 : 0.5,
    enhancedBasic: eidolon >= 5 ? 1.1 : 1.0,
    skillAoe: eidolon >= 5 ? 0.792 : 0.72,
    skillBounce: eidolon >= 5 ? 0.264 : 0.24,
    tenax: eidolon >= 3 ? 3.78 : 3.5,
    defDown: eidolon >= 3 ? 0.32 : 0.3,
    vulnerability: eidolon >= 3 ? 0.54 : 0.5,
    critDmg: eidolon >= 3 ? 0.66 : 0.6,
    chargeEnergy: eidolon >= 3 ? 27 : 25,
  }
}

export const MortenaxBlade: Kit = {
  characterId: '1507',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    if (e >= 2) {
      // E2: "when an ally character uses Ultimate to deal DMG, it is considered as having launched Follow-Up ATK". Whether it deals any
      // is known once it has been used, so an Ultimate that hits nothing counts the first time and never again.
      const harmless = new Set<string>()
      battle.countAsFollowUp(({ actor, kind }) => kind === 'ultimate' && battle.isCharacter(actor) && !harmless.has(actor))
      battle.timeline.bus.on('actionUsed', ({ actor, kind, enemiesHit }) => {
        if (kind === 'ultimate' && enemiesHit.length === 0) harmless.add(actor)
      })
    }
    const base = mortenaxBladeScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '150701', 0),
      enhancedBasic: base.enhancedBasic * lv.ratio('basic', '150708', 0),
      skillAoe: base.skillAoe * lv.ratio('skill', '150702', 0),
      skillBounce: base.skillBounce * lv.ratio('skill', '150702', 2),
      tenax: base.tenax * lv.ratio('ult', '150714', 0) * (e >= 6 ? E6_ULT : 1),
      chargeEnergy: base.chargeEnergy + lv.delta('talent', '150704', 1),
    }
    const defDelta = lv.delta('ult', '150703', 6)
    const vulnerabilityDelta = lv.delta('ult', '150703', 3)
    const critDmgDelta = lv.delta('ult', '150703', 2)
    const chargeCap = e >= 2 ? E2_CHARGE_CAP : CHARGE_CAP
    const otherNihility = battle.members.some((m) => m.key !== me && m.kit.path === 'Nihility')

    const bind = `${BALEFIRE_BIND}:${me}`
    const taunt = `mortenax_blade.taunt:${me}`
    const technique = `mortenax_blade.technique:${me}`
    const countdown = `${me}.infinite_fury`
    const furyKey = 'mortenax_blade.fury'
    const techniqueKey = 'mortenax_blade.technique'

    let fury = false
    let charge = 0
    let usingExtra = false
    /** B1: overflow energy kept for after his next Ultimate. */
    let stored = 0
    /** The chance E6's once-per-turn Charge is still unused. */
    let e6Ready = 1

    /** Balefire Bind on `enemy` with probability `chance`, combined with what is already there. */
    const addBind = (enemy: UnitId, chance = 1) => {
      battle.applyDebuff({ id: bind, target: enemy, source: me, chance, duration: { turns: BIND_TURNS, tick: 'turnEnd' } })
    }

    const applyTaunt = (enemy: UnitId) => {
      battle.applyDebuff({ id: taunt, target: enemy, source: me, duration: { turns: TAUNT_TURNS, tick: 'turnEnd' } })
      enemies.setForcedTarget(enemy, me)
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === taunt) enemies.setForcedTarget(modifier.target, undefined)
      if (modifier.id === technique) party.setDamageReduction(me, techniqueKey, undefined)
    })

    timeline.bus.on('energyOverflowed', ({ unit, amount }) => {
      if (unit === me && lv.major(1)) stored = Math.min(STORE_CAP, stored + amount)
    })
    const returnStored = () => {
      const back = stored
      stored = 0
      party.gainEnergy(me, back, { fixed: true })
    }

    const refillEnergy = () => {
      if (!lv.major(1)) return
      const missing = START_SHARE * MAX_ENERGY - party.get(me).energy
      if (missing > 0) party.gainEnergy(me, missing, { fixed: true })
    }

    const endFury = () => {
      if (!fury) return
      fury = false
      battle.removeSummon(countdown)
      party.setDamageReduction(me, furyKey, undefined)
      party.setAggroModifier(me, furyKey, undefined)
      refillEnergy()
    }

    const startFury = () => {
      fury = true
      battle.addSummon({ id: countdown, owner: me, baseSpd: COUNTDOWN_SPD, takeTurn: endFury })
      if (lv.major(2)) {
        party.setDamageReduction(me, furyKey, FURY_REDUCTION)
        party.setAggroModifier(me, furyKey, FURY_AGGRO)
      }
    }

    party.addKnockdownGuard(furyKey, ({ unit }) => {
      if (unit !== me || !fury) return undefined
      endFury()
      return RESTORE_HP * party.get(me).maxHp
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) endFury()
    })

    const consume = (share: number) => party.consumeHp(me, share * party.get(me).maxHp, me)

    /** The Skill, ordinary or extra: the HP cost, the energy and the attack. */
    const useSkill = (ability: 'SKILL' | 'FUA') => {
      consume(SKILL_HP_COST)
      party.gainEnergy(me, SKILL_ENERGY)
      battle.attack({
        attacker: me,
        ability,
        parts: [
          { shape: 'aoe', scaling: s.skillAoe, hit: 0, toughness: TOUGHNESS_SKILL },
          { shape: 'bounce', scaling: s.skillBounce, hits: BOUNCES, hit: 0, toughness: TOUGHNESS_BOUNCE },
        ],
      })
    }

    const tryExtraSkill = () => {
      while (fury && !usingExtra && charge >= chargeCap - EPSILON) {
        const state = party.get(me)
        if (state.downed || state.hp <= 1) {
          charge = chargeCap
          return
        }
        usingExtra = true
        charge = Math.max(0, charge - chargeCap)
        party.gainEnergy(me, s.chargeEnergy)
        battle.performAction(me, 'extra_skill', 'followUp', () => useSkill('FUA'))
        usingExtra = false
        if (e >= 1 && timeline.has(countdown)) timeline.delay(countdown, E1_DELAY)
      }
    }

    // The Talent: after each attack an ally makes on an enemy.
    timeline.bus.on('actionUsed', (action) => {
      if (action.kind === 'trigger') return
      if (fury && battle.isAlly(action.actor) && action.enemiesHit.length > 0) {
        charge += 1
        battle.performAction(me, 'balefire_bind', 'trigger', () => {
          for (const enemy of action.enemiesHit) addBind(enemy, action.hitChance[enemy] ?? 1)
        })
      }
      tryExtraSkill()
    })

    const gainE6 = (chance: number) => {
      if (e < 6 || !fury) return
      const gained = e6Ready * chance
      e6Ready -= gained
      charge += gained
    }

    timeline.bus.on('turnEnd', () => {
      e6Ready = 1
    })
    timeline.bus.on('hpLost', ({ unit, cause }) => {
      if (unit === me && cause === 'consume') gainE6(1)
    })
    // B2 and E6 on an enemy's hit. `hits` is the expected number of times he is hit.
    timeline.bus.on('allyHit', ({ unit, enemy, hits, damage }) => {
      if (unit !== me || !fury) return
      const chance = Math.min(1, hits)
      if (!(chance > EPSILON)) return
      if (damage > 0) gainE6(chance)
      if (lv.major(2)) {
        charge += chance
        battle.performAction(me, 'balefire_bind', 'trigger', () => addBind(enemy, chance))
      }
      tryExtraSkill()
    })

    /** The buffs Fribbels cannot give by itself, against `enemy`: the Bind where it really is, the levels, a locked B3. */
    const corrections = (enemy: UnitId): InjectedBuff[] => {
      const bound = battle.presence(enemy, bind)
      const zone = fury ? 1 : 0
      const def = bound * (base.defDown + defDelta) - zone * base.defDown
      const vulnerability = bound * (base.vulnerability + vulnerabilityDelta) - zone * base.vulnerability
      const out: InjectedBuff[] = [
        ...levelBuff('DEF_PEN', def, 'team', 'Balefire Bind DEF'),
        ...levelBuff('VULNERABILITY', vulnerability, 'team', 'Balefire Bind DMG taken'),
      ]
      if (fury && !lv.major(3)) {
        out.push(...levelBuff('DMG_PERCENT', -HEART_ALLY, 'team', 'Mortenax B3 locked'))
        out.push(...levelBuff('DMG_PERCENT', -HEART_EXTRA, otherNihility ? 'team' : 'self', 'Mortenax B3 locked', otherNihility ? { damageType: 'ULT' } : {}))
      }
      return out
    }

    const conditionals = () => ({ ultZone: fury, e1ResPen: true, e2FuaDmgBoost: true, e4DmgBoost: lv.major(3) })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              const scaling = fury ? s.enhancedBasic : s.basic
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              applyTaunt(target)
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => fury && party.get(me).hp > 1,
          use: () => battle.performAction(me, 'skill', 'skill', () => useSkill('SKILL')),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
              party.gainEnergy(me, ULT_ENERGY)
              if (fury) {
                battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.tenax, hit: 0, toughness: TOUGHNESS_ULT }] })
                returnStored()
                return
              }
              for (const enemy of enemies.ids) addBind(enemy)
              consume(ULT_HP_COST)
              startFury()
              party.gainEnergy(me, MAX_ENERGY, { fixed: true })
              returnStored()
            }),
        },
      },

      quantities: {
        infinite_fury: () => fury,
        charge: () => charge,
        stored_energy: () => stored,
      },

      attackerState: (enemy) => ({
        characterConditionals: { ...conditionals(), infiniteFuryActive: fury, e6EnhancedUlt: true },
        injectedBuffs: [...corrections(enemy), ...(fury ? levelBuff('CRIT_DMG', critDmgDelta, 'self', 'Infinite Fury CRIT DMG') : [])],
      }),

      teammateState: (_attacker, enemy) => ({ characterConditionals: conditionals(), injectedBuffs: corrections(enemy) }),

      onBattleStart: ({ techniques }) => {
        refillEnergy()
        if (!techniques) return
        for (const enemy of enemies.ids) applyTaunt(enemy)
        party.setDamageReduction(me, techniqueKey, TECHNIQUE_REDUCTION)
        timeline.modifiers.apply({ id: technique, target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
      },
    }
  },
}
