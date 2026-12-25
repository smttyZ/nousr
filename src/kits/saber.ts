import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { InjectedBuff } from '../kernel/types'
import type { Kit, KitInstance } from './kit'

/**
 * Saber (1014, Destruction, Wind), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1014`), the game's script
 * (`node tools/gamedata/ability-script.mjs 1014`) and Fribbels' conditionals (`conditionals/character/1000/Saber.ts`).
 * The numbers below are at maximum level without eidolons; E3 and E5 raise the levels.
 *
 * - Energy 360. Basic ATK: 100% ATK, +20 energy, +1 SP, toughness 30. Skill: 150% and 75% on the adjacent, +30 energy,
 *   -1 SP, toughness 60 / 30. Ultimate: costs 360, +5 energy, 280% ATK on every enemy (toughness 120) and 10 bounces of
 *   110% (toughness 6 each); the next Basic ATK is Release, the Golden Scepter, and the Skill cannot be used before it.
 *   Release, the Golden Scepter: 150% on every enemy, plus 150% against 2 enemies or 220% against 1, +2 Core Resonance,
 *   +30 energy, +1 SP, toughness 60.
 * - Core Resonance: 1 at the start of battle, 3 whenever an ally uses an Ultimate (hers included; before it, so that
 *   Ultimate has the buffs), at most 99. Such an Ultimate also raises her DMG by 60% for 2 turns.
 * - Skill: if she holds Core Resonance and `energy + 30 x (1 + ERR) + 8 x Core Resonance` reaches her maximum, each point
 *   adds 14% to the multiple (adjacent too: the script adds the same ratio to both), and after the attack the points are
 *   consumed for 8 fixed energy each. Otherwise she gains 3 points first, so that this Skill already has their buffs.
 * - B1: CRIT Rate +20%. Mana Burst at the start of battle and on each Golden Scepter: with it, once Core Resonance is held
 *   and the Skill would fill her energy, it is consumed for 1 SP and she acts again at once (a 100% action advance on an
 *   ordinary turn, so durations count; the script sets her action delay to 0).
 * - B2: up to 120 energy above the cap is stored and returned after her Ultimate (flat); at the start of battle, energy
 *   below 60% is raised to 60%.
 * - B3: Skill, CRIT DMG +50% for 2 turns (the Skill included). Every point of Core Resonance gained gives CRIT DMG +4%, up to 8.
 * - E1: Ultimate DMG +60% (Fribbels); Basic ATK and Skill give 1 point after the attack. E2: every point gained gives 1%
 *   DEF ignore, up to 15; consumed points add 7% more to the Skill's multiple. E4: Wind RES PEN 8%, +4% after each
 *   Ultimate, up to 3. E6: the Ultimate has 20% more Wind RES PEN (Fribbels), the stored overflow goes up to 200, and the
 *   1st, 4th, 7th, ... Ultimate gives 300 flat energy.
 * - Technique: ATK +35% for 2 turns and 2 Core Resonance.
 * - "For N turns" counts down at the end of her turns, the turn it was applied in not counted.
 *
 * Readings not settled (IN-GAME CHECK):
 * - Mana Burst is looked at when her own action has finished, not between its hits (her Skill's energy arrives while the
 *   points it is about to consume are still held).
 * - B2's 60% is applied in her own `onBattleStart`, so energy another member's Technique gives after it comes on top.
 *
 * NOT MODELLED:
 * - The Gilgamesh Joint ATK that Fribbels knows (his kit, not hers).
 * - The Talent's "energy +10" in the skill table: nothing in her script grants it.
 */

const MAX_ENERGY = 360
const BASIC_ENERGY = 20
const SCEPTER_ENERGY = 30
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const RESONANCE_ENERGY = 8
const RESONANCE_MAX = 99
const RESONANCE_START = 1
const RESONANCE_PER_ULT = 3
const RESONANCE_PER_SKILL = 3
const RESONANCE_PER_SCEPTER = 2
const RESONANCE_TECHNIQUE = 2
const TALENT_TURNS = 2
const SKILL_CD = 0.5
const SKILL_CD_TURNS = 2
const CD_PER_POINT = 0.04
const CD_POINTS = 8
const OVERFLOW_CAP = 120
const E6_OVERFLOW_CAP = 200
const START_ENERGY_SHARE = 0.6
const TECHNIQUE_ATK = 0.35
const TECHNIQUE_TURNS = 2
const E2_DEF_PER_POINT = 0.01
const E2_POINTS = 15
const E2_SKILL_PER_POINT = 0.07
const E4_RES_PEN = 0.08
const E4_PER_ULT = 0.04
const E4_STACKS = 3
const E6_ENERGY = 300
const E6_EVERY = 3
const ULT_BOUNCES = 10

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SCEPTER = 60
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 120
const TOUGHNESS_BOUNCE = 6
const SCEPTER_SPLIT = [0.5, 0.5]
const SKILL_SPLIT = [0.1, 0.1, 0.1, 0.7]

