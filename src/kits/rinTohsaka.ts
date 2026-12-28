import type { Battle, HitPart, Member } from '../battle/battle'
import { JOINT_ATTACK } from '../equipment/heroOfTriumphantSong'
import type { EngineEvents, UnitId } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Rin Tohsaka (1508), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1508`), her ability script
 * (`ability-script.mjs 1508`), the skill / trace / eidolon params (`.gamedata/Avatar*ConfigLD.json`) and Fribbels'
 * `RinTohsaka.ts` (`vendor/hsr-optimizer/src/lib/conditionals/character/1500/RinTohsaka.ts`). Erudition, Quantum, 160 energy.
 *
 * Numbers (Lv10 -> the eidolon level): Basic 100% -> 110% (E3). Skill 180% -> 198% (E3). Enhanced Skill 90% -> 99% to all, then
 * 90% -> 99% per bounce (E3). Ultimate 600% / 200% -> 660% / 220% and Vulnerability 20% -> 22% (E5). Talent CRIT DMG
 * 70% -> 77%, Joint Follow-Up 300% -> 330% of each one's ATK (E5). Energy: Basic +20 (+1 SP), Skill and Enhanced Skill +30,
 * Ultimate costs 160 and gives +5, Joint Follow-Up +10. Toughness: Basic 30, Skill 60, Enhanced 60 to all and 6 per bounce,
 * Ultimate 90 / 60, Joint Follow-Up 60 (Rin's half only: Archer's hits carry no toughness in the script).
 *
 * Skill
 * - Normal: 1 Skill Point. Enhanced ("Second Magic Experiment") when she holds 15+ Gem Energy, or the Skill Points are 7+, or she
 *   has Shadow Gem. It costs NO Skill Point of its own (param BPNeed -1).
 * - Enhanced: first consumes Skill Points down to 2, one at a time, each giving 2 Gem Energy (plus 1 from the Talent, since
 *   it is consumption: script `ModifyTeamBoostPoint` inside the loop). Then 1 bounce per 3 Gem Energy, at most 33; the rest stays.
 *   The AoE is four hits of a quarter each (script HitSplitRatio 0.25).
 * - E1: 30+ Gem Energy consumed by the bounces gives that much Shadow Gem. A Shadow Gem Skill converts no Skill Points, uses only
 *   Shadow Gem, loses all of it, and gives none back.
 *
 * Talent "Gem Magecraft": 20 Gem Energy at battle start (cap 999; +10 with the Technique). Every ally that consumes or recovers
 * Skill Points gets the CRIT DMG buff for 2 of its turns, and Rin gets 1 Gem Energy per point. Recovery lost to the limit
 * counts (script: `UnclampedDelta`). Summons are not allies (`RemoveBattleEvent`). One buff application per event; E4 lets
 * Rin's own stack twice (second application adds Fribbels' E4 value).
 *
 * Talent "Freeform Tohsaka Style" (needs Archer, id 1015): after Archer's Skill action, if the Skill Points are 3 or fewer or
 * he has cast it 5 times in this Circuit Connection, one Joint Follow-Up, at most once until Rin's turn ends. It is the action
 * `joint_attack` of kind `followUp`: her half is hit 0 of her `UNIQUE`, his is hit 0 of HIS `UNIQUE` (Fribbels prices it on his
 * ATK with her Talent level), dealt inside her action. Then +4 Skill Points.
 *
 * What is read from Archer (only the battle's events): each `attackResolved` with his key and ability 'SKILL' is one cast. The
 * count restarts at the start of his own (not extra) turn, on his Basic ATK, and after the 5th cast (he leaves the state). The
 * kit needs each Circuit Connection to use these events; see the report for what Archer's kit must do.
 *
 * Ultimate, in the script's order: +1 Skill Point, B3's 12 Gem Energy, E6's 24 and 1 extra turn, the Vulnerability on every
 * enemy (3 enemy turns), then the damage.
 *
 * Traces: B1 +2 Skill Point limit, ATK +150% and Quantum RES PEN 15% for her and Archer (Fribbels, `elegantConduct`, which it
 * gives a teammate only when that teammate is Archer). B2 SPD +20% for 3 turns at battle start and after each Enhanced Skill
 * (her turn it is applied in does not count). B3 above.
 *
 * E2: Fribbels' `e2Buffs` (her Skill DMG +30%, all allies' Skill DMG x1.3). E6: All-Type RES PEN 20% is Fribbels'.
 *
 * IN-GAME CHECK: (a) the countdown of the Talent's CRIT DMG buff and B2's SPD (script names no moment; built: end of the
 * holder's turns, the turn it is applied in not counted); (b) the Ultimate's Vulnerability counts at the end of the enemy's
 * turn; (c) Archer's casts count: whether a cast that gets no Skill Point spent (Cerydra's copy) counts (built: it does);
 * (d) an Enhanced Skill that is Cerydra's free copy converts no Skill Points into Gems, because it consumes none.
 *
 * NOT MODELLED
 * - The Technique's attack (no Fribbels hit for it).
 * - Crowd control on Rin or Archer stopping the Joint Follow-Up (allies are never controlled).
 * - A memosprite's own CRIT DMG buff: memosprite attacks are priced as its owner.
 * - Saving E6's extra turn or the Joint Follow-Up while no enemy is alive; waves (enemies never die).
 */

const ARCHER_ID = '1015'
const MAX_ENERGY = 160
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const JOINT_ENERGY = 10

const START_GEMS = 20
const TECHNIQUE_GEMS = 10
const MAX_GEMS = 999
const GEMS_TO_ENHANCE = 15
const POINTS_TO_ENHANCE = 7
const POINTS_KEPT = 2
const GEMS_PER_POINT = 2
const GEMS_PER_BOUNCE = 3
const MAX_BOUNCES = 33
const E1_GEMS = 30
const B1_MAX_POINTS = 2
const B2_SPD = 0.2
const B2_TURNS = 3
const B3_GEMS = 12
const E6_GEMS = 24
const CD_TURNS = 2
const E4_STACKS = 2
const DEBUFF_TURNS = 3
const JOINT_MAX_POINTS = 3
const JOINT_CASTS = 5
const JOINT_POINTS = 4

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ENHANCED_AOE = 60
const TOUGHNESS_BOUNCE = 6
const TOUGHNESS_ULT_MAIN = 90
const TOUGHNESS_ULT_OTHER = 60
const TOUGHNESS_JOINT = 60
const AOE_HITS = [0.25, 0.25, 0.25, 0.25] as const
const JOINT_HITS = [0.2, 0.2, 0.2, 0.2, 0.2] as const

const EPS = 1e-9

export const CD_MODIFIER = 'rinTohsaka.gem_magecraft'
export const SPD_MODIFIER = 'rinTohsaka.ladylike_poise'
export const VULNERABILITY_DEBUFF = 'rinTohsaka.ult_vulnerability'

/** Multiples and values at the maximum level for this eidolon (E3: Skill and Basic ATK; E5: Ultimate and Talent). */
export function rinTohsakaScalings(eidolon: number) {
  const l3 = eidolon >= 3
  const l5 = eidolon >= 5
  return {
    basic: l3 ? 1.1 : 1.0,
    skill: l3 ? 1.98 : 1.8,
    enhancedAoe: l3 ? 0.99 : 0.9,
    bounce: l3 ? 0.99 : 0.9,
    ultMain: l5 ? 6.6 : 6.0,
    ultOther: l5 ? 2.2 : 2.0,
    vulnerability: l5 ? 0.22 : 0.2,
    critDmg: l5 ? 0.77 : 0.7,
    joint: l5 ? 3.3 : 3.0,
  }
}

export const RinTohsaka: Kit = {
  characterId: '1508',
  path: 'Erudition',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const modifiers = timeline.modifiers
    const lv = levelsOf(self)
    const base = rinTohsakaScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '150801', 0),
      skill: base.skill * lv.ratio('skill', '150802', 0),
      enhancedAoe: base.enhancedAoe * lv.ratio('skill', '150809', 0),
      bounce: base.bounce * lv.ratio('skill', '150809', 2),
      ultMain: base.ultMain * lv.ratio('ult', '150803', 0),
      ultOther: base.ultOther * lv.ratio('ult', '150803', 1),
      jointRin: base.joint * lv.ratio('talent', '150805', 0),
      jointArcher: base.joint * lv.ratio('talent', '150805', 3),
    }
    // What a lower level takes off the value Fribbels applies (K15a).
    const vulnerabilityDelta = lv.delta('ult', '150803', 4)
    const critDmgDelta = lv.delta('talent', '150804', 2)

    let gems = 0
    let shadowGems = 0
    /** Archer's casts of his Skill in the current Circuit Connection. */
    let casts = 0
    let jointUsed = false
    /** What she is pricing right now, so `attackerState` sends the switches of that action. */
    let inFlight: { enhanced: boolean, bounces: number, spent: number } | undefined

    const archerKey = battle.members.find((m) => m.kit.characterId === ARCHER_ID)?.key
    const downed = () => party.get(me).downed
    const addGems = (n: number) => {
      gems = Math.min(MAX_GEMS, gems + n)
    }
    const enhanced = () => shadowGems > EPS || gems >= GEMS_TO_ENHANCE - EPS || battle.skillPoints >= POINTS_TO_ENHANCE - EPS
    const cdStacks = (unit: UnitId) => modifiers.get(unit, CD_MODIFIER)?.stacks ?? 0

    if (lv.major(1)) battle.raiseMaxSkillPoints(`rinTohsaka:${me}`, B1_MAX_POINTS)
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) battle.raiseMaxSkillPoints(`rinTohsaka:${me}`, 0)
    })

    // The Talent: every Skill Point an ally consumes or recovers.
    timeline.bus.on('skillPointsChanged', (change: EngineEvents['skillPointsChanged']) => {
      const by = change.by
      if (by === undefined || downed() || !battle.isAlly(by)) return
      const points = change.amount < 0 ? -change.amount : change.amount + change.overflow
      if (!(points > 0)) return
      const stacks = by === me && e >= 4 ? Math.min(E4_STACKS, cdStacks(by) + 1) : 1
      modifiers.apply({ id: CD_MODIFIER, target: by, source: me, stacks, duration: { turns: CD_TURNS, tick: 'turnEnd' } })
      addGems(points)
    })

    const speedUp = () => {
      if (lv.major(2)) {
        modifiers.apply({ id: SPD_MODIFIER, target: me, source: me, spdPct: B2_SPD, duration: { turns: B2_TURNS, tick: 'turnEnd' } })
      }
    }

    const enhancedSkill = () => {
      const fromShadow = shadowGems > EPS
      let spent = 0
      let bounces: number
      if (fromShadow) {
        bounces = Math.min(MAX_BOUNCES, Math.floor(shadowGems / GEMS_PER_BOUNCE + EPS))
        shadowGems = 0
      } else {
        while (battle.skillPoints > POINTS_KEPT + EPS) {
          const n = Math.min(1, battle.skillPoints - POINTS_KEPT)
          const before = battle.skillPoints
          battle.spendSkillPoints(n, me)
          // A free copy of the Skill (Cerydra's Coup de Main) spends nothing, so it converts nothing, and the loop would never end.
          if (battle.skillPoints >= before) break
          addGems(GEMS_PER_POINT * n)
          spent += n
        }
        bounces = Math.min(MAX_BOUNCES, Math.floor(gems / GEMS_PER_BOUNCE + EPS))
        const cost = bounces * GEMS_PER_BOUNCE
        gems -= cost
        if (e >= 1 && cost >= E1_GEMS) shadowGems += cost
      }
      const parts: HitPart[] = [
        { shape: 'aoe', scaling: s.enhancedAoe, hit: 0, toughness: TOUGHNESS_ENHANCED_AOE, toughnessHits: AOE_HITS },
      ]
      if (bounces > 0) parts.push({ shape: 'bounce', scaling: s.bounce, hits: bounces, hit: 0, toughness: TOUGHNESS_BOUNCE })
      inFlight = { enhanced: true, bounces, spent }
      try {
        battle.attack({ attacker: me, ability: 'SKILL', parts })
      } finally {
        inFlight = undefined
      }
      speedUp()
    }

    const skill = () => {
      party.gainEnergy(me, SKILL_ENERGY)
      if (enhanced()) return enhancedSkill()
      battle.spendSkillPoints(1, me)
      battle.attack({ attacker: me, ability: 'SKILL', parts: [{ shape: 'single', scaling: s.skill, hit: 0, toughness: TOUGHNESS_SKILL }] })
    }

    const ultimate = () => {
      party.setEnergy(me, 0)
      battle.gainSkillPoints(1, me)
      if (lv.major(3)) addGems(B3_GEMS)
      if (e >= 6) {
        addGems(E6_GEMS)
        battle.grantExtraTurn(me)
      }
      for (const enemy of battle.enemies.ids) {
        battle.applyDebuff({ id: VULNERABILITY_DEBUFF, target: enemy, source: me, duration: { turns: DEBUFF_TURNS, tick: 'turnEnd' } })
      }
      const parts: HitPart[] = battle.enemies.ids.map((id) =>
        id === battle.primary
          ? { shape: 'single', target: id, scaling: s.ultMain, hit: 0, toughness: TOUGHNESS_ULT_MAIN }
          : { shape: 'single', target: id, scaling: s.ultOther, hit: 0, toughness: TOUGHNESS_ULT_OTHER },
      )
      battle.attack({ attacker: me, ability: 'ULT', parts })
      party.gainEnergy(me, ULT_ENERGY)
    }

    const jointAttack = (archer: string) =>
      battle.performAction(me, JOINT_ATTACK, 'followUp', () => {
        jointUsed = true
        party.gainEnergy(me, JOINT_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'UNIQUE',
          parts: [{ shape: 'aoe', scaling: s.jointRin, hit: 0, toughness: TOUGHNESS_JOINT, toughnessHits: JOINT_HITS }],
        })
        battle.attack({ attacker: archer, ability: 'UNIQUE', parts: [{ shape: 'aoe', scaling: s.jointArcher, hit: 0 }] })
        battle.gainSkillPoints(JOINT_POINTS, me)
      })

    if (archerKey !== undefined) {
      timeline.bus.on('turnStart', (turn) => {
        if (turn.unit === archerKey && turn.extra !== true) casts = 0
      })
      timeline.bus.on('attackResolved', (attack) => {
        if (attack.attacker === archerKey && attack.ability === 'SKILL') casts += 1
      })
      timeline.bus.on('actionUsed', (action) => {
        if (action.actor !== archerKey) return
        if (action.kind === 'basic') casts = 0
        if (action.kind !== 'skill') return
        const ready = battle.skillPoints <= JOINT_MAX_POINTS + EPS || casts >= JOINT_CASTS
        if (casts >= JOINT_CASTS) casts = 0
        if (ready && !jointUsed && !downed() && !party.get(archerKey).downed) jointAttack(archerKey)
      })
    }
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) jointUsed = false
    })

    const vulnerable = (enemy: UnitId) => !downed() && modifiers.has(enemy, VULNERABILITY_DEBUFF)

    /** The differences to Fribbels' values for levels below maximum, for whoever is attacking. */
    const levelBuffs = (attacker: UnitId, enemy: UnitId, target: 'self' | 'team'): InjectedBuff[] => {
      const out: InjectedBuff[] = []
      const stacks = downed() ? 0 : cdStacks(attacker)
      if (stacks > 0 && Math.abs(critDmgDelta) > EPS) {
        out.push({ stat: 'CRIT_DMG', value: critDmgDelta * stacks, target, label: 'Rin Tohsaka Talent level' })
      }
      if (vulnerable(enemy) && Math.abs(vulnerabilityDelta) > EPS) {
        out.push({ stat: 'VULNERABILITY', value: vulnerabilityDelta, target, label: 'Rin Tohsaka Ultimate level' })
      }
      return out
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1, me)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => enhanced() || battle.skillPoints >= 1 - EPS,
          use: () => battle.performAction(me, enhanced() ? 'enhanced_skill' : 'skill', 'skill', skill),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: () => battle.performAction(me, 'ultimate', 'ultimate', ultimate),
        },
      },

      quantities: {
        gem_energy: () => gems,
        shadow_gem: () => shadowGems,
        enhanced,
        joint_available: () => archerKey !== undefined && !jointUsed,
        crit_dmg_stacks: () => cdStacks(me),
      },

      attackerState: (enemy) => {
        const conditionals: ConditionalValues = {
          enhancedSkill: inFlight?.enhanced ?? false,
          skillBounces: inFlight?.bounces ?? 0,
          enhancedSkillSpConsumed: inFlight?.spent ?? 0,
          talentCdBuff: !downed() && cdStacks(me) > 0,
          elegantConduct: !downed() && lv.major(1),
          ladylikePoise: modifiers.has(me, SPD_MODIFIER),
          ultDmgTakenDebuff: vulnerable(enemy),
          e2Buffs: !downed(),
          e4TalentCdStacks: cdStacks(me) >= E4_STACKS,
          e6ResPen: true,
        }
        return { characterConditionals: conditionals, injectedBuffs: levelBuffs(me, enemy, 'self') }
      },

      teammateState: (attacker, enemy) => ({
        characterConditionals: {
          talentCdBuff: !downed() && cdStacks(attacker.key) > 0,
          elegantConduct: !downed() && lv.major(1),
          ultDmgTakenDebuff: vulnerable(enemy),
          e2Buffs: !downed(),
        },
        injectedBuffs: levelBuffs(attacker.key, enemy, 'team'),
      }),

      onBattleStart: ({ techniques }) => {
        addGems(START_GEMS + (techniques ? TECHNIQUE_GEMS : 0))
        speedUp()
      },
    }
  },
}
