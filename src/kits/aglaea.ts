import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { JOINT_ATTACK } from '../equipment/heroOfTriumphantSong'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit } from './kit'

/**
 * Aglaea (1402), Lightning, Remembrance, with her memosprite Garmentmaker. From the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1402`), checked against her ability scripts, and Fribbels' Aglaea.ts.
 * Numbers below are at maximum level without eidolons; [E3]/[E5] raise them, and levels below maximum scale them (K15).
 *
 * - Basic: 100% ATK, +20 energy, +1 SP. In Supreme Stance it is "Slash by a Thousandfold Kiss", a Joint ATK with
 *   Garmentmaker (action name 'joint_attack'): 200% of each one's ATK to the target, 90% of each to the adjacent, +20 energy, no SP.
 * - Skill (-1 SP, +20 energy): restores 50% of Garmentmaker's Max HP, or summons it. No Skill in Supreme Stance.
 * - Ultimate (350 energy, +5): summons Garmentmaker or restores it to full; Supreme Stance; a countdown with 100 SPD joins the
 *   action order (using the Ultimate again resets it); Aglaea takes action immediately. When the countdown's turn comes
 *   Garmentmaker leaves, and with Garmentmaker gone the stance ends.
 * - Talent: Garmentmaker has 35% of Aglaea's SPD and 66% of her Max HP + 720. While it is on the field her attacks put
 *   "Seam Stitch" on the target (one enemy at a time); after her attacks on that enemy, 30% ATK Additional DMG.
 * - Garmentmaker: aggro 125. Memosprite Skill 110% target / 66% adjacent, +10 energy to Aglaea. After it attacks the Seam
 *   Stitched enemy, SPD +55 per stack (max 6, E4: 7). It is advanced 100% when summoned; when it leaves, Aglaea gets 20 energy.
 * - Traces: B1 in Supreme Stance, ATK of both + 720% of Aglaea's SPD + 360% of Garmentmaker's SPD (Fribbels); B2 one SPD
 *   stack is kept for the next summon; B3 at battle start energy is topped up to 50%.
 * - Supreme Stance: Aglaea has SPD +15% per stack Garmentmaker has.
 * - E1: the Seam Stitched enemy takes +15% DMG; +20 energy after Aglaea or Garmentmaker attacks it. E2: each action of either
 *   adds a stack of 14% DEF ignore (max 3) until another unit uses an ability. E4: the stack cap is 7 and each of Aglaea's
 *   attacks gives Garmentmaker a stack. E6: in the stance +20% Lightning RES PEN, and Joint ATK DMG +10/30/60% above 160/240/320 SPD.
 * - Cyrene ("Ode to Romance"): the stacks jump to the maximum, the next attack of either gives 70 energy, and +72% DMG and 36%
 *   DEF ignore (Fribbels) last until Aglaea leaves the Supreme Stance.
 *
 * Kernel: the stance, stacks, mark and eidolon switches go to Fribbels. Its SPD can differ from the timeline's (a set's switch off,
 * ability levels), and her ATK conversion reads it, so before each of her attacks the kit injects the difference.
 *
 * Readings awaiting a check:
 * IN-GAME CHECK: Garmentmaker's SPD and Max HP come from Aglaea's panel SPD and her Max HP at the moment it is summoned.
 * IN-GAME CHECK: an Ultimate used on her own turn before she has acted gives no extra turn (the script only zeroes her delay).
 * IN-GAME CHECK: on an Ultimate that summons Garmentmaker, Aglaea acts before Garmentmaker.
 * IN-GAME CHECK: the Joint ATK counts as one attack (E1 energy once) and as Garmentmaker attacking (it gains a stack).
 * IN-GAME CHECK: "Seam Stitch" is not a debuff, and stays on its enemy after Garmentmaker leaves.
 * IN-GAME CHECK: E2 is reset by other allies' Basic ATK, Skill or Ultimate and by an enemy attack, not by follow-ups.
 * IN-GAME CHECK: Cyrene's "Romance" given while Garmentmaker is away fills the stacks at the next summon.
 * IN-GAME CHECK: at battle start the Technique's 30 energy comes before B3's top-up to 50%.
 * IN-GAME CHECK: Garmentmaker leaving on the countdown still gives the 20 energy and keeps the B2 stack.
 *
 * NOT MODELLED: the Technique's damage (as for other kits). The Talent text's "+10 energy" line has no trigger the
 * scripts show, so none is given. SPD buffs on Garmentmaker from others do not reach the kernel's Garmentmaker SPD.
 */

const SEAM_STITCH = 'aglaea.seam_stitch'
const STACKS_MOD = 'aglaea.spd_stacks'

