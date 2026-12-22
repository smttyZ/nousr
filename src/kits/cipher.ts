import type { Battle, HitPart, Member } from '../battle/battle'
import { certain } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { ConditionalValues, InjectedBuff } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Cipher (1406, Nihility, Quantum), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1406`), the ability
 * script (`ability-script.mjs 1406`) and Fribbels' `conditionals/character/1400/Cipher.ts`.
 *
 * Numbers are at the maximum levels for the eidolon (E3: Basic 110%, Ultimate 132% and 44%; E5: Skill 220% and 110%,
 * Talent 165%); lower levels scale by the level table (K15a).
 *
 * - Basic ATK: 100%, +20 energy, +1 SP, toughness 30.
 * - Skill (1 SP, +30): the target becomes the Patron, then the target and its neighbours are Weakened for 2 turns and Cipher
 *   gets ATK +30% for 2 turns, then 200% / 100%, toughness 60 / 30 (script order: all of it before the damage). The ATK
 *   buff is 30% at every level (text and script); Fribbels uses 33% from E5, so the 3% is cancelled with an injected buff.
 * - Ultimate (130 energy, +5): the target becomes the Patron; 120% to it (toughness 30), True DMG of 25% of the tally to it;
 *   40% to it and its neighbours (toughness 60 each), then True DMG of 75% of the tally split evenly among them. Then the
 *   tally is cleared (E6: 20% of it stays). The script reads the tally at each True DMG hit, so the Ultimate's own damage
 *   is already in it (see IN-GAME CHECK).
 * - Talent: the Patron is the enemy with the highest Max HP at the start (ties: the primary target), then the primary
 *   target of her Skill or Ultimate. After another ally attacks the Patron: a Follow-Up ATK on it, 150% (4 hits of
 *   20/10/10/60%), toughness 60, +5 energy, once until Cipher's next turn starts.
 * - Tally: 12% of the non-True DMG allies deal to the Patron, Cipher's own included (the script's tally listener does not
 *   exclude her); with B2, 8% of what they deal to other enemies. Times 1.5 with E1, times 1.5 / 2 with B1 at 140 / 170 SPD.
 *   E6 adds 16% (to the 12%) for her Talent's Follow-Up. Read from `damageDealt`, DoT and Break DMG included.
 * - Traces: B1 CRIT Rate +25% / +50% at 140 / 170 SPD (Fribbels `spdBasedBuffs`, on the kernel's SPD) and the tally bonus
 *   (on the timeline's SPD; the run stops if the two sit on different sides of a threshold). B3: the Talent's Follow-Up
 *   CRIT DMG +100% and all enemies take +40% (Fribbels `fuaCdBoost`, `vulnerability`).
 * - E1: the Follow-Up first gives ATK +80% for 2 turns. E2: her hits make the enemy take +30% for 2 turns, the hit that
 *   applies it included (the script applies it before the damage). E4: after an ally attacks the Patron, Cipher herself
 *   included (the script excludes only battle events, as for the Talent), 50% ATK Additional DMG to it; priced as the second hit of Fribbels'
 *   Basic ATK. E6: the Follow-Up's DMG +350% (Fribbels `e6FuaDmg`).
 *
 * Untargetable summons (Lightning-Lord, the Souldragon) are "battle events" in the scripts, and the Talent's and E4's
 * listeners leave those out (`AllLightTeam...RemoveBattleEvent`; `ByIsBattleEventEntity`, inverted), so their actions set
 * off neither. The tally still counts their damage (the script takes the entity's actual owner). A memosprite counts.
 * The sim logs a summon's action as its owner's, so they are told apart by action name (`BATTLE_EVENT_ACTIONS`).
 *
 * A random-target attack that only MAY hit the Patron (chance p below 1) sets off p of E4, and of the Talent p of whatever
 * chance is left this turn.
 *
 * IN-GAME CHECK (see the report / docs/in-game-checks.md): whether the Ultimate's own damage counts towards its True DMG;
 * that the Souldragon's Follow-Up does not set off the Talent and E4 (the script makes it a battle event and excludes
 * those); whether the Patron state is itself a debuff (read as no); whether the
 * +40% of B3 counts as a debuff on each enemy (read as yes: the script names it `PointB3_Debuff`); the countdown of the
 * 2-turn effects (read as the end of the holder's turn).
 *
 * NOT MODELLED:
 * - Weaken (enemies deal 10% less DMG): the debuff is applied and counted, but no enemy attack is reduced.
 * - The Technique (100% ATK to all enemies, with +200% tally from it): technique damage stays out.
 * - Overflow DMG and Patron re-selection when it leaves (enemies never die).
 */

/** The actions of untargetable summons, by name: a new summon that attacks needs adding here. */
const BATTLE_EVENT_ACTIONS: ReadonlySet<string> = new Set(['lightning_lord', 'souldragon'])

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_ENERGY = 5

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT_MAIN = 30
const TOUGHNESS_ULT_BLAST = 60
const TOUGHNESS_FUA = 60
const FUA_HITS = [0.2, 0.1, 0.1, 0.6] as const

const SKILL_ATK = 0.3
/** What Fribbels gives for the Skill's ATK from E5. */
const FRIBBELS_E5_SKILL_ATK = 0.33
const BUFF_TURNS = 2
const ULT_TRUE_PRIMARY = 0.25
const ULT_TRUE_SPREAD = 0.75

const TALLY_PATRON = 0.12
const TALLY_OTHERS = 0.08
const E1_TALLY = 1.5
const E4_SCALING = 0.5
const E6_TALLY_EXTRA = 0.16
const E6_TALLY_RETURN = 0.2

const SPD_LOW = 140
const SPD_HIGH = 170
const EPSILON = 1e-9

export const PATRON = 'cipher.patron'
export const WEAKEN = 'cipher.weaken'
export const B3_VULNERABILITY = 'cipher.b3_vulnerability'
export const E2_VULNERABILITY = 'cipher.e2_vulnerability'
export const SKILL_BUFF = 'cipher.skill_atk'
export const E1_BUFF = 'cipher.e1_atk'

/** Multiples at the maximum level for this eidolon. */
export function cipherScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1,
    skill: eidolon >= 5 ? 2.2 : 2,
    skillAdjacent: eidolon >= 5 ? 1.1 : 1,
    ult: eidolon >= 3 ? 1.32 : 1.2,
    ultBlast: eidolon >= 3 ? 0.44 : 0.4,
    talent: eidolon >= 5 ? 1.65 : 1.5,
  }
}

/** The B1 tally bonus at this SPD. */
const spdTallyBonus = (spd: number): number => (spd + EPSILON >= SPD_HIGH ? 1 : spd + EPSILON >= SPD_LOW ? 0.5 : 0)

export const Cipher: Kit = {
  characterId: '1406',
  path: 'Nihility',
  element: 'Quantum',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = cipherScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '140601', 0),
      skill: max.skill * lv.ratio('skill', '140602', 0),
      skillAdjacent: max.skillAdjacent * lv.ratio('skill', '140602', 1),
      ult: max.ult * lv.ratio('ult', '140603', 0),
      ultBlast: max.ultBlast * lv.ratio('ult', '140603', 3),
      talent: max.talent * lv.ratio('talent', '140604', 0),
    }
    const id = (name: string) => `${name}:${me}`

    let tally = 0
    /** How much of this turn's one Talent Follow-Up has been used (a probability). */
    let used = 0
    let pricingE4 = false

    const downed = () => battle.party.get(me).downed
    const patron = (): UnitId | undefined => battle.enemies.ids.find((enemy) => timeline.modifiers.has(enemy, id(PATRON)))

    const setPatron = (enemy: UnitId) => {
      for (const other of battle.enemies.ids) if (other !== enemy) timeline.modifiers.remove(other, id(PATRON))
      timeline.modifiers.apply({ id: id(PATRON), target: enemy, source: me })
    }

    const enemyTarget = (target: string | undefined): UnitId => {
      if (target === undefined) return battle.primary
      if (!battle.enemies.has(target)) throw new Error(`${me}: "${target}" is not an enemy, and Cipher's Skill and Ultimate target enemies`)
      return target
    }

    const withNeighbours = (enemy: UnitId): UnitId[] => [enemy, ...battle.adjacentEnemies(enemy)]

    const twoTurns = { turns: BUFF_TURNS, tick: 'turnEnd' } as const

    /** E2: put on an enemy just before Cipher hits it. */
    const e2Hit = (targets: readonly UnitId[], chance = 1) => {
      if (e < 2) return
      for (const target of targets) {
        battle.applyDebuff({ id: id(E2_VULNERABILITY), target, source: me, chance, duration: twoTurns })
      }
    }

    const followUp = (target: UnitId, weight: number) => {
      battle.performAction(me, 'talent_follow_up', 'followUp', () => {
        if (e >= 1) timeline.modifiers.apply({ id: id(E1_BUFF), target: me, source: me, duration: twoTurns })
        e2Hit([target])
        const parts: HitPart[] = FUA_HITS.map((share) => ({
          shape: 'single',
          target,
          hit: 0,
          scaling: s.talent * share * weight,
          toughness: TOUGHNESS_FUA * share * weight,
        }))
        battle.attack({ attacker: me, ability: 'FUA', parts })
        battle.party.gainEnergy(me, FUA_ENERGY * weight)
      })
    }

    /** E4's Additional DMG: a bare hit, so it is not one of her attacks. */
    const additional = (target: UnitId, chance: number) => {
      e2Hit([target], chance)
      pricingE4 = true
      try {
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', target, hit: 1, scaling: E4_SCALING * chance }] })
      } finally {
        pricingE4 = false
      }
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) used = 0
    })

    // E4, then the Talent: after an ally attacks the Patron.
    timeline.bus.on('actionUsed', (action: EngineEvents['actionUsed']) => {
      if (action.kind === 'trigger' || BATTLE_EVENT_ACTIONS.has(action.action) || downed()) return
      const target = patron()
      if (target === undefined) return
      const chance = action.hitChance[target] ?? 0
      if (!(chance > 0)) return
      if (e >= 4) additional(target, chance)
      if ((action.owner ?? action.actor) === me) return
      const weight = (1 - used) * chance
      if (!(weight > EPSILON)) return
      used += weight
      followUp(target, weight)
    })

    timeline.bus.on('damageDealt', (hit) => {
      if (hit.kind === 'TRUE' || downed() || !battle.isAlly(hit.attacker)) return
      let rate = hit.enemy === patron() ? TALLY_PATRON : lv.major(2) ? TALLY_OTHERS : 0
      if (rate === 0) return
      if (e >= 6 && hit.attacker === me && hit.ability === 'FUA') rate += E6_TALLY_EXTRA
      const bonus = lv.major(1) ? spdTallyBonus(timeline.spd(me)) : 0
      tally += hit.damage * rate * (e >= 1 ? E1_TALLY : 1) * (1 + bonus)
    })

    /** B1's CRIT Rate reads the kernel's SPD and the tally the timeline's: they must agree on the thresholds. */
    const checkSpd = () => {
      if (!lv.major(1) || downed() || !timeline.has(me)) return
      const live = timeline.spd(me)
      const priced = battle.combatStats(me).SPD
      if (spdTallyBonus(live) === spdTallyBonus(priced)) return
      throw new Error(
        `Cipher ${me}: the timeline has her at SPD ${live.toFixed(2)} and the kernel at ${priced.toFixed(2)}, on different sides of a ` +
          `${SPD_LOW} / ${SPD_HIGH} SPD threshold of Empyrean Strides. Make the two agree (an SPD buff one side does not carry).`,
      )
    }
    timeline.bus.on('turnStart', checkSpd)
    timeline.bus.on('actionUsed', checkSpd)

    timeline.bus.on('unitDowned', (event) => {
      if (event.unit !== me) return
      for (const enemy of battle.enemies.ids) {
        timeline.modifiers.remove(enemy, id(PATRON))
        timeline.modifiers.remove(enemy, id(B3_VULNERABILITY))
      }
    })

    const shared = (enemy: UnitId): ConditionalValues => ({
      vulnerability: !downed() && certain(battle.presence(enemy, id(B3_VULNERABILITY))),
      e2Vulnerability: e >= 2 && certain(battle.presence(enemy, id(E2_VULNERABILITY))),
      cyreneSpecialEffect: battle.cyreneEffect(me).active,
    })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              battle.party.gainEnergy(me, BASIC_ENERGY)
              e2Hit([battle.primary])
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const enemy = enemyTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              setPatron(enemy)
              for (const hit of withNeighbours(enemy)) {
                battle.applyDebuff({ id: id(WEAKEN), target: hit, source: me, duration: twoTurns })
              }
              timeline.modifiers.apply({ id: id(SKILL_BUFF), target: me, source: me, duration: twoTurns })
              e2Hit(withNeighbours(enemy))
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  target: enemy,
                  scaling: s.skill,
                  adjacent: s.skillAdjacent,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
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
              setPatron(enemy)
              const targets = withNeighbours(enemy)
              e2Hit(targets)
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'single', target: enemy, scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT_MAIN }] })
              battle.dealFlatDamage({ attacker: me, enemy, amount: ULT_TRUE_PRIMARY * tally, kind: 'TRUE', label: 'ULT_TRUE_DMG' })
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{
                  shape: 'blast',
                  target: enemy,
                  scaling: s.ultBlast,
                  adjacent: s.ultBlast,
                  hit: 0,
                  toughness: TOUGHNESS_ULT_BLAST,
                  adjacentToughness: TOUGHNESS_ULT_BLAST,
                }],
              })
              const each = (ULT_TRUE_SPREAD * tally) / targets.length
              for (const hit of targets) battle.dealFlatDamage({ attacker: me, enemy: hit, amount: each, kind: 'TRUE', label: 'ULT_TRUE_DMG' })
              tally = e >= 6 ? tally * E6_TALLY_RETURN : 0
              battle.party.gainEnergy(me, ULT_ENERGY)
            })
          },
        },
      },

      quantities: {
        tally: () => tally,
        talent_ready: () => used < 1 - EPSILON,
      },

      attackerState: (enemy) => {
        const skillUp = timeline.modifiers.has(me, id(SKILL_BUFF))
        const buffs: InjectedBuff[] = skillUp && e >= 5
          ? [{ stat: 'ATK_PERCENT', value: SKILL_ATK - FRIBBELS_E5_SKILL_ATK, target: 'self', label: 'Skill ATK is 30% at every level' }]
          : []
        return {
          characterConditionals: {
            ...shared(enemy),
            skillAtkBuff: skillUp,
            fuaCdBoost: lv.major(3),
            spdBasedBuffs: lv.major(1),
            e1AtkBuff: e >= 1 && timeline.modifiers.has(me, id(E1_BUFF)),
            e4AdditionalDmg: pricingE4,
            e6FuaDmg: e >= 6,
          },
          injectedBuffs: buffs,
        }
      },

      teammateState: (_attacker, enemy) => ({ characterConditionals: shared(enemy) }),

      onBattleStart: () => {
        const hp = (enemy: UnitId) => battle.enemyHp(enemy).max
        const top = Math.max(...battle.enemies.ids.map(hp))
        setPatron(hp(battle.primary) === top ? battle.primary : battle.enemies.ids.find((enemy) => hp(enemy) === top)!)
        if (!lv.major(3)) return
        for (const enemy of battle.enemies.ids) {
          timeline.modifiers.apply({ id: id(B3_VULNERABILITY), target: enemy, source: me, debuff: true })
        }
      },
    }
  },
}
