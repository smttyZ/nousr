import type { Battle, HitPart, Member } from '../battle/battle'
import { certain } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { UnitId } from '../engine/events'
import { onTargetedByAlly } from '../equipment/targetedByAlly'
import type { InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Dan Heng (1002, Hunt, Wind), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1002`), the ability script
 * (`ability-script.mjs 1002`, Avatar_DanHeng_00_Ability.json) and Fribbels' `conditionals/character/1000/DanHeng.ts`. Numbers are
 * at the maximum levels for the eidolon (E3, E5); lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100% (110%), +20 energy, +1 SP, toughness 30.
 * - Skill: 260% (286%) in 4 hits, +30, -1 SP, toughness 60. On a CRIT, 100% base chance of -12% SPD for 2 turns (E6: -20%).
 *   Expected value: each of the 4 hits can CRIT, so the slow is there at 1 - (1 - CRIT Rate)^4 (DESIGN.md, K22).
 * - Ultimate (100, +5): 400% (432%), +120% (129.6%) more on a Slowed target, toughness 90. Slowed is any SPD-reducing debuff, from
 *   anyone; a slow that is there with a chance prices the extra in that share of the states.
 * - Talent: when another ally's ability targets him, his next attack's Wind RES PEN +36% (39.6%); ready again 2 turns after that
 *   attack (E2: 1). The script counts the cooldown at turn end, and at once when the attack was an Ultimate. "Targets him" is read
 *   by `onTargetedByAlly` (a modifier, heal, Shield, energy or advance from that ally).
 * - Traces: aggro -50% at 50% HP or less; after an attack a 50% fixed chance of +20% SPD for 2 turns (on the timeline at chance
 *   0.5, Fribbels' own switch off); Basic ATK +40% against Slowed (Fribbels).
 * - E1: CRIT Rate +12% against a target at 50% HP or more (Fribbels; read from the enemy's HP).
 * - Technique: ATK +40% for 3 turns.
 *
 * IN-GAME CHECK: which ally abilities that leave no trace on him (a buff kept inside a kit) set off the Talent in game.
 *
 * NOT MODELLED: E4 (an Ultimate kill: enemies never die); abilities of allies that leave no trace on him; re-applications of the
 * SPD buff combine their chances and take the newest duration (DESIGN.md, K22).
 */

const MAX_ENERGY = 100
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const SKILL_HIT_COUNT = 4
const SLOW = 0.12
const E6_SLOW = 0.08
const SLOW_TURNS = 2
const TALENT_COOLDOWN = 2
const SPD_UP = 0.2
const SPD_CHANCE = 0.5
const SPD_TURNS = 2
const AGGRO_DOWN = -0.5
const AGGRO_HP = 0.5
const TECHNIQUE_ATK = 0.4
const TECHNIQUE_TURNS = 3
const EPS = 1e-9

export const SLOW_DEBUFF = 'danheng.slow'
export const PEN_UP = 'danheng.talent_pen'
export const PEN_CD = 'danheng.talent_cooldown'
export const SPD_BUFF = 'danheng.spd'
export const TECHNIQUE_BUFF = 'danheng.technique_atk'

/** Multiples at the maximum level for this eidolon. */
export function danHengScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return { basic: e3 ? 1.1 : 1, skill: e3 ? 2.86 : 2.6, ult: e5 ? 4.32 : 4, ultSlowed: e5 ? 1.296 : 1.2, pen: e5 ? 0.396 : 0.36 }
}

export const DanHeng: Kit = {
  characterId: '1002',
  path: 'Hunt',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = danHengScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '100201', 0),
      skill: max.skill * lv.ratio('skill', '100202', 0),
      ult: max.ult * lv.ratio('ult', '100203', 0),
      ultSlowed: max.ultSlowed * lv.ratio('ult', '100203', 1),
    }
    const penDelta = lv.delta('talent', '100204', 0)
    const id = (name: string) => `${name}:${me}`
    const has = (name: string) => timeline.modifiers.has(me, id(name))

    const slowed = (enemy: UnitId) => battle.anyPresent(enemy, (m) => m.debuff && (m.spdPct < 0 || m.spdFlat < 0))

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy`)
      return target
    }

    /** After an attack: the Talent's RES PEN is used up (and its cooldown starts), and trace 2 rolls for SPD. */
    const afterAttack = (ultimate: boolean) => {
      if (has(PEN_UP)) {
        timeline.modifiers.remove(me, id(PEN_UP))
        const turns = TALENT_COOLDOWN - (e >= 2 ? 1 : 0)
        timeline.modifiers.apply({ id: id(PEN_CD), target: me, source: me, duration: { turns, tick: 'turnEnd', countApplicationTurn: ultimate } })
      }
      if (lv.major(2)) {
        timeline.modifiers.apply({ id: id(SPD_BUFF), target: me, source: me, spdPct: SPD_UP, chance: SPD_CHANCE, duration: { turns: SPD_TURNS, tick: 'turnEnd' } })
      }
    }

    onTargetedByAlly(battle, self, {
      targeted: () => {
        if (has(PEN_UP) || has(PEN_CD) || party.get(me).downed) return
        timeline.modifiers.apply({ id: id(PEN_UP), target: me, source: me })
      },
    })

    const updateAggro = () => {
      const state = party.get(me)
      party.setAggroModifier(me, id('danheng.hidden_dragon'), lv.major(1) && state.hp / state.maxHp <= AGGRO_HP + EPS ? AGGRO_DOWN : undefined)
    }
    timeline.bus.on('hpLost', ({ unit }) => {
      if (unit === me) updateAggro()
    })
    timeline.bus.on('healed', ({ unit }) => {
      if (unit === me) updateAggro()
    })

    const attack = (ability: 'BASIC' | 'SKILL', target: UnitId, scaling: number, toughness: number) =>
      battle.attack({ attacker: me, ability, parts: [{ shape: 'single', target, hit: 0, scaling, toughness }] })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              attack('BASIC', enemy, s.basic, TOUGHNESS_BASIC)
              afterAttack(false)
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1 - EPS,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const critRate = Math.min(1, Math.max(0, battle.combatStats(me).CR))
              attack('SKILL', enemy, s.skill, TOUGHNESS_SKILL)
              const chance = 1 - (1 - critRate) ** SKILL_HIT_COUNT
              if (chance > EPS) {
                battle.applyDebuff({
                  id: id(SLOW_DEBUFF),
                  target: enemy,
                  source: me,
                  spdPct: -(SLOW + (e >= 6 ? E6_SLOW : 0)),
                  chance: Math.min(1, chance),
                  duration: { turns: SLOW_TURNS, tick: 'turnEnd' },
                })
              }
              afterAttack(false)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY - EPS,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              // One hit of the kernel's: the extra multiple of a Slowed target is its own part, weighted by the chance it is.
              const parts: HitPart[] = [
                { shape: 'single', target: enemy, hit: 0, scaling: s.ult, toughness: TOUGHNESS_ULT },
                { shape: 'single', target: enemy, hit: 0, scaling: s.ultSlowed, worldWeight: () => slowed(enemy) },
              ]
              battle.attack({ attacker: me, ability: 'ULT', parts })
              party.gainEnergy(me, ULT_ENERGY)
              afterAttack(true)
            })
          },
        },
      },

      quantities: {
        talent_ready: () => has(PEN_UP),
        talent_cooldown: () => timeline.modifiers.get(me, id(PEN_CD))?.turnsLeft ?? 0,
        technique: () => has(TECHNIQUE_BUFF),
      },

      attackerState: (enemy) => {
        const hp = battle.enemyHp(enemy)
        const pen = has(PEN_UP)
        const injected: InjectedBuff[] = []
        if (pen && penDelta !== 0) injected.push({ stat: 'RES_PEN', value: penDelta, target: 'self', label: 'Superiority of Reach (level)' })
        if (has(TECHNIQUE_BUFF)) injected.push({ stat: 'ATK_PERCENT', value: TECHNIQUE_ATK, target: 'self', label: 'Splitting Spearhead' })
        return {
          characterConditionals: {
            talentPenBuff: pen,
            // With trace 3 locked the Basic ATK has no bonus; the Ultimate's extra multiple is the kit's own part.
            enemySlowed: lv.major(3) && certain(slowed(enemy)),
            spdBuff: false,
            e1EnemyHp50: e >= 1 && hp.current / hp.max >= 0.5 - EPS,
          },
          injectedBuffs: injected,
        }
      },

      // He gives his teammates nothing.
      teammateState: () => ({}),

      onBattleStart: ({ techniques }) => {
        if (techniques) timeline.modifiers.apply({ id: id(TECHNIQUE_BUFF), target: me, source: me, duration: { turns: TECHNIQUE_TURNS, tick: 'turnEnd' } })
        updateAggro()
      },
    }
  },
}