const ULT_COST = 350
const COUNTDOWN_SPD = 100
const GM_SPD_SHARE = 0.35
const GM_AGGRO = 5
const E2_MAX = 3
const E2_DEF_IGNORE = 0.14
const ROMANCE_ENERGY = 70
const TOUGHNESS_BASIC = 30
const TOUGHNESS_JOINT = 60
const TOUGHNESS_JOINT_ADJACENT = 30
const TOUGHNESS_SNARE = 30
const TOUGHNESS_SNARE_ADJACENT = 15
const EPSILON = 1e-9

export const Aglaea: Kit = {
  characterId: '1402',
  path: 'Remembrance',
  element: 'Lightning',
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },
  maxEnergy: ULT_COST,

  create(battle: Battle, self: Member) {
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const { timeline, party } = battle
    const gm: UnitId = `${me}.garmentmaker`
    const countdown: UnitId = `${me}.supreme_countdown`
    const selfStacksMod = `${STACKS_MOD}:${me}`

    const basic = (e >= 3 ? 1.1 : 1) * lv.ratio('basic', '140201', 0)
    const slash = (e >= 3 ? 2.2 : 2) * lv.ratio('basic', '140208', 0)
    const slashAdjacent = (e >= 3 ? 0.99 : 0.9) * lv.ratio('basic', '140208', 1)
    const additional = (e >= 5 ? 0.336 : 0.3) * lv.ratio('talent', '140204', 0)
    const gmHpPct = (e >= 5 ? 0.704 : 0.66) * lv.ratio('talent', '140204', 4)
    const gmHpFlat = (e >= 5 ? 828 : 720) * lv.ratio('talent', '140204', 5)
    const skillHeal = (e >= 3 ? 0.55 : 0.5) * lv.ratio('skill', '140202', 0)
    const ultSpd = (e >= 5 ? 0.16 : 0.15) * lv.ratio('ult', '140203', 0)
    const snare = (e >= 5 ? 1.21 : 1.1) * lv.ratio('memo_skill', '1140201', 0)
    const snareAdjacent = (e >= 5 ? 0.726 : 0.66) * lv.ratio('memo_skill', '1140201', 1)
    const spdPerStack = (e >= 3 ? 57.2 : 55) * lv.ratio('memo_talent', '1140203', 0)
    const maxStacks = e >= 4 ? 7 : 6

    let stacks = 0
    let retained = 0
    let stance = false
    let actedThisTurn = false
    let e2Stacks = 0
    /** Cyrene's "Romance": `seen` once her effect has arrived, `armed` until the 70 energy is paid. */
    let romanceSeen = false
    let romanceArmed = false
    let romanceFillPending = false
    let romanceOver = false
    /** What the attack being made now hit: the chance its target carried Seam Stitch, and whether it was the Joint ATK. */
    let attack: { marked: number, joint: boolean } | undefined

    /** Corrections to the kernel, measured by `syncKernel` before an attack. */
    let spdFix = 0
    let atkFix = 0
    let measuring: 'none' | 'spd' | 'atkWith' | 'atkWithout' = 'none'

    const hasGm = () => battle.memospritesOf(me).includes(gm)
    const panelSpd = () => self.stats.baseSpd + (self.stats.spdFlat ?? 0)
    const marked = (enemy: UnitId) => battle.presence(enemy, SEAM_STITCH)

    const setMark = (enemy: UnitId) => {
      for (const other of battle.enemies.ids) timeline.modifiers.remove(other, SEAM_STITCH)
      timeline.modifiers.apply({ id: SEAM_STITCH, target: enemy, source: me })
    }

    const updateSpd = () => {
      if (hasGm()) {
        if (stacks > 0) timeline.modifiers.apply({ id: STACKS_MOD, target: gm, source: me, spdFlat: stacks * spdPerStack, stacks })
        else timeline.modifiers.remove(gm, STACKS_MOD)
      }
      if (!timeline.has(me)) return
      if (stance && stacks > 0) timeline.modifiers.apply({ id: selfStacksMod, target: me, source: me, spdPct: stacks * ultSpd, stacks })
      else timeline.modifiers.remove(me, selfStacksMod)
    }

    const gainStacks = (n: number) => {
      stacks = Math.min(maxStacks, stacks + n)
      updateSpd()
    }

    const fillRomance = () => {
      if (!romanceFillPending || !hasGm()) return
      romanceFillPending = false
      gainStacks(maxStacks)
    }

    /** Makes the kernel's SPD the timeline's, and takes B1's ATK away again when it is locked (Fribbels has no switch for it). */
    const syncKernel = () => {
      spdFix = 0
      atkFix = 0
      measuring = 'spd'
      try {
        const kernelSpd = battle.combatStats(me).SPD
        spdFix = timeline.spd(me) - kernelSpd
        if (stance && !lv.major(1)) {
          measuring = 'atkWith'
          const withTrace = battle.combatStats(me).ATK
          measuring = 'atkWithout'
          atkFix = -(withTrace - battle.combatStats(me).ATK)
        }
      } finally {
        measuring = 'none'
      }
    }

    const summonGm = () => {
      battle.addMemosprite({
        id: gm,
        owner: me,
        name: 'garmentmaker',
        maxHp: gmHpPct * battle.combatStats(me).HP + gmHpFlat,
        baseAggro: GM_AGGRO,
        baseSpd: GM_SPD_SHARE * panelSpd(),
        takeTurn: () => snareTurn(),
      })
      stacks = retained
      retained = 0
      updateSpd()
      fillRomance()
      timeline.advance(gm, 1)
    }

    const snareTurn = () => {
      battle.performAction(gm, 'memo_skill', 'skill', () => {
        syncKernel()
        party.gainEnergy(me, 10)
        const enemies = battle.enemies.ids
        const certain = enemies.find((id) => marked(id) >= 1 - EPSILON)
        const random = certain === undefined ? enemies.filter((id) => marked(id) > 0) : []
        let parts: HitPart[]
        if (random.length === 0) {
          const target = certain ?? battle.primary
          parts = [{
            shape: 'blast', scaling: snare, adjacent: snareAdjacent, target, hit: 0,
            toughness: TOUGHNESS_SNARE, adjacentToughness: TOUGHNESS_SNARE_ADJACENT,
          }]
        } else {
          // The Technique's mark is on one enemy at random: each choice with its chance, the target priced as marked, the
          // neighbours as unmarked.
          parts = random.flatMap((target) => {
            const chance = marked(target)
            const main: HitPart = {
              shape: 'single', scaling: snare, target, hit: 0, toughness: TOUGHNESS_SNARE * chance,
              random: { hits: 1, chance, group: 'seam' }, worldWeight: () => marked(target),
            }
            const beside = battle.adjacentEnemies(target).map((other): HitPart => ({
              shape: 'single', scaling: snareAdjacent, target: other, hit: 0, toughness: TOUGHNESS_SNARE_ADJACENT * chance,
              worldWeight: () => (1 - marked(other)) * chance / (1 - chance),
            }))
            return [main, ...beside]
          })
        }
        attack = { marked: certain !== undefined || random.length > 0 ? 1 : 0, joint: false }
        battle.attack({ attacker: me, ability: 'MEMO_SKILL', parts })
      })
    }

    const additionalPart = (target: UnitId, hit: number): HitPart[] =>
      marked(target) > 0
        ? [{ shape: 'single', scaling: additional, target, hit, additional: true, worldWeight: () => marked(target) }]
        : []

    const basicAttack = () => {
      const target = battle.primary
      battle.performAction(me, 'basic', 'basic', () => {
        syncKernel()
        battle.gainSkillPoints(1)
        party.gainEnergy(me, 20)
        if (hasGm()) setMark(target)
        attack = { marked: marked(target), joint: false }
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [{ shape: 'single', scaling: basic, target, hit: 0, toughness: TOUGHNESS_BASIC }, ...additionalPart(target, 1)],
        })
      })
    }

    const jointAttack = () => {
      const target = battle.primary
      battle.performAction(me, JOINT_ATTACK, 'basic', () => {
        syncKernel()
        party.gainEnergy(me, 20)
        setMark(target)
        attack = { marked: 1, joint: true }
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [
            {
              shape: 'blast', scaling: slash, adjacent: slashAdjacent, target, hit: 0,
              toughness: TOUGHNESS_JOINT, adjacentToughness: TOUGHNESS_JOINT_ADJACENT,
            },
            { shape: 'blast', scaling: slash, adjacent: slashAdjacent, target, hit: 1 },
            ...additionalPart(target, 2),
          ],
        })
      })
    }

    const useSkill = () => {
      battle.performAction(me, 'skill', 'skill', () => {
        battle.spendSkillPoints(1)
        party.gainEnergy(me, 20)
        if (hasGm()) party.heal(gm, skillHeal * party.get(gm).maxHp * (1 + battle.combatStats(me).OHB), me)
        else summonGm()
      })
    }

    const useUltimate = () => {
      battle.performAction(me, 'ultimate', 'ultimate', () => {
        party.setEnergy(me, party.get(me).energy - ULT_COST)
        party.gainEnergy(me, 5)
        if (hasGm()) party.heal(gm, party.get(gm).maxHp - party.get(gm).hp, me)
        else summonGm()
        stance = true
        updateSpd()
        if (battle.isSummon(countdown)) battle.removeSummon(countdown)
        battle.addSummon({ id: countdown, owner: me, baseSpd: COUNTDOWN_SPD, takeTurn: () => battle.removeMemosprite(gm, 'removed') })
        // Before her own action on her own turn, the advance is wasted (IN-GAME CHECK).
        if (timeline.activeTurn?.unit !== me || actedThisTurn) timeline.advance(me, 1)
      })
    }

    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me) actedThisTurn = false
    })

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && (action.kind === 'basic' || action.kind === 'skill') && timeline.activeTurn?.unit === me) actedThisTurn = true
      if (e < 2 || action.kind === 'trigger' || action.kind === 'followUp') return
      if (action.actor === me || action.actor === gm) e2Stacks = Math.min(E2_MAX, e2Stacks + 1)
      else e2Stacks = 0
    })
    timeline.bus.on('enemyAttack', () => {
      e2Stacks = 0
    })

    timeline.bus.on('actionUsed', (action) => {
      if (!romanceSeen && battle.cyreneEffect(me).active) {
        romanceSeen = true
        romanceArmed = true
        romanceFillPending = true
        fillRomance()
      }
      if ((action.actor !== me && action.actor !== gm) || attack === undefined) return
      const { marked: onMarked, joint } = attack
      attack = undefined
      if (hasGm()) {
        if (onMarked > 0 && (joint || action.actor === gm)) gainStacks(1)
        if (e >= 4 && action.actor === me) gainStacks(1)
      }
      if (e >= 1 && onMarked > 0) party.gainEnergy(me, 20 * onMarked)
      if (romanceArmed) {
        romanceArmed = false
        party.gainEnergy(me, ROMANCE_ENERGY)
      }
    })

    timeline.bus.on('memospriteRemoved', (event) => {
      if (event.unit !== gm) return
      retained = lv.major(2) ? Math.min(1, stacks) : 0
      stacks = 0
      if (stance) {
        stance = false
        if (romanceSeen) romanceOver = true
      }
      updateSpd()
      if (battle.isSummon(countdown)) battle.removeSummon(countdown)
      if (event.reason !== 'ownerDowned') party.gainEnergy(me, 20)
    })

    const up = () => !party.get(me).downed

    return {
      actions: {
        basic: { kind: 'basic', canUse: up, use: () => (stance ? jointAttack() : basicAttack()) },
        skill: { kind: 'skill', canUse: () => up() && !stance && battle.skillPoints >= 1, use: useSkill },
        ultimate: { kind: 'ultimate', canUse: () => up() && party.get(me).energy >= ULT_COST - EPSILON, use: useUltimate },
      },
      quantities: {
        supreme_stance: () => stance,
        spd_stacks: () => stacks,
        garmentmaker: () => hasGm(),
        e2_stacks: () => e2Stacks,
      },
      attackerState(enemy) {
        const injectedBuffs: InjectedBuff[] = levelBuff(
          'SPD', lv.delta('memo_talent', '1140203', 0) * stacks, 'selfAndMemosprite', 'Aglaea Garmentmaker SPD stacks',
        )
        if (measuring !== 'spd' && Math.abs(spdFix) > EPSILON) {
          injectedBuffs.push({ stat: 'SPD', value: spdFix, target: 'self', label: 'Aglaea SPD from the timeline' })
        }
        if (measuring === 'none' && Math.abs(atkFix) > EPSILON) {
          injectedBuffs.push({ stat: 'ATK', value: atkFix, target: 'selfAndMemosprite', label: 'Aglaea B1 locked' })
        }
        if (e >= 2 && e2Stacks === 0) {
          injectedBuffs.push({ stat: 'DEF_PEN', value: -E2_DEF_IGNORE, target: 'selfAndMemosprite', label: 'Aglaea E2 no stacks' })
        }
        return {
          characterConditionals: {
            supremeStanceState: stance && measuring !== 'atkWithout',
            // The Additional DMG hit is always in Fribbels' list; whether it is dealt is the battle's to say (the part above).
            seamStitch: true,
            memoSpdStacks: stacks,
            cyreneSpecialEffect: battle.cyreneEffect(me).active && !romanceOver,
            e1Vulnerability: e >= 1 && marked(enemy) >= 1 - EPSILON,
            e2DefShredStacks: Math.max(1, e2Stacks),
            e6Buffs: e >= 6,
          },
          ...(injectedBuffs.length > 0 && { injectedBuffs }),
        }
      },
      teammateState(_attacker, enemy) {
        const stitched = marked(enemy) >= 1 - EPSILON
        return { characterConditionals: { seamStitch: stitched, e1Vulnerability: e >= 1 && stitched } }
      },
      onBattleStart({ techniques }) {
        if (techniques) {
          summonGm()
          party.gainEnergy(me, 30)
          const enemies = battle.enemies.ids
          for (const enemy of enemies) {
            timeline.modifiers.apply({ id: SEAM_STITCH, target: enemy, source: me, chance: 1 / enemies.length })
          }
        }
        if (lv.major(3) && party.get(me).energy < ULT_COST / 2) party.setEnergy(me, ULT_COST / 2)
      },
    }
  },
}
