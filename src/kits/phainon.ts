import type { Battle, Member } from '../battle/battle'
import { AHA } from '../battle/elation'
import type { UnitId } from '../engine/events'
import { onTargetedByAlly } from '../equipment/targetedByAlly'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Phainon (1408), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1408`). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1400/Phainon.ts. Ability script: `ability-script.mjs 1408`.
 * Values are Lv at E0 (E3 / E5 in brackets).
 *
 * FLOW CHART
 *
 * State NORMAL (start)
 *   enter: battle start. Coreflame +1 (B1), +6 (E6); ATK stack 1 (B3). Technique: Scourge +2, team SP +1, allies +25 energy.
 *   Basic: 100% (110%), +1 SP.   Skill: -1 SP, Coreflame +2, 300%/120% (330/132) blast.
 *   Targeted by a teammate's ability: Coreflame +1, CRIT DMG buff 30% (33%), 3 turns.
 *   Targeted by an enemy: Coreflame +1 (times the chance he was hit).
 *   Energy from a teammate's ability (B2): Coreflame +1, once per ability.
 *   Heal or Shield from a teammate (B2): DMG +45%, 4 turns, at most once per turn.
 *   leave: Ultimate, when Coreflame >= 12 -> TRANSFORMED.
 *
 * State TRANSFORMED (Khaslana)
 *   enter: Coreflame -12 (the rest is overflow); Scourge +4; E1: CRIT DMG +50%, 3 turns; ATK +80% (88%), Max HP +270%
 *     (297%); teammates, their summons and memosprites depart (no turns, not targeted); Phainon's own gauge freezes.
 *   8 Khaslana turns at SPD 60% (E1 66%) of base SPD, the first at once, then every 1/7 of a full gauge. Turns 1 to 7 are
 *     extra turns for him (policy chooses). Turn 8 is the final hit, not a choice.
 *   Basic (Bloodthorn Ferry): Scourge +2, 250%/75% (275/82.5) blast. No SP.
 *   Skill (Stardeath Verdict, needs Scourge >= 1): consumes up to 4; 4 hits of 45% (49.5%) per point; at 4 points also
 *     450% (495%) split evenly. E2: at 4 points, one more extra turn (does not count towards the 8). E6: True DMG 36% of this
 *     attack to the highest-HP enemy.
 *   Calamity (action 'calamity'): Scourge + number of enemies; Soulscorch 1 (E4: 5) stacks; 75% DMG taken off; all enemies
 *     act at once. Each of those enemies' turns: +1 stack. When all have acted, or at the next Khaslana turn: Counter.
 *   Counter (Follow-Up, Skill DMG): 40% (44%) to all + 4 x 30% (33%) on random enemies, times (1 + 0.2 x stacks); ends Soulscorch.
 *   After each attack: heal 20% Max HP. All attacks remove toughness (Physical weakness).
 *   Coreflame is not gained here.
 *   leave: (a) turn 8: final hit 960% (1056%) split evenly; (b) killing blow: not downed, HP 25% of Max HP, final hit at the
 *     end of that enemy turn with its multiple -12.5% of the original for each Khaslana turn not yet started.
 *   on leaving: Coreflame +3 (B1); ATK stack 2 (B3); all allies SPD +15% for 1 turn; Scourge and buffs are kept.
 *
 * Counters: Coreflame 0..12 plus overflow 3 (E6 no limit). Scourge 0..7. Soulscorch 0..n (only while in Soulscorch).
 * ATK stacks 1..2. Khaslana turns started 0..8.
 * Durations: talent CRIT DMG 3 and E1 3 turns, B2 DMG 4 turns, the SPD buff 1 turn: all count down at the END of the unit's
 * turns, Khaslana's extra turns included (the engine's EXTRA_TURN_TICKS_MODIFIERS).
 *
 * IN-GAME CHECK: the spacing of the 8 turns. The script's gauge for turn i (0 to 7) is i / (d + 7); d is a variable the
 *   script never sets, read as 0. A published guide says "8 turns, each 1/8", which would be i / 8 with the final hit at 7/8.
 * IN-GAME CHECK: whether Khaslana's turns count down his buffs and debuff durations. Read as yes (engine rule).
 * IN-GAME CHECK: whether Scourge left over is kept after the transformation. Read as kept, capped at 7.
 * IN-GAME CHECK: Counter toughness. Read as 15 on every enemy and 30 per bounce (the "30/15/0" of the in-game list).
 * IN-GAME CHECK: whether teammates' auras and damage redirection keep working while they are departed. Read as yes.
 * IN-GAME CHECK: whether a killing blow before any Khaslana turn leaves a final hit of 0. Read as yes (8 x 12.5%).
 *
 * NOT MODELLED:
 * - The +1 turn on an ally's buffs when he transforms during that ally's turn, and ending that turn. The Ultimate is
 *   therefore not available in a unit's turn before it has acted; it fires after the action.
 * - Teammate Ultimates cannot be blocked by the engine: a policy must add `{ what: '<key>.transformed', is: false }`, else
 *   the run stops with an error. Teammate follow-ups that react to his actions still happen (counted as
 *   `departed_reactions`).
 * - The Technique's 200% ATK hit at each wave start. Dispel of debuffs and Crowd Control immunity (allies carry none).
 * - Physical Weakness does not change the kernel's price (the scenario's weaknesses decide that); it only lets toughness go.
 * - Cyrene's Ode for him beyond the Fribbels buffs (its extra hit, Scourge and the like).
 * - A teammate ability that targets him but leaves no trace (see src/equipment/targetedByAlly.ts).
 */

const MAX_COREFLAME = 12
const OVERFLOW_CAP = 3
const SCOURGE_MAX = 7
const SCOURGE_PER_STARDEATH = 4
const KHASLANA_TURNS = 8
const EXTRA_TURN_SCOURGE_START = 4
const SPEED_RATIO = 0.6
const E1_SPEED_RATIO = 0.66
const HEAL_SHARE = 0.2
const REVIVE_SHARE = 0.25
const FINAL_PENALTY = 0.125
const SOULSCORCH_REDUCTION = 0.75
const SOULSCORCH_PER_STACK = 0.2
const E4_STACKS = 4
const E6_TRUE_SHARE = 0.36
const E6_START_COREFLAME = 6
const BOUNCES_PER_SCOURGE = 4
const COUNTER_BOUNCES = 4
const SUSTAIN_DMG = 0.45
const SPD_BUFF = 0.15
const EPSILON = 1e-9

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ENHANCED = 90
const TOUGHNESS_ENHANCED_ADJACENT = 60
const TOUGHNESS_STARDEATH_BOUNCE = 10
const TOUGHNESS_STARDEATH_AOE = 60
const TOUGHNESS_COUNTER_AOE = 15
const TOUGHNESS_COUNTER_BOUNCE = 30
const TOUGHNESS_FINAL = 60

export const khaslanaId = (owner: string): string => `${owner}.khaslana`
export const phainonModifierIds = (owner: string) => ({
  talentCd: `phainon.talent_cd:${owner}`,
  e1Cd: `phainon.e1_cd:${owner}`,
  sustain: `phainon.sustain_dmg:${owner}`,
  spd: `phainon.transform_spd:${owner}`,
})

export function phainonScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 5 ? 3.3 : 3.0,
    skillAdjacent: eidolon >= 5 ? 1.32 : 1.2,
    enhancedBasic: eidolon >= 3 ? 2.75 : 2.5,
    enhancedBasicAdjacent: eidolon >= 3 ? 0.825 : 0.75,
    counterAoe: eidolon >= 5 ? 0.44 : 0.4,
    counterBounce: eidolon >= 5 ? 0.33 : 0.3,
    stardeathBounce: eidolon >= 5 ? 0.495 : 0.45,
    stardeathAoe: eidolon >= 5 ? 4.95 : 4.5,
    final: eidolon >= 3 ? 10.56 : 9.6,
    talentCd: eidolon >= 5 ? 0.33 : 0.3,
    atk: eidolon >= 5 ? 0.88 : 0.8,
    hp: eidolon >= 5 ? 2.97 : 2.7,
  }
}

export const Phainon: Kit = {
  characterId: '1408',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: MAX_COREFLAME,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = phainonScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '140801', 0),
      enhancedBasic: base.enhancedBasic * lv.ratio('basic', '140808', 0),
      enhancedBasicAdjacent: base.enhancedBasicAdjacent * lv.ratio('basic', '140808', 1),
      skill: base.skill * lv.ratio('skill', '140802', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '140802', 1),
      counterAoe: base.counterAoe * lv.ratio('skill', '140809', 0),
      counterBounce: base.counterBounce * lv.ratio('skill', '140809', 3),
      stardeathAoe: base.stardeathAoe * lv.ratio('skill', '140811', 0),
      stardeathBounce: base.stardeathBounce * lv.ratio('skill', '140811', 1),
      final: base.final * lv.ratio('ult', '140803', 0),
    }
    const cdDelta = lv.delta('talent', '140804', 0)
    const atkDelta = lv.delta('talent', '140805', 3)
    const hpDelta = lv.delta('talent', '140805', 4)
    const ids = phainonModifierIds(me)
    const summonId = khaslanaId(me)
    const soulscorchKey = 'phainon.soulscorch'
    const speedRatio = e >= 1 ? E1_SPEED_RATIO : SPEED_RATIO
    const coreflameCap = e >= 6 ? Infinity : MAX_COREFLAME + OVERFLOW_CAP

    let coreflame = 0
    let scourge = 0
    let transformed = false
    let atkStacks = lv.major(3) ? 1 : 0
    let turnsStarted = 0
    let soulscorch = 0
    /** Enemies that still have to act before the Counter. */
    const pending = new Set<UnitId>()
    let dying = false
    let maxHpBonus = 0
    let departedReactions = 0
    let sustainUsedThisTurn = false
    /** Units suspended and members made untargetable by the transformation, to give back. */
    let departed: UnitId[] = []
    let untargetable: UnitId[] = []
    /** The turn (by serial) in which the turn's unit has acted. */
    let actedSerial: number | undefined

    const has = (unit: UnitId, id: string) => timeline.modifiers.has(unit, id)
    const gainCoreflame = (n: number) => {
      if (transformed || !(n > 0)) return
      coreflame = Math.min(coreflameCap, coreflame + n)
    }
    const gainScourge = (n: number) => {
      scourge = Math.min(SCOURGE_MAX, scourge + n)
    }
    const buff = (id: string, turns: number, target: UnitId = me, spdPct?: number) => {
      timeline.modifiers.apply({ id, target, source: me, ...(spdPct !== undefined && { spdPct }), duration: { turns, tick: 'turnEnd' } })
    }

    // ---- Coreflame and buffs from other units

    onTargetedByAlly(battle, self, {
      targeted: () => {
        if (transformed) return
        gainCoreflame(1)
        buff(ids.talentCd, 3)
      },
      energy: () => {
        if (lv.major(2)) gainCoreflame(1)
      },
    })
    // Coreflame is not energy: keep the bar empty so the next gain is announced again.
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit === me) party.setEnergy(me, 0)
    })
    timeline.bus.on('allyHit', ({ unit, hits }) => {
      if (unit === me) gainCoreflame(Math.min(1, hits))
    })
    const sustain = (unit: UnitId, source: UnitId) => {
      if (unit !== me || !lv.major(2) || sustainUsedThisTurn) return
      const owner = battle.ownerOf(source) ?? source
      if (owner === me || !(battle.isAlly(source) || battle.isSummon(source))) return
      sustainUsedThisTurn = true
      buff(ids.sustain, 4)
    }
    timeline.bus.on('healed', ({ unit, source }) => sustain(unit, source))
    timeline.bus.on('shieldGranted', ({ unit, source }) => sustain(unit, source))
    timeline.bus.on('turnEnd', () => {
      sustainUsedThisTurn = false
    })

    // ---- departed teammates

    timeline.bus.on('actionStarted', ({ actor, owner, kind }) => {
      if (kind !== 'trigger' && kind !== 'ultimate') actedSerial = timeline.activeTurn?.serial
      const member = owner ?? actor
      if (!transformed || member === me || !battle.isCharacter(member)) return
      if (kind === 'ultimate') {
        throw new Error(
          `${member} used an Ultimate while ${me} is Khaslana, when teammates have left the field. ` +
            `Add the condition { "what": "${me}.transformed", "is": false } to that Ultimate's policy rule.`,
        )
      }
      departedReactions += 1
    })

    const depart = () => {
      departed = []
      untargetable = []
      for (const id of timeline.units()) {
        // Himself too: he takes no turn of his own, only the extra turns, and his gauge waits where it is.
        if (id === summonId || enemies.has(id) || timeline.isSuspended(id)) continue
        timeline.suspend(id)
        departed.push(id)
      }
      for (const id of party.standing()) {
        if (id === me) continue
        party.setTargetable(id, false)
        untargetable.push(id)
      }
    }
    const comeBack = () => {
      for (const id of departed) if (timeline.has(id)) timeline.resume(id)
      for (const id of untargetable) if (party.has(id)) party.setTargetable(id, true)
      departed = []
      untargetable = []
    }

    // ---- Khaslana's attacks

    const healAfterAttack = () => {
      if (!party.get(me).downed) party.heal(me, HEAL_SHARE * party.get(me).maxHp, me)
    }

    const counter = () => {
      const stacks = soulscorch
      soulscorch = 0
      pending.clear()
      party.setDamageReduction(me, soulscorchKey, undefined)
      const multiple = 1 + SOULSCORCH_PER_STACK * stacks
      battle.performAction(me, 'counter', 'followUp', () => {
        battle.attack({
          attacker: me,
          ability: 'FUA',
          parts: [
            { shape: 'aoe', scaling: s.counterAoe * multiple, hit: 0, toughness: TOUGHNESS_COUNTER_AOE, ignoresWeakness: true },
            { shape: 'bounce', scaling: s.counterBounce * multiple, hits: COUNTER_BOUNCES, hit: 0, toughness: TOUGHNESS_COUNTER_BOUNCE, ignoresWeakness: true },
          ],
        })
        healAfterAttack()
      })
    }

    const endTransformation = () => {
      if (!transformed) return
      transformed = false
      dying = false
      soulscorch = 0
      pending.clear()
      party.setDamageReduction(me, soulscorchKey, undefined)
      battle.removeSummon(summonId)
      if (timeline.pendingExtraTurns().includes(me)) timeline.cancelExtraTurns(me)
      if (!party.get(me).downed) party.setStats(me, { maxHp: party.get(me).maxHp - maxHpBonus })
      maxHpBonus = 0
      comeBack()
      if (party.get(me).downed) return
      if (lv.major(1)) gainCoreflame(3)
      if (lv.major(3)) atkStacks = Math.min(2, atkStacks + 1)
      for (const unit of timeline.units()) {
        if (battle.isAlly(unit)) buff(ids.spd, 1, unit, SPD_BUFF)
      }
    }

    const finalHit = () => {
      const remaining = dying ? KHASLANA_TURNS - turnsStarted : 0
      const multiple = s.final * Math.max(0, 1 - FINAL_PENALTY * remaining)
      // Kind 'trigger': the hit is Ultimate DMG but not a use of the Ultimate ("after using Ultimate" must not fire again).
      battle.performAction(me, 'final_hit', 'trigger', () => {
        battle.attack({
          attacker: me,
          ability: 'ULT',
          parts: [{ shape: 'aoe', scaling: multiple / enemies.ids.length, hit: 0, toughness: TOUGHNESS_FINAL, ignoresWeakness: true }],
        })
        healAfterAttack()
      })
      endTransformation()
    }

    const khaslanaTurn = () => {
      turnsStarted += 1
      if (soulscorch > 0) counter()
      if (turnsStarted >= KHASLANA_TURNS) finalHit()
      else battle.grantExtraTurn(me)
    }

    party.addKnockdownGuard('phainon.khaslana', ({ unit }) => {
      if (unit !== me || !transformed) return undefined
      dying = true
      return REVIVE_SHARE * party.get(me).maxHp
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) endTransformation()
    })

    timeline.bus.on('turnEnd', (turn) => {
      if (!transformed || !enemies.has(turn.unit)) return
      if (dying) {
        finalHit()
        return
      }
      if (soulscorch > 0 && pending.delete(turn.unit)) {
        soulscorch += 1
        if (pending.size === 0) counter()
      }
    })

    const stats = (): number => battle.combatStats(me).HP

    const transform = () => {
      const before = stats()
      coreflame = Math.max(0, coreflame - MAX_COREFLAME)
      transformed = true
      turnsStarted = 0
      dying = false
      gainScourge(EXTRA_TURN_SCOURGE_START)
      if (e >= 1) buff(ids.e1Cd, 3)
      depart()
      maxHpBonus = Math.max(0, stats() - before)
      if (maxHpBonus > 0) {
        party.setStats(me, { maxHp: party.get(me).maxHp + maxHpBonus })
        party.gainHp(me, maxHpBonus)
      }
      // One summon turn per Khaslana turn: 7 gauges of a seventh, the first at once.
      battle.addSummon({ id: summonId, owner: me, baseSpd: speedRatio * self.stats.baseSpd * (KHASLANA_TURNS - 1), gauge: 0, takeTurn: khaslanaTurn })
    }

    // ---- actions

    const basic = () => {
      if (!transformed) {
        battle.performAction(me, 'basic', 'basic', () => {
          battle.gainSkillPoints(1)
          battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
        })
        return
      }
      battle.performAction(me, 'basic', 'basic', () => {
        gainScourge(2)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'blast', scaling: s.enhancedBasic, adjacent: s.enhancedBasicAdjacent, hit: 0, toughness: TOUGHNESS_ENHANCED, adjacentToughness: TOUGHNESS_ENHANCED_ADJACENT, ignoresWeakness: true }],
        })
        healAfterAttack()
      })
    }

    const stardeath = () => {
      const consumed = Math.min(SCOURGE_PER_STARDEATH, scourge)
      scourge -= consumed
      battle.performAction(me, 'skill', 'skill', () => {
        let dealt = 0
        const tally = timeline.bus.on('damageDealt', (hit) => {
          if (hit.attacker === me && hit.ability === 'SKILL') dealt += hit.damage
        })
        const full = consumed >= SCOURGE_PER_STARDEATH
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [
            { shape: 'bounce', scaling: s.stardeathBounce, hits: BOUNCES_PER_SCOURGE * consumed, hit: 0, toughness: TOUGHNESS_STARDEATH_BOUNCE, ignoresWeakness: true },
            ...(full ? [{ shape: 'aoe' as const, scaling: s.stardeathAoe / enemies.ids.length, hit: 0, toughness: TOUGHNESS_STARDEATH_AOE, ignoresWeakness: true }] : []),
          ],
        })
        tally()
        if (e >= 6) {
          const target = battle.highestHpAmong(enemies.ids, { attacker: me, ability: 'SKILL', hit: 0 })
          battle.dealFlatDamage({ attacker: me, enemy: target, amount: E6_TRUE_SHARE * dealt, kind: 'TRUE', label: 'E6_TRUE' })
        }
        healAfterAttack()
      })
      if (e >= 2 && consumed >= SCOURGE_PER_STARDEATH) battle.grantExtraTurn(me)
    }

    const skill = () => {
      if (transformed) {
        stardeath()
        return
      }
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        gainCoreflame(2)
        battle.attack({
          attacker: me,
          ability: 'SKILL',
          parts: [{ shape: 'blast', scaling: s.skill, adjacent: s.skillAdjacent, hit: 0, toughness: TOUGHNESS_SKILL, adjacentToughness: TOUGHNESS_SKILL_ADJACENT }],
        })
      })
    }

    const calamity = () =>
      battle.performAction(me, 'calamity', 'skill', () => {
        gainScourge(enemies.ids.length)
        soulscorch = 1 + (e >= 4 ? E4_STACKS : 0)
        pending.clear()
        for (const enemy of enemies.ids) pending.add(enemy)
        party.setDamageReduction(me, soulscorchKey, SOULSCORCH_REDUCTION)
        for (const enemy of enemies.ids) timeline.advance(enemy, 1)
      })

    /** In a unit's turn before it has acted, the engine cannot end that turn, so the Ultimate waits for the action. */
    const waitingForAction = (): boolean => {
      const turn = timeline.activeTurn
      if (!turn || turn.unit === AHA || !(battle.isAlly(turn.unit) || battle.isSummon(turn.unit))) return false
      return actedSerial !== turn.serial
    }

    const conditionals = (unit: UnitId) => ({ spdBuff: has(unit, ids.spd) })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => (transformed ? scourge >= 1 : battle.skillPoints >= 1), use: skill },
        calamity: { kind: 'skill', canUse: () => transformed, use: calamity },
        ultimate: {
          kind: 'ultimate',
          canUse: () => !transformed && !party.get(me).downed && coreflame >= MAX_COREFLAME - EPSILON && !waitingForAction(),
          use: () => battle.performAction(me, 'ultimate', 'ultimate', transform),
        },
      },

      quantities: {
        transformed: () => transformed,
        coreflame: () => coreflame,
        energy: () => coreflame,
        scourge: () => scourge,
        soulscorch: () => soulscorch,
        khaslana_turns: () => turnsStarted,
        atk_stacks: () => atkStacks,
        departed_reactions: () => departedReactions,
      },

      attackerState: () => ({
        characterConditionals: {
          transformedState: transformed,
          enhancedSkillType: 0,
          atkBuffStacks: Math.max(1, atkStacks),
          cdBuff: has(me, ids.talentCd),
          // Injected below: Fribbels grants it to any team with a sustain, the text only when one reaches him.
          sustainDmgBuff: false,
          spdBuff: has(me, ids.spd),
          cyreneSpecialEffect: battle.cyreneEffect(me).active,
          e1Buffs: has(me, ids.e1Cd),
          e2ResPen: true,
          // Dealt as flat True DMG by the kit, so the kernel must not fold it into the Skill's price.
          e6TrueDmg: false,
        },
        injectedBuffs: [
          ...(has(me, ids.sustain) ? [{ stat: 'DMG_PERCENT' as const, value: SUSTAIN_DMG, target: 'self' as const, label: 'Phainon Bide in Flames' }] : []),
          ...(atkStacks === 0 ? [{ stat: 'ATK_PERCENT' as const, value: -0.5, target: 'self' as const, label: 'Phainon B3 locked' }] : []),
          ...(has(me, ids.talentCd) ? levelBuff('CRIT_DMG', cdDelta, 'self', 'Pyric Corpus CRIT DMG') : []),
          ...(transformed ? levelBuff('ATK_PERCENT', atkDelta, 'self', 'Khaslana ATK') : []),
          ...(transformed ? levelBuff('HP_PERCENT', hpDelta, 'self', 'Khaslana Max HP') : []),
        ],
      }),

      teammateState: (attacker) => ({ characterConditionals: conditionals(attacker.key) }),

      onBattleStart: ({ techniques }) => {
        if (lv.major(1)) gainCoreflame(1)
        if (e >= 6) gainCoreflame(E6_START_COREFLAME)
        if (!techniques) return
        gainScourge(2)
        battle.gainSkillPoints(1, me)
        for (const member of battle.members) if (member.key !== me) party.gainEnergy(member.key, 25)
      },
    }
  },
}
