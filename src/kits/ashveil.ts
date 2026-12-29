import type { Battle, HitPart, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import { certain } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Ashveil (1504, Hunt, Lightning), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1504`), the ability
 * script (`ability-script.mjs 1504`) and Fribbels' `conditionals/character/1500/Ashveil.ts`.
 *
 * Numbers are at the maximum levels for the eidolon (E3: Basic 110%, Ultimate 440% and 220% per Gluttony bite; E5: Skill
 * 220% + 110%, DEF -44%, Talent 220%); lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +20 energy, +1 SP, toughness 30.
 * - Skill: the target becomes the Bait and takes 200%; if it was already the Bait, +100% and +1 SP. 1 SP, +30 energy,
 *   toughness 60 (the extra 100% takes none: its script entry has no StanceValue). Bait moves before the damage.
 * - Ultimate (150 energy, +5): the target becomes the Bait and takes 400%, toughness 90, then +3 Charge (max 3) and one
 *   enhanced Follow-Up ATK on the Bait that costs no Charge.
 * - Talent: Charge starts at 2, max 3. After another ally attacks the Bait: +8 fixed energy, then 1 Charge for a
 *   Follow-Up ATK on it: 200%, +5 energy, toughness 15, then +2 Gluttony (max 12). The script gives the 8 energy whether or
 *   not she has Charge (the energy task is outside the Charge check), and the kit does the same.
 * - Enhanced Follow-Up ATK: the Talent's hit, then while Gluttony is 4 or more, consume 4 and deal another 200% (Ultimate
 *   level) instance, no toughness; then +2 Gluttony as any Talent Follow-Up (the script adds the same value in both). It is
 *   ONE Follow-Up ATK (one inserted ability with a loop). Each instance is priced with the Gluttony held after its own
 *   consumption (script order). Fribbels' `enhancedFua` switch averages the Gluttony over the instances instead, so it is
 *   left off and each instance is priced as a plain Follow-Up.
 * - Every Follow-Up instance is 10 hits of 10% (script), declared as 10 parts so that hit counters (The Ashblazing Grand
 *   Duke) see them.
 * - Traces: Damnation Trail (Skill +1, Ultimate +2 Gluttony, before that ability's damage); Phantom Limb (Follow-Up DMG
 *   +80%, +10% per Gluttony) and First Fang (team CRIT DMG +40%, +80% more for Follow-Ups) are Fribbels'; a locked one is
 *   cancelled with a negative injected buff.
 * - DEF -40% on all enemies while there is a Bait (Fribbels `baitActive`, the level difference injected).
 * - "When there is no Bait" it goes to the lowest-HP enemy. Enemies never die, so this happens only at the start of battle,
 *   where all enemies have the same full HP: the primary target.
 * - E1: enemies take +24% (+36% at 50% HP or less, per enemy, from its current HP). E2: Gluttony max 18; after the enhanced
 *   Follow-Up, 35% of the consumed Gluttony comes back. E4: Ultimate gives +40% ATK for 3 turns (the Ultimate included).
 *   E6: All-Type RES -20% with a Bait; +4% DMG per Gluttony gained (max 30 counted), refunds and overflow included (the
 *   script adds the layers from the gain, not from what fitted under the cap).
 * - Technique: +1 Charge (when the scenario uses techniques).
 *
 * A random-target attack that only MAY hit the Bait (chance p below 1) sets off p of the Talent: p Charge, p of the damage,
 * toughness, energy and Gluttony (the K17 / K21 way of treating a per-hit chance). A single, blast or AoE attack is p = 1.
 *
 * IN-GAME CHECK (see the report / docs/in-game-checks.md): whether E2's refund keeps fractions (read as rounded down); whether Bait and its DEF reduction count as
 * two debuffs on the Bait (read as yes: the script has two modifiers); the E4 duration's countdown (read as turn end).
 *
 * NOT MODELLED:
 * - Everything on a killing blow (enemies never die, S6): the Damnation Trail Gluttony per kill, the enhanced Follow-Up
 *   moving to a new Bait, ending when all enemies are dead, the Bait transferring when it dies.
 * - The Technique's 100% ATK hit on all enemies and the Daze (technique damage stays out).
 * - Crowd control stopping or delaying the Talent (allies are never crowd-controlled).
 */

const MAX_ENERGY = 150
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5
const TALENT_ENERGY = 8

export const START_CHARGE = 2
export const MAX_CHARGE = 3
const ULT_CHARGE = 3
const TECHNIQUE_CHARGE = 1

export const MAX_GLUTTONY = 12
export const MAX_GLUTTONY_E2 = 18
const BITE_COST = 4
const TALENT_GLUTTONY = 2
const SKILL_GLUTTONY = 1
const ULT_GLUTTONY = 2
const E2_REFUND = 0.35
export const E6_MAX_GAINED = 30

const E4_TURNS = 3
const FUA_HITS = 10

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_ULT = 90
const TOUGHNESS_FUA = 15

export const BAIT = 'ashveil.bait'
export const BAIT_DEF_DOWN = 'ashveil.bait_def_down'
export const E6_RES_DOWN = 'ashveil.e6_res_down'
export const E4_ATK = 'ashveil.e4_atk'

/** Multiples at the maximum level for this eidolon. */
export function ashveilScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 5 ? 2.2 : 2,
    skillBait: eidolon >= 5 ? 1.1 : 1,
    defDown: eidolon >= 5 ? 0.44 : 0.4,
    ult: eidolon >= 3 ? 4.4 : 4,
    bite: eidolon >= 3 ? 2.2 : 2,
    talent: eidolon >= 5 ? 2.2 : 2,
  }
}

export const Ashveil: Kit = {
  characterId: '1504',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = ashveilScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '150401', 0),
      skill: max.skill * lv.ratio('skill', '150402', 0),
      skillBait: max.skillBait * lv.ratio('skill', '150402', 2),
      ult: max.ult * lv.ratio('ult', '150403', 0),
      bite: max.bite * lv.ratio('ult', '150403', 3),
      talent: max.talent * lv.ratio('talent', '150404', 3),
    }
    const defDelta = lv.delta('skill', '150402', 3)
    const maxGluttony = e >= 2 ? MAX_GLUTTONY_E2 : MAX_GLUTTONY
    const id = (name: string) => `${name}:${me}`

    let charge = START_CHARGE
    let gluttony = 0
    /** Gluttony gained in the battle, as E6 counts it. */
    let gained = 0
    /** The Gluttony the kernel is asked about while one Follow-Up instance is priced. */
    let pricing: number | undefined
    let enhancedPending = false

    const downed = () => battle.party.get(me).downed
    const baitEnemy = (): UnitId | undefined => battle.enemies.ids.find((enemy) => timeline.modifiers.has(enemy, id(BAIT)))

    const gainGluttony = (n: number) => {
      if (!(n > 0)) return
      gluttony = Math.min(maxGluttony, gluttony + n)
      gained = Math.min(E6_MAX_GAINED, gained + n)
    }

    /** The one Bait moves to `enemy`; `inAction` records the debuff against the action in progress. */
    const setBait = (enemy: UnitId, inAction: boolean) => {
      for (const other of battle.enemies.ids) if (other !== enemy) timeline.modifiers.remove(other, id(BAIT))
      const spec = { id: id(BAIT), target: enemy, source: me }
      if (inAction) battle.applyDebuff(spec)
      else timeline.modifiers.apply({ ...spec, debuff: true })
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Ashveil's Skill and Ultimate target enemies`)
      return target
    }

    /** One Follow-Up instance of `multiple` on the Bait, scaled by `weight`, priced with `stacks` Gluttony. */
    const fuaInstance = (target: UnitId, multiple: number, toughness: number, weight: number, stacks: number) => {
      const parts: HitPart[] = Array.from({ length: FUA_HITS }, () => ({
        shape: 'single',
        target,
        hit: 0,
        scaling: (multiple * weight) / FUA_HITS,
        toughness: (toughness * weight) / FUA_HITS,
      }))
      pricing = stacks
      try {
        battle.attack({ attacker: me, ability: 'FUA', parts })
      } finally {
        pricing = undefined
      }
    }

    const talentFollowUp = (target: UnitId, weight: number) => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        fuaInstance(target, s.talent, TOUGHNESS_FUA, weight, gluttony)
        battle.party.gainEnergy(me, FUA_ENERGY * weight)
        gainGluttony(TALENT_GLUTTONY * weight)
      })
    }

    const enhancedFollowUp = (target: UnitId) => {
      battle.performAction(me, 'enhanced_follow_up', 'followUp', () => {
        fuaInstance(target, s.talent, TOUGHNESS_FUA, 1, gluttony)
        battle.party.gainEnergy(me, FUA_ENERGY)
        let consumed = 0
        // The threshold forgives float noise from fractional Gluttony.
        while (gluttony >= BITE_COST - 1e-9) {
          gluttony = Math.max(0, gluttony - BITE_COST)
          consumed += BITE_COST
          fuaInstance(target, s.bite, 0, 1, gluttony)
        }
        gainGluttony(TALENT_GLUTTONY)
        // IN-GAME CHECK: rounded down to whole stacks.
        if (e >= 2) gainGluttony(Math.floor(consumed * E2_REFUND + 1e-9))
      })
    }

    // The enhanced Follow-Up is queued inside the Ultimate, so it comes before other allies' reactions to the Ultimate.
    timeline.bus.on(
      'actionUsed',
      (action: EngineEvents['actionUsed']) => {
        if (action.actor !== me || action.kind !== 'ultimate' || !enhancedPending) return
        enhancedPending = false
        const target = baitEnemy()
        if (target !== undefined && !downed()) enhancedFollowUp(target)
      },
      { priority: 1 },
    )

    // Talent: after another ally attacks the Bait.
    timeline.bus.on('actionUsed', (action) => {
      if ((action.owner ?? action.actor) === me || action.kind === 'trigger' || action.summon !== undefined || downed()) return
      const target = baitEnemy()
      if (target === undefined) return
      const chance = action.hitChance[target] ?? 0
      if (!(chance > 0)) return
      battle.party.gainEnergy(me, TALENT_ENERGY * chance, { fixed: true })
      const weight = Math.min(chance, charge)
      if (!(weight > 1e-9)) return
      charge -= weight
      talentFollowUp(target, weight)
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit !== me) return
      // Bait and the halos leave with her (RemoveWhenCasterDead).
      for (const enemy of battle.enemies.ids) {
        for (const name of [BAIT, BAIT_DEF_DOWN, E6_RES_DOWN]) timeline.modifiers.remove(enemy, id(name))
      }
    })

    /** E1 and the Bait's effects for one enemy, the same whoever attacks. */
    const shared = (enemy: UnitId): ConditionalValues => {
      const up = !downed()
      const e1 = e >= 1 && up
      let low = false
      if (e1) {
        const hp = battle.enemyHp(enemy)
        low = hp.current <= hp.max * 0.5
      }
      return {
        baitActive: up && certain(battle.presence(enemy, id(BAIT_DEF_DOWN))),
        e1DmgVulnerability: e1,
        e1TargetHpBelow50: low,
      }
    }

    const teamBuffs = (): InjectedBuff[] => {
      if (downed()) return []
      return [
        ...levelBuff('DEF_PEN', defDelta, 'team', 'Flog: Smite Evil DEF reduction'),
        ...(lv.major(3)
          ? []
          : [
              { stat: 'CRIT_DMG', value: -0.4, target: 'team', label: 'First Fang locked' } as const,
              { stat: 'CRIT_DMG', value: -0.8, target: 'team', damageType: 'FUA', label: 'First Fang locked' } as const,
            ]),
      ]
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
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              const wasBait = timeline.modifiers.has(enemy, id(BAIT))
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              setBait(enemy, true)
              if (lv.major(1)) gainGluttony(SKILL_GLUTTONY)
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{ shape: 'single', target: enemy, scaling: s.skill + (wasBait ? s.skillBait : 0), hit: 0, toughness: TOUGHNESS_SKILL }],
              })
              if (wasBait) battle.gainSkillPoints(1)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              setBait(enemy, true)
              if (lv.major(1)) gainGluttony(ULT_GLUTTONY)
              if (e >= 4) timeline.modifiers.apply({ id: id(E4_ATK), target: me, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              battle.party.gainEnergy(me, ULT_ENERGY)
              charge = Math.min(MAX_CHARGE, charge + ULT_CHARGE)
              enhancedPending = true
            })
          },
        },
      },

      quantities: {
        charge: () => charge,
        gluttony: () => gluttony,
        gluttony_gained: () => gained,
      },

      attackerState: (enemy) => {
        const stacks = pricing ?? gluttony
        const b2 = lv.major(2)
        return {
          characterConditionals: {
            ...shared(enemy),
            targetBait: timeline.modifiers.has(enemy, id(BAIT)),
            enhancedFua: false,
            gluttonyStacks: stacks,
            e4AtkBuff: e >= 4 && timeline.modifiers.has(me, id(E4_ATK)),
            e6GluttonyGainedStacks: e >= 6 ? gained : 0,
          },
          injectedBuffs: [
            ...teamBuffs(),
            // Fribbels always applies Phantom Limb: +80%, and +10% per stack it is told.
            ...(b2 ? [] : [{ stat: 'DMG_PERCENT', value: -(0.8 + 0.1 * stacks), target: 'self', damageType: 'FUA', label: 'Phantom Limb locked' } as const]),
          ],
        }
      },

      teammateState: (_attacker, enemy) => ({ characterConditionals: shared(enemy), injectedBuffs: teamBuffs() }),

      onBattleStart: ({ techniques }) => {
        if (techniques) charge = Math.min(MAX_CHARGE, charge + TECHNIQUE_CHARGE)
        setBait(battle.primary, false)
        for (const enemy of battle.enemies.ids) {
          timeline.modifiers.apply({ id: id(BAIT_DEF_DOWN), target: enemy, source: me, debuff: true })
          if (e >= 6) timeline.modifiers.apply({ id: id(E6_RES_DOWN), target: enemy, source: me, debuff: true })
        }
      },
    }
  },
}
