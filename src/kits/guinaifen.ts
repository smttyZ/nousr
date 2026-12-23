import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { UnitId } from '../engine/events'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Guinaifen (1210), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1210`) and ability script
 * (`ability-script.mjs 1210`). Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1200/Guinaifen.ts.
 * Values below are E0 (E3 / E5 in brackets).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20 energy, +1 Skill Point; B1 first Burns the target (script: before the hit).
 *   Skill: blast 120% / 40% (132% / 44%), +30 energy, -1 Skill Point; first Burns all three (script order), so the hits
 *   are already on Burned enemies. Ultimate: costs 120, then +5; 120% (129.6%) to all, then each enemy's Burn deals 92%
 *   (96%) of its damage at once.
 * - Burn: Fire DoT of 218.208% (240.0324%) ATK at the enemy's turn start, 2 turns, one per Guinaifen. E2: +40% multiplier when
 *   applied to an enemy already Burned by anything (script: checked at application), at the chance it was.
 *   Fribbels cuts the DoT by its base chance: 100% for the Skill's, 80% for the Basic ATK's (`skillDot`).
 * - Talent: after any Burn DoT instance an enemy takes (any source, detonations included), 1 stack of Firekiss: +7% (7.6%)
 *   DMG taken, 3 turns, at most 3 (E6: 4). The chance of each stack count is kept here, for the technique's random hits.
 * - B2: her action is advanced 25% at the start of battle. B3: +20% DMG to Burned enemies (Fribbels `enemyBurned`).
 * - E1: the Skill first lowers Effect RES by 10% on its targets for 2 turns (Fribbels). E4: 2 energy per instance of her
 *   Burn's damage.
 * - Technique: 4 hits on random enemies, each gives 1 Firekiss (expected value per enemy).
 *
 * IN-GAME CHECK: when Firekiss and E1 count down (read as the enemy's turn end; a stack given at the start of the enemy's
 * turn by its Burn does not count that turn's end).
 *
 * NOT MODELLED:
 * - The script gives the Firekiss stack BEFORE the Burn instance that causes it deals (`OnBeforeBeingHitAll`; the text says
 *   "after"). `Dots` has no hook before an instance is priced, so here that instance does not have the new stack: it is priced
 *   up to one stack (7%) low until the cap is reached.
 * - The Ultimate detonating another character's Burn (Black Swan's Arcana, Hysilens, Asta, Jiaoqiu): `Dots` cannot detonate
 *   one type.
 * - The technique's own damage.
 * - Weakness Break Burn (K7b), which would also count and give Firekiss.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E4_ENERGY = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60

const BURN_TURNS = 2
const FIREKISS_TURNS = 3
const E1_TURNS = 2
const FIREKISS_STACKS = 3
const B2_ADVANCE = 0.25
const E2_BONUS = 0.4
const TECHNIQUE_HITS = 4

/** Ids before `:<her key>`. */
export const BURN = 'guinaifen.burn'
export const FIREKISS = 'guinaifen.firekiss'
export const RES_DOWN = 'guinaifen.res_down'

/**
 * The DoT ids that are Burns, as each kit writes them (before `:<applier>`): `Dots` has no public way to ask one instance's
 * type. A new Burn goes here.
 */
const BURN_IDS = [BURN, 'asta.burn', 'jiaoqiu.ashen_roast', 'hysilens.burn', 'hysilens.burn_e1', 'blackSwan.arcana']
const isBurn = (id: string) => BURN_IDS.some((b) => id.startsWith(`${b}:`))

export function guinaifenScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 1.32 : 1.2,
    skillAdjacent: eidolon >= 3 ? 0.44 : 0.4,
    dot: eidolon >= 3 ? 2.400324 : 2.18208,
    ult: eidolon >= 5 ? 1.296 : 1.2,
    detonate: eidolon >= 5 ? 0.96 : 0.92,
    firekiss: eidolon >= 5 ? 0.076 : 0.07,
  }
}

export const Guinaifen: Kit = {
  characterId: '1210',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = guinaifenScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '121001', 0),
      skill: base.skill * lv.ratio('skill', '121002', 0),
      skillAdjacent: base.skillAdjacent * lv.ratio('skill', '121002', 1),
      dot: base.dot * lv.ratio('skill', '121002', 3),
      ult: base.ult * lv.ratio('ult', '121003', 0),
      detonate: base.detonate * lv.ratio('ult', '121003', 1),
    }
    const firekissDelta = lv.delta('talent', '121004', 3)
    const maxStacks = FIREKISS_STACKS + (e >= 6 ? 1 : 0)

    const burn = `${BURN}:${me}`
    const firekiss = `${FIREKISS}:${me}`
    const resDown = `${RES_DOWN}:${me}`

    /** Per enemy, her Burn's multiple and whether the Skill applied it. */
    const burns = new Map<UnitId, { scaling: number, skill: boolean }>()
    /** Per enemy with any: the chance of each Firekiss stack count. */
    const stackChances = new Map<UnitId, number[]>()
    const empty = () => [1, ...new Array<number>(maxStacks).fill(0)]
    const chances = (enemy: UnitId) => stackChances.get(enemy) ?? empty()
    const expected = (enemy: UnitId) => chances(enemy).reduce((sum, p, k) => sum + p * k, 0)
    const whenPresent = (enemy: UnitId) => {
      const present = 1 - chances(enemy)[0]!
      return present > 0 ? expected(enemy) / present : 0
    }

    const alive = () => !battle.party.get(me).downed

    const deal = kernelDot(battle, me, burn, (enemy) => burns.get(enemy)?.scaling ?? s.dot)
    battle.dots.define(burn, { types: ['burn'], deal })

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === firekiss) stackChances.delete(modifier.target)
    })

    const applyBurn = (enemy: UnitId, skill: boolean) => {
      const scaling = s.dot + (e >= 2 ? E2_BONUS * battle.dots.chance(enemy, 'burn') : 0)
      burns.set(enemy, { scaling, skill })
      battle.applyDebuff({ id: burn, target: enemy, source: me, duration: { turns: BURN_TURNS, tick: 'turnStart' } })
    }

    const addFirekiss = (enemy: UnitId, chance: number) => {
      if (!(chance > 0)) return
      const before = chances(enemy)
      const after = before.map((p) => p * (1 - chance))
      before.forEach((p, k) => (after[Math.min(maxStacks, k + 1)]! += p * chance))
      stackChances.set(enemy, after)
      battle.applyDebuff({ id: firekiss, target: enemy, source: me, chance, duration: { turns: FIREKISS_TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('dotDealt', (dot) => {
      if (!alive()) return
      if (e >= 4 && dot.id === burn) battle.party.gainEnergy(me, E4_ENERGY * dot.chance)
      if (isBurn(dot.id)) addFirekiss(dot.enemy, dot.chance)
    })

    const enemyState = (enemy: UnitId) => {
      const stacks = certain(battle.presence(enemy, firekiss)) ? whenPresent(enemy) : 0
      return {
        characterConditionals: {
          talentDebuffStacks: stacks,
          e1EffectResShred: certain(battle.presence(enemy, resDown)),
        },
        injectedBuffs: stacks > 0 ? levelBuff('VULNERABILITY', firekissDelta * stacks, 'team', 'Guinaifen Firekiss') : [],
      }
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              const target = battle.primary
              if (lv.major(1)) applyBurn(target, false)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              const enemies = [target, ...battle.adjacentEnemies(target)]
              if (e >= 1) {
                for (const enemy of enemies) {
                  battle.applyDebuff({ id: resDown, target: enemy, source: me, duration: { turns: E1_TURNS, tick: 'turnEnd' } })
                }
              }
              for (const enemy of enemies) applyBurn(enemy, true)
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skill,
                  adjacent: s.skillAdjacent,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              for (const enemy of battle.enemies.ids) {
                const present = battle.presence(enemy, burn)
                if (present > 0) battle.dots.extra(enemy, me, burn, present, () => deal(enemy, s.detonate))
              }
            }),
        },
      },

      quantities: {
        /** Expected Firekiss stacks on the primary target. */
        firekiss: () => expected(battle.primary),
        /** The chance the primary target is Burned, by anything. */
        burned: () => battle.dots.chance(battle.primary, 'burn'),
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy)
        return {
          ...state,
          characterConditionals: {
            ...state.characterConditionals,
            enemyBurned: lv.major(3) && certain(battle.dots.chance(enemy, 'burn')),
            skillDot: burns.get(enemy)?.skill ?? true,
          },
        }
      },

      teammateState: (_attacker, enemy) => enemyState(enemy),

      onBattleStart: ({ techniques }) => {
        if (lv.major(2)) timeline.advance(me, B2_ADVANCE)
        if (!techniques) return
        const enemies = battle.enemies.ids
        for (let h = 0; h < TECHNIQUE_HITS; h++) {
          for (const enemy of enemies) addFirekiss(enemy, 1 / enemies.length)
        }
      },
    }
  },
}