const EPSILON = 1e-9

export const saberModifierIds = (owner: string) => ({
  talentDmg: `saber.talent_dmg:${owner}`,
  skillCd: `saber.skill_cd:${owner}`,
  technique: `saber.technique_atk:${owner}`,
})

/** Ability multiples by eidolon, at the maximum trace level. */
export function saberScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    scepter: e3 ? 1.65 : 1.5,
    scepterTwo: e3 ? 1.65 : 1.5,
    scepterOne: e3 ? 2.42 : 2.2,
    skill: e5 ? 1.65 : 1.5,
    skillAdjacent: e5 ? 0.825 : 0.75,
    skillPerPoint: e5 ? 0.154 : 0.14,
    ult: e3 ? 3.08 : 2.8,
    bounce: e3 ? 1.21 : 1.1,
    talentDmg: e5 ? 0.66 : 0.6,
  }
}

export const Saber: Kit = {
  characterId: '1014',
  path: 'Destruction',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, enemies } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = saberScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '101401', 0),
      scepter: max.scepter * lv.ratio('basic', '101408', 0),
      scepterTwo: max.scepterTwo * lv.ratio('basic', '101408', 2),
      scepterOne: max.scepterOne * lv.ratio('basic', '101408', 3),
      skill: max.skill * lv.ratio('skill', '101402', 0),
      skillAdjacent: max.skillAdjacent * lv.ratio('skill', '101402', 1),
      skillPerPoint: max.skillPerPoint * lv.ratio('skill', '101402', 3),
      ult: max.ult * lv.ratio('ult', '101403', 0),
      bounce: max.bounce * lv.ratio('ult', '101403', 1),
    }
    const talentDelta = lv.delta('talent', '101404', 2)
    const ids = saberModifierIds(me)

    let resonance = 0
    /** Points gained this battle, as far as B3 and E2 count them. */
    let cdPoints = 0
    let defPoints = 0
    /** The next Basic ATK is Release, the Golden Scepter. */
    let scepter = false
    let manaBurst = lv.major(1)
    let overflow = 0
    let ultimates = 0
    /** E6: Ultimates to go until the next refund. */
    let refundIn = 1
    /** Her own actions in progress. */
    let depth = 0
    let running = false

    const has = (id: string) => timeline.modifiers.has(me, id)
    const buff = (id: string, turns: number) => {
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns, tick: 'turnEnd' } })
    }

    /** Whether a Skill now would fill her energy by consuming the Core Resonance she holds. */
    const skillFills = (): boolean => {
      const unit = party.get(me)
      const after = unit.energy + SKILL_ENERGY * (1 + unit.energyRegen) + RESONANCE_ENERGY * resonance
      return resonance > 0 && after >= unit.maxEnergy - EPSILON
    }

    const checkManaBurst = () => {
      if (!running || !manaBurst || depth > 0 || party.get(me).downed || timeline.isSuspended(me) || !skillFills()) return
      manaBurst = false
      battle.gainSkillPoints(1, me)
      // In her own turn the gauge is already full again, so this is her next turn at once; outside it she acts next.
      timeline.advance(me, 1)
    }

    const gain = (points: number) => {
      if (party.get(me).downed) return
      resonance = Math.min(RESONANCE_MAX, resonance + points)
      cdPoints = Math.min(CD_POINTS, cdPoints + points)
      defPoints = Math.min(E2_POINTS, defPoints + points)
      checkManaBurst()
    }

    // ---- events

    timeline.bus.on('actionStarted', ({ actor, kind, summon }) => {
      if (actor === me) depth += 1
      // Talent: when any ally uses an Ultimate, before it, so that hers has the buffs.
      if (kind !== 'ultimate' || summon || !battle.isAlly(actor) || party.get(me).downed) return
      buff(ids.talentDmg, TALENT_TURNS)
      gain(RESONANCE_PER_ULT)
    })
    timeline.bus.on('actionUsed', ({ actor }) => {
      if (actor === me) depth -= 1
    })
    timeline.bus.on('actionUsed', () => checkManaBurst(), { priority: -10 })
    timeline.bus.on('energyGained', ({ unit }) => {
      if (unit === me) checkManaBurst()
    })
    timeline.bus.on('energyOverflowed', ({ unit, amount }) => {
      if (unit !== me || !lv.major(2)) return
      overflow = Math.min(e >= 6 ? E6_OVERFLOW_CAP : OVERFLOW_CAP, overflow + amount)
    })

    // ---- attacks

    const attack = (ability: string, parts: HitPart[]) => battle.attack({ attacker: me, ability, parts })
    const afterBasicOrSkill = () => {
      if (e >= 1) gain(1)
    }

    const basic = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        if (!scepter) {
          party.gainEnergy(me, BASIC_ENERGY)
          attack('BASIC', [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }])
        } else {
          if (lv.major(1)) manaBurst = true
          gain(RESONANCE_PER_SCEPTER)
          party.gainEnergy(me, SCEPTER_ENERGY)
          const count = enemies.ids.length
          const multiple = s.scepter + (count === 1 ? s.scepterOne : count === 2 ? s.scepterTwo : 0)
          attack('BASIC', [{ shape: 'aoe', scaling: multiple, hit: 0, toughness: TOUGHNESS_SCEPTER, toughnessHits: SCEPTER_SPLIT }])
          scepter = false
        }
        afterBasicOrSkill()
      })

    const skill = () =>
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        const enhanced = skillFills()
        if (lv.major(3)) buff(ids.skillCd, SKILL_CD_TURNS)
        if (!enhanced) gain(RESONANCE_PER_SKILL)
        const consumed = enhanced ? resonance : 0
        const extra = consumed * (s.skillPerPoint + (e >= 2 ? E2_SKILL_PER_POINT : 0))
        party.gainEnergy(me, SKILL_ENERGY)
        attack('SKILL', [{
          shape: 'blast', scaling: s.skill + extra, adjacent: s.skillAdjacent + extra, hit: 0,
          toughness: TOUGHNESS_SKILL, adjacentToughness: TOUGHNESS_SKILL_ADJACENT, toughnessHits: SKILL_SPLIT,
        }])
        if (consumed > 0) {
          resonance -= consumed
          party.gainEnergy(me, RESONANCE_ENERGY * consumed, { fixed: true })
        }
        afterBasicOrSkill()
      })

    const ultimate = () =>
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - MAX_ENERGY)
        party.gainEnergy(me, ULT_ENERGY)
        attack('ULT', [
          { shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT },
          { shape: 'bounce', scaling: s.bounce, hits: ULT_BOUNCES, hit: 0, toughness: TOUGHNESS_BOUNCE },
        ])
        ultimates += 1
        scepter = true
        if (e >= 6) {
          refundIn -= 1
          if (refundIn <= 0) {
            refundIn = E6_EVERY
            party.gainEnergy(me, E6_ENERGY, { fixed: true })
          }
        }
        if (overflow > 0) {
          const stored = overflow
          overflow = 0
          party.gainEnergy(me, stored, { fixed: true })
        }
      })

    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: basic },
        skill: { kind: 'skill', canUse: () => !scepter && battle.skillPoints >= 1, use: skill },
        ultimate: { kind: 'ultimate', canUse: () => party.get(me).energy >= MAX_ENERGY - EPSILON, use: ultimate },
      },

      quantities: {
        core_resonance: () => resonance,
        enhanced_basic: () => scepter,
        mana_burst: () => manaBurst,
        overflow_energy: () => overflow,
        skill_fills_energy: skillFills,
        ultimates: () => ultimates,
      },

      attackerState: (_enemy: UnitId) => {
        const injected: InjectedBuff[] = []
        if (has(ids.talentDmg)) injected.push(...levelBuff('DMG_PERCENT', talentDelta, 'self', 'Saber Talent DMG'))
        if (lv.major(3) && cdPoints > 0) {
          injected.push({ stat: 'CRIT_DMG', value: CD_PER_POINT * cdPoints, target: 'self', label: 'Saber Crown of the Star' })
        }
        if (e >= 2 && defPoints > 0) injected.push({ stat: 'DEF_PEN', value: E2_DEF_PER_POINT * defPoints, target: 'self', label: 'Saber E2' })
        if (e >= 4) {
          injected.push({ stat: 'RES_PEN', value: E4_RES_PEN + E4_PER_ULT * Math.min(E4_STACKS, ultimates), target: 'self', label: 'Saber E4' })
        }
        if (has(ids.technique)) injected.push({ stat: 'ATK_PERCENT', value: TECHNIQUE_ATK, target: 'self', label: 'Saber Technique' })
        return {
          characterConditionals: {
            enhancedBasic: scepter,
            // The kit declares the Skill's whole multiple itself.
            enhancedSkill: false,
            coreResonanceStacks: 0,
            talentDmgBuff: has(ids.talentDmg),
            crBuff: lv.major(1),
            cdBuff: has(ids.skillCd),
            // These three are injected above at what she holds, instead of at Fribbels' full stacks.
            coreResonanceCdBuff: false,
            e2Buffs: false,
            e4ResPen: false,
            gilgameshFuaBuff: false,
            e1DmgBuff: true,
            e6ResPen: true,
          },
          ...(injected.length > 0 && { injectedBuffs: injected }),
        }
      },

      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        const unit = party.get(me)
        if (lv.major(2) && unit.energy < START_ENERGY_SHARE * unit.maxEnergy) party.setEnergy(me, START_ENERGY_SHARE * unit.maxEnergy)
        gain(RESONANCE_START)
        if (techniques) {
          buff(ids.technique, TECHNIQUE_TURNS)
          gain(RESONANCE_TECHNIQUE)
        }
        running = true
        checkManaBurst()
      },
    }
  },
}
