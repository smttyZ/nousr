import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Topaz & Numby (1112, Hunt, Fire), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1112`), the ability script
 * (`ability-script.mjs 1112`) and Fribbels' `conditionals/character/1100/Topaz.ts`. Numbers are at the maximum levels for the
 * eidolon (E3: Skill 165% and Proof of Debt +55%, Basic 110%; E5: Ultimate +165% and CRIT DMG +27.5%, Numby 165%); lower levels
 * scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +1 SP, +20 energy, toughness 30; with Overdraft it is also a Follow-Up ATK.
 * - Skill: 1 SP, +30 energy. The target gets Proof of Debt (only the latest), then takes Numby's 150% as a Follow-Up ATK
 *   (toughness 60). In Windfall Bonanza it has the +150% and uses up one of the attacks.
 * - Ultimate (130 energy, +5): Windfall Bonanza, 2 attacks (E6: 3), a new one replaces the old count.
 * - Numby (80 SPD summon): on its turn, a Follow-Up on the Proof of Debt enemy (150%, toughness 60). The script has Topaz
 *   herself cast the damage (`TriggerAbility ... BattleEventCaster`), so it is Topaz's attack, an "ally attack" for others
 *   (Feixiao's count and Talent see it). The attack is made at the end of Numby's turn, outside the engine's summon marking
 *   (which would hide it from them).
 * - Proof of Debt: Follow-Up DMG taken +50% (team); it is put on the primary target when the battle starts and only moves with
 *   the Skill (enemies never die).
 * - Numby advances 50% when the Proof of Debt enemy gets an ally's Follow-Up ATK (summons included, the script lists them), and
 *   in Windfall Bonanza also 50% for an ally's Basic ATK, Skill or Ultimate. An action that is both (her Basic and Skill,
 *   Feixiao's Ultimate) gives both, 100%: the script sets two separate flags. Never during Numby's own turn. A random-target
 *   attack advances by its chance of hitting.
 * - Hits (script): 7 equal ones, or 7 of 10% and 1 of 30% in Windfall Bonanza.
 * - Traces: Overdraft; Financial Turmoil (+15% vs Fire Weakness, Fribbels'); Stonks Market (+10 energy after a Windfall attack,
 *   Skill included, as the script has it).
 * - E1: a Follow-Up on the Proof of Debt enemy adds a Debtor stack (max 2, once per attack) before its damage, so the attack that
 *   adds it has it; +25% Follow-Up CRIT DMG per stack. E2: +5 energy after Numby's own attack. E4: at the start of Numby's turn
 *   Topaz advances 20%. E6: a third Windfall attack, Numby's Fire RES PEN +10% (Fribbels').
 * - Technique: +60 energy after Numby's first attack.
 *
 * IN-GAME CHECK: whether Numby's attack counts as an ally attack (Feixiao); whether an attack that is both a Follow-Up and a
 * Basic ATK / Skill / Ultimate advances Numby 100% in Windfall Bonanza.
 *
 * NOT MODELLED:
 * - Proof of Debt moving to a random enemy when there is none (enemies never die); Numby stopped by crowd control.
 * - A locked Overdraft only stops the Basic ATK counting as a Follow-Up here; Fribbels still tags it as one for buffs.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const TECHNIQUE_ENERGY = 60
const E2_ENERGY = 5
const B3_ENERGY = 10

export const NUMBY_SPD = 80
export const ADVANCE = 0.5
const E4_ADVANCE = 0.2
export const WINDFALL_ATTACKS = 2
export const WINDFALL_ATTACKS_E6 = 3
export const MAX_DEBTOR = 2

const TOUGHNESS_BASIC = 30
const TOUGHNESS_NUMBY = 60
const HITS = 7
const LAST_SHARE = 0.3

export const PROOF_OF_DEBT = 'topaz.proof_of_debt'

/** Multiples at the maximum level for this eidolon. */
export function topazScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 3 ? 1.65 : 1.5,
    debtVuln: eidolon >= 3 ? 0.55 : 0.5,
    windfall: eidolon >= 5 ? 1.65 : 1.5,
    windfallCd: eidolon >= 5 ? 0.275 : 0.25,
    numby: eidolon >= 5 ? 1.65 : 1.5,
  }
}

export const Topaz: Kit = {
  characterId: '1112',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = topazScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '111201', 0),
      skill: max.skill * lv.ratio('skill', '111202', 0),
      windfall: max.windfall * lv.ratio('ult', '111203', 0),
      numby: max.numby * lv.ratio('talent', '111204', 1),
    }
    const vulnDelta = lv.delta('skill', '111202', 1)
    const cdDelta = lv.delta('ult', '111203', 1)
    const debtId = `${PROOF_OF_DEBT}:${me}`
    const numby: UnitId = `${me}.numby`

    let windfall = 0
    let debtor = 0
    let techniquePending = false
    let numbyPending = false
    let numbyActing = false
    /** Per action in progress: was Windfall Bonanza on when it started (its own attack may end it). */
    const windfallAt: boolean[] = []
    /** How many Follow-Ups of other allies are in progress (E1: a Debtor stack lands before their damage). */
    let othersFollowing = 0

    const downed = () => battle.party.get(me).downed
    const debtEnemy = (): UnitId | undefined => battle.enemies.ids.find((enemy) => timeline.modifiers.has(enemy, debtId))

    const setDebt = (enemy: UnitId, inAction: boolean) => {
      if (debtEnemy() !== enemy) debtor = 0
      for (const other of battle.enemies.ids) if (other !== enemy) timeline.modifiers.remove(other, debtId)
      const spec = { id: debtId, target: enemy, source: me }
      if (inAction) battle.applyDebuff(spec)
      else timeline.modifiers.apply({ ...spec, debuff: true })
    }

    const addDebtor = (amount: number) => {
      if (e >= 1) debtor = Math.min(MAX_DEBTOR, debtor + amount)
    }

    /** Numby's hit, as the Skill or as its own attack, on `target`. */
    const numbyAttack = (ability: 'SKILL' | 'FUA', multiple: number, target: UnitId) => {
      const enhanced = windfall > 0
      const total = multiple + (enhanced ? s.windfall : 0)
      const shares = enhanced
        ? [...Array<number>(HITS).fill((1 - LAST_SHARE) / HITS), LAST_SHARE]
        : Array<number>(HITS).fill(1 / HITS)
      const parts: HitPart[] = shares.map((share) => ({ shape: 'single', target, hit: 0, scaling: total * share, toughness: TOUGHNESS_NUMBY * share }))
      battle.attack({ attacker: me, ability, parts })
      if (enhanced) {
        windfall -= 1
        if (lv.major(3)) battle.party.gainEnergy(me, B3_ENERGY)
      }
    }

    // The Skill, and with Overdraft the Basic ATK, "is considered as launching a Follow-Up ATK".
    battle.countAsFollowUp(({ actor, kind }) => actor === me && (kind === 'skill' || (kind === 'basic' && lv.major(1))))

    // Numby advances. The flags are read when the action starts: its own attack may use up Windfall Bonanza.
    timeline.bus.on(
      'actionStarted',
      (action) => {
        windfallAt.push(windfall > 0)
        if (action.actor !== me && action.followUp) othersFollowing += 1
      },
      { priority: 50 },
    )
    timeline.bus.on(
      'actionUsed',
      (action: EngineEvents['actionUsed']) => {
        const wasWindfall = windfallAt.pop() ?? false
        const followUp = action.followUp
        const other = action.actor !== me && followUp
        if (other) othersFollowing -= 1
        if (action.kind === 'trigger' || downed()) return
        const target = debtEnemy()
        const chance = target === undefined ? 0 : (action.hitChance[target] ?? 0)
        if (!(chance > 0)) return
        if (other) addDebtor(chance)
        if (numbyActing) return
        const windfallKind = action.kind === 'basic' || action.kind === 'skill' || action.kind === 'ultimate'
        const flags = (followUp ? 1 : 0) + (wasWindfall && windfallKind ? 1 : 0)
        if (flags > 0 && timeline.has(numby)) timeline.advance(numby, ADVANCE * flags * chance)
      },
      { priority: 50 },
    )

    const numbyTurn = () => {
      numbyActing = true
      numbyPending = true
      if (e >= 4) timeline.advance(me, E4_ADVANCE)
    }

    // The attack is made here, after the summon's turn handler: the engine marks actions inside it as a summon's, which other kits
    // skip, and the game has Topaz herself make this attack.
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit !== numby) return
      if (numbyPending && !downed()) {
        numbyPending = false
        const target = debtEnemy()
        if (target !== undefined) {
          battle.performAction(me, 'numby', 'followUp', () => {
            addDebtor(1)
            numbyAttack('FUA', s.numby, target)
            if (e >= 2) battle.party.gainEnergy(me, E2_ENERGY)
            if (techniquePending) {
              techniquePending = false
              battle.party.gainEnergy(me, TECHNIQUE_ENERGY)
            }
          })
        }
      }
      numbyActing = false
    })

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit !== me) return
      for (const enemy of battle.enemies.ids) timeline.modifiers.remove(enemy, debtId)
    })

    battle.addSummon({ id: numby, owner: me, baseSpd: NUMBY_SPD, takeTurn: numbyTurn })

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return debtEnemy() ?? battle.primary
      if (!battle.enemies.has(target)) throw new PolicyError(`${me}: "${target}" is not an enemy, and Topaz's Basic ATK and Skill target enemies`)
      return target
    }

    const debtState = (enemy: UnitId) => ({
      enemyProofOfDebtDebuff: timeline.modifiers.has(enemy, debtId),
      e1DebtorStacks: e >= 1 ? Math.min(MAX_DEBTOR, debtor + (othersFollowing > 0 ? 1 : 0)) : 0,
    })

    const teamBuffs = (enemy: UnitId): InjectedBuff[] =>
      vulnDelta !== 0 && timeline.modifiers.has(enemy, debtId)
        ? [{ stat: 'VULNERABILITY', value: vulnDelta, target: 'team', damageType: 'FUA', label: 'Proof of Debt level' }]
        : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              if (lv.major(1) && timeline.modifiers.has(enemy, debtId)) addDebtor(1)
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target: enemy, scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            })
          },
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              setDebt(enemy, true)
              addDebtor(1)
              numbyAttack('SKILL', s.skill, enemy)
            })
          },
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              windfall = e >= 6 ? WINDFALL_ATTACKS_E6 : WINDFALL_ATTACKS
              battle.party.gainEnergy(me, ULT_ENERGY)
            }),
        },
      },

      quantities: {
        windfall_attacks: () => windfall,
        debtor_stacks: () => debtor,
      },

      attackerState: (enemy) => ({
        characterConditionals: { ...debtState(enemy), numbyEnhancedState: windfall > 0 },
        injectedBuffs: [
          ...teamBuffs(enemy),
          ...(windfall > 0
            ? [
                // Fribbels puts the Windfall CRIT DMG on Numby's hits only (the Skill and its own attack).
                ...levelBuff('CRIT_DMG', cdDelta, 'self', 'Windfall Bonanza level').flatMap((buff) => [
                  { ...buff, abilityKind: 'SKILL' },
                  { ...buff, abilityKind: 'FUA' },
                ]),
              ]
            : []),
          ...(lv.major(2) || !(battle.weaknesses === 'all' || battle.weaknesses.includes('Fire'))
            ? []
            : [{ stat: 'DMG_PERCENT', value: -0.15, target: 'self', label: 'Financial Turmoil locked' } as const]),
        ],
      }),

      teammateState: (_attacker, enemy) => ({ characterConditionals: debtState(enemy), injectedBuffs: teamBuffs(enemy) }),

      onBattleStart: ({ techniques }) => {
        techniquePending = techniques
        setDebt(battle.primary, false)
      },
    }
  },
}
