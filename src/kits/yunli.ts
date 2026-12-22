import type { Battle, HitPart, Member } from '../battle/battle'
import { AHA } from '../battle/elation'
import type { TurnInfo, UnitId } from '../engine/events'
import { allyHitChance } from '../equipment/allyHitChance'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Yunli (1221), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1221`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1200/Yunli.ts. Ability script: `ability-script.mjs 1221`.
 * Values are the maximum level at E0 (E3 / E5 in brackets).
 *
 * Basic: 100% (110%), +20 energy, +1 SP, toughness 30.
 * Skill (-1 SP, +30): heals herself 30% (32%) ATK + 200 (222.5); 120% (132%) / adjacent 60% (66%), toughness 60/30.
 * Ultimate (120 of 240 energy, +5): Parry and a Taunt on every enemy until the end of the next ally or enemy turn. Parry
 *   cannot be re-used while up. The next Counter has CRIT DMG +100% (108%) (Fribbels' `blockActive`).
 *     attacked while Parry is up -> "Intuit: Cull" on the attacker, Parry ends.
 *     not attacked -> "Intuit: Slash" on a random enemy (the next one is Cull: B1).
 *     Slash: 220% (237.6%) / adjacent 110% (118.8%). Cull: the same, then 6 (E1: 9) hits of 72% (77.76%) on random enemies.
 *     Both are Follow-Up ATKs that count as Ultimate DMG (script: DamageTag 34 and the AddRegardAsAttackType modifier).
 * Talent: being attacked gives +15 energy and launches a Counter on the attacker (120% (132%) / 60% (66%), toughness 30/30,
 *   +10 energy), a Follow-Up ATK. Cull replaces it while Parry is up; the +15 is given in both cases (script: the passive adds
 *   it before it looks for Parry), the +10 only for the talent Counter (the script grants it in that ability).
 * B1 Fiery Wheel. B2 Demon Quell: -20% DMG taken in Parry. B3 True Sunder: ATK +30% for 1 turn on using a Counter,
 *   the Counter included (script: OnAttackerPrepareDamageData).
 * E1: Slash and Cull +20% DMG, +3 Cull hits. E2: Counters ignore 20% DEF. E4: Effect RES (no damage). E6: with Parry up, any
 *   enemy ability triggers Cull; Slash and Cull have CRIT Rate +15% and Physical RES PEN +20% (Fribbels has E1, E2, E6).
 * Technique: Cull on a random enemy with +80% DMG at battle start (no Parry, so no ult CRIT DMG).
 *
 * BEING ATTACKED IS A CHANCE. A counter for an attack that hits her with chance p deals p x its damage and toughness, gives
 * p x the energy, and marks its parts as random hits of chance p, so "enemies hit" effects count it at p. While she Parries,
 * the Taunt makes every enemy's attack hit her, so Parry normally resolves with certainty. Parry is nevertheless kept as a
 * probability (another Taunt can override hers): a Cull takes the part p, the rest stays up and ends in Slash. B3's ATK buff
 * is kept as the probability that it is up. B1 is the probability that the next Slash is a Cull.
 *
 * Fribbels switches: Slash and Cull are priced with blockActive and ultCull (hits 0, the kit states every multiple itself,
 * so the price is per 100%); that is also how Slash gets the Ultimate DMG tag Fribbels' own Slash lacks (Fribbels tags it
 * Follow-Up only; the text says it is Ultimate DMG too). counterAtkBuff is off and B3 is injected.
 *
 * IN-GAME CHECK: the Parry's end. The script arms at the first turn's action phase after the Ultimate and fires at the next
 *   one; read as the end of the next turn (summons' and Aha turns do not count).
 * IN-GAME CHECK: do Slash and Cull give energy beyond the Ultimate's 5? Read as no (their hits carry an SPHitRatio).
 * IN-GAME CHECK: toughness of one of Cull's extra hits. Read as 15 (5 in game, Fribbels).
 * IN-GAME CHECK: does the Technique's Cull give energy? Read as no.
 * IN-GAME CHECK: does B3's ATK buff end at the end of her next turn (read as yes, the engine's rule).
 * IN-GAME CHECK: when the talent Counter happens with the Ultimate CRIT DMG still pending. Not reachable: Parry replaces it.
 *
 * NOT MODELLED: CC resistance (B2) and E4's Effect RES; the chance that a Counter is cancelled by Crowd Control; Counters on
 * a random enemy when the attacker is gone (enemies never die). A Counter with chance below 1 is still one whole action to
 * listeners that count actions rather than hits.
 */

const ENERGY = { basic: 20, skill: 30, ult: 5, counterBonus: 15, counter: 10 } as const
const ULT_COST = 120
const PARRY_REDUCTION = 0.2
const COUNTER_ATK = 0.3
const TECHNIQUE_DMG = 0.8
const EPSILON = 1e-9
const TOUGHNESS = { basic: 30, skill: 60, skillAdjacent: 30, counter: 30, counterAdjacent: 30, intuit: 60, intuitAdjacent: 30, cullHit: 15 } as const

export function yunliScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 5 ? 1.32 : 1.2,
    skillAdjacent: eidolon >= 5 ? 0.66 : 0.6,
    healRatio: eidolon >= 5 ? 0.32 : 0.3,
    healFlat: eidolon >= 5 ? 222.5 : 200,
    intuit: eidolon >= 3 ? 2.376 : 2.2,
    intuitAdjacent: eidolon >= 3 ? 1.188 : 1.1,
    cullHit: eidolon >= 3 ? 0.7776 : 0.72,
    cd: eidolon >= 3 ? 1.08 : 1.0,
    counter: eidolon >= 5 ? 1.32 : 1.2,
    counterAdjacent: eidolon >= 5 ? 0.66 : 0.6,
    cullHits: eidolon >= 1 ? 9 : 6,
  }
}

export const yunliTauntId = (owner: string): string => `yunli.taunt:${owner}`

type Mode = 'talent' | 'intuit' | 'technique'

export const Yunli: Kit = {
  characterId: '1221',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 240,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = yunliScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '122101', 0),
      skill: base.skill * lv.ratio('skill', '122102', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '122102', 1),
      healRatio: base.healRatio * lv.ratio('skill', '122102', 2),
      healFlat: base.healFlat * lv.ratio('skill', '122102', 3),
      intuit: base.intuit * lv.ratio('ult', '122103', 0),
      intuitAdjacent: base.intuitAdjacent * lv.ratio('ult', '122103', 5),
      cullHit: base.cullHit * lv.ratio('ult', '122103', 6),
      counter: base.counter * lv.ratio('talent', '122104', 0),
      counterAdjacent: base.counterAdjacent * lv.ratio('talent', '122104', 1),
    }
    const cdDelta = lv.delta('ult', '122103', 1)
    const taunt = yunliTauntId(me)

    /** How likely Parry is still up. */
    let parry = 0
    let parrySerial = 0
    /** An enemy acted while Parry was up (E6). */
    let enemyActed = false
    /** B1: how likely the next Slash is a Cull. */
    let armed = 0
    /** B3: how likely the ATK buff is up. */
    let sunder = 0
    let pricing: Mode = 'talent'
    let countering = false

    const downed = () => party.get(me).downed

    const setParry = (value: number) => {
      parry = value > EPSILON ? value : 0
      party.setDamageReduction(me, 'yunli.parry', parry > 0 && lv.major(2) ? PARRY_REDUCTION * parry : undefined)
      if (parry > 0) return
      enemyActed = false
      for (const enemy of enemies.ids) timeline.modifiers.remove(enemy, taunt)
    }
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === taunt) enemies.setForcedTarget(modifier.target, undefined)
    })

    /** Runs a Counter's attack with `share` of its damage, with the state the kernel is to price. */
    const counterAttack = (mode: Mode, share: number, action: string, parts: HitPart[]) => {
      if (downed()) return
      battle.performAction(me, action, 'followUp', () => {
        pricing = mode
        countering = true
        try {
          battle.attack({ attacker: me, ability: 'FUA', parts })
        } finally {
          countering = false
          pricing = 'talent'
        }
        if (lv.major(3)) sunder = 1 - (1 - sunder) * (1 - share)
      })
    }

    const chanceOf = (share: number) => (share < 1 - EPSILON ? { random: { hits: 1, chance: share } } : {})

    const talentCounter = (attacker: UnitId, share: number) => {
      counterAttack('talent', share, 'counter', [{
        shape: 'blast', target: attacker, scaling: s.counter * share, adjacent: s.counterAdjacent * share, hit: 0,
        toughness: TOUGHNESS.counter * share, adjacentToughness: TOUGHNESS.counterAdjacent * share, ...chanceOf(share),
      }])
      party.gainEnergy(me, ENERGY.counter * share)
    }

    const cullHits = (share: number): HitPart => ({
      shape: 'bounce', scaling: s.cullHit * share, hits: s.cullHits, hit: 0, toughness: TOUGHNESS.cullHit * share,
    })

    /** Slash (`cullShare` 0) and/or Cull on one attacker, or spread over the enemies when the target is random. */
    const intuit = (slashShare: number, cullShare: number, target: UnitId | undefined, mode: Mode = 'intuit') => {
      const share = slashShare + cullShare
      const n = target === undefined ? enemies.ids.length : 1
      const parts: HitPart[] = (target === undefined ? enemies.ids : [target]).map((enemy) => ({
        shape: 'blast', target: enemy, scaling: (s.intuit * share) / n, adjacent: (s.intuitAdjacent * share) / n, hit: 0,
        toughness: (TOUGHNESS.intuit * share) / n, adjacentToughness: (TOUGHNESS.intuitAdjacent * share) / n,
        ...(n > 1 ? { random: { hits: 1, chance: share / n } } : chanceOf(share)),
      }))
      if (cullShare > EPSILON) parts.push(cullHits(cullShare))
      const name = cullShare <= EPSILON ? 'intuit_slash' : slashShare <= EPSILON ? 'intuit_cull' : 'intuit'
      counterAttack(mode, share, name, parts)
    }

    /** Parry ran out without being attacked: Slash, or Cull when B1 has armed it. */
    const expireParry = () => {
      const left = parry
      const asCull = lv.major(1) ? left * armed : 0
      // Each real Slash arms; each replacement Cull disarms.
      if (lv.major(1)) armed = armed * (1 - left) + (1 - armed) * left
      intuit(left - asCull, asCull, undefined)
      setParry(0)
    }

    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit !== me || downed()) return
      const p = allyHitChance(battle, hit)
      if (!(p > 0)) return
      party.gainEnergy(me, ENERGY.counterBonus * p)
      const culled = parry * p
      const talentShare = (1 - parry) * p
      if (culled > EPSILON) {
        intuit(0, culled, hit.enemy)
        setParry(parry - culled)
      }
      if (talentShare > EPSILON) talentCounter(hit.enemy, talentShare)
    })
    timeline.bus.on('enemyAttack', () => {
      if (parry > 0) enemyActed = true
    })
    timeline.bus.on('turnEnd', (turn: TurnInfo) => {
      // B3: the buff she had during her own turn ends with it.
      if (turn.unit === me) sunder = 0
      if (parry <= 0) return
      if (e >= 6 && enemyActed && enemies.has(turn.unit)) {
        intuit(0, parry, turn.unit)
        setParry(0)
        return
      }
      if (turn.serial <= parrySerial || turn.unit === AHA || battle.isSummon(turn.unit)) return
      expireParry()
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) setParry(0)
    })

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS.basic }] })
        party.gainEnergy(me, ENERGY.basic)
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        const stats = battle.combatStats(me)
        party.heal(me, (s.healRatio * stats.ATK + s.healFlat) * (1 + stats.OHB), me)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{ shape: 'blast', scaling: s.skill, adjacent: s.skillAdjacent, hit: 0, toughness: TOUGHNESS.skill, adjacentToughness: TOUGHNESS.skillAdjacent }],
        })
        party.gainEnergy(me, ENERGY.skill)
      })

    const ultimate = () => {
      party.setEnergy(me, party.get(me).energy - ULT_COST)
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.gainEnergy(me, ENERGY.ult)
        parrySerial = timeline.activeTurn?.serial ?? 0
        setParry(1)
        for (const enemy of enemies.ids) {
          battle.applyDebuff({ id: taunt, target: enemy, source: me })
          enemies.setForcedTarget(enemy, me)
        }
      })
    }

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => battle.skillPoints >= 1, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => !downed() && parry === 0 && party.get(me).energy >= ULT_COST - EPSILON, use: ultimate },
      },

      quantities: {
        parry: () => parry > 0,
        next_slash_is_cull: () => armed,
        true_sunder: () => sunder,
      },

      attackerState: () => {
        const atk = lv.major(3) ? COUNTER_ATK * (countering ? 1 : sunder) : 0
        const inParry = pricing !== 'talent'
        return {
          characterConditionals: {
            blockActive: inParry,
            ultCull: true,
            ultCullHits: 0,
            counterAtkBuff: false,
            e1UltBuff: true,
            e2DefShred: true,
            e4ResBuff: false,
            e6Buffs: true,
          },
          injectedBuffs: [
            ...(atk > 0 ? [{ stat: 'ATK_PERCENT' as const, value: atk, target: 'self' as const, label: 'Yunli True Sunder' }] : []),
            ...(pricing === 'intuit' && cdDelta !== 0 ? [{ stat: 'CRIT_DMG' as const, value: cdDelta, target: 'self' as const, abilityKind: 'FUA', label: 'Yunli Parry CRIT DMG' }] : []),
            // The Technique's Cull has no Parry: Fribbels' Parry CRIT DMG is taken back.
            ...(pricing === 'technique' ? [
              { stat: 'CRIT_DMG' as const, value: -base.cd, target: 'self' as const, abilityKind: 'FUA', label: 'Yunli no Parry' },
              { stat: 'DMG_PERCENT' as const, value: TECHNIQUE_DMG, target: 'self' as const, abilityKind: 'FUA', label: 'Yunli Technique' },
            ] : []),
          ],
        }
      },

      teammateState: () => ({ characterConditionals: {} }),

      onBattleStart: ({ techniques }) => {
        if (techniques) intuit(0, 1, undefined, 'technique')
      },
    }
  },
}
