import type { Battle, Member } from '../battle/battle'
import { PARTICIPANT_IDS } from '../battle/elation'
import { PolicyError } from '../battle/policyError'
import type { TurnInfo, UnitId } from '../engine/events'
import { EXTRA_ABILITY } from '../kernel/types'
import type { ExtraHit } from '../kernel/types'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Pearl (1503), Elation, Ice, from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1503`) and her ability
 * script (`ability-script.mjs 1503`). Her Basic ATKs are priced by Fribbels (`Pearl.ts`), her two heals too.
 *
 * - Energy 180. Basic ATK (single, 90% DEF, 99% at E3): +20 energy, +1 SP. Skill: -1 SP, +30 energy, +15 Certified
 *   Banger (CB), heals all allies and then the ally with the lowest share of HP once more. No damage.
 * - Ultimate: 180 energy, +5, +20 CB. Gives one other character (Aesthetic Archetype, AA) "Deep Learning" (DL) and
 *   resets its 3 Charges. By Elation characters standing: AA advances 10 / 15 / 30%; at 4+ also 1 extra turn, which
 *   starts with 30 CB for the AA and 60 Punchline, both removed when it ends (E2: both doubled).
 * - While DL: her Basic ATK is enhanced (AoE 100% DEF, 110% at E3; +30 energy, +1 SP; heals all, the lowest twice;
 *   1 Charge). With an Elation AA it deals another 15% Ice Elation DMG while she holds CB (Fribbels' BASIC hit 1),
 *   then 60% Ice Elation DMG "calculated on the AA's stats" (66% at E3), and at E6 240% more, on the AA's stats.
 *   The script gates the 60% on the AA being Elation (the Great Wave branch deals no damage).
 * - Talent: allies at 50% HP or below take 30% less DMG (33% at E5). Her CB never expires and is capped at 50 (75 with
 *   the path ascended, as Fribbels does).
 * - Elation Skill (Participant ID 104): +5 energy; every ally's next attack adds Elation DMG of its own type on each
 *   target hit: 10 / 15 / 20 / 40% by Elation characters standing (E3, E5 raise it; E4 doubles it). One per ally,
 *   a new one replaces the old.
 * - Traces: B1 (DEF to Elation, Elation to Outgoing Healing) is Fribbels'. B2: while she holds CB allies get Effect
 *   RES (Fribbels'); when an ally's turn starts she gains 5 CB, at most 50 between two of her turns (script: the
 *   count is reset first on her own turn, and counts even what the cap threw away). B3: at the Ultimate on an Elation
 *   AA, that AA's next Ultimate gives her a fixed 90 energy.
 * - E1 Elation share (Fribbels'); 2 times per battle an ally that would be knocked down stays at 50% Max HP. E2:
 *   merrymaking (Fribbels'), the Ultimate also advances the other Elation characters, extra-turn amounts doubled.
 *   E4: Elation Skill doubled. E6: RES PEN while DL (Fribbels'), the 240% hit.
 * - Technique: +20 CB.
 *
 * The 60% / 240% hits and the Elation Skill's hits are extra hits (K23) dealt by the unit whose stats they use, so
 * they are credited to that unit in the totals, in that unit's element. For the two Ice hits that is wrong whenever
 * the AA's element and Ice differ in weakness, so the kit stops with an error then.
 *
 * NOT MODELLED:
 * - Repellency (the Talent's "consume CB to offset 60% of DMG taken"): no hook spends CB on incoming damage, so her
 *   CB stays at its cap and allies take more damage than in game.
 * - The Technique's Deep Learning at the start of battle: the scenario has no setting for who the active character is.
 * - Dispelling debuffs (nothing here puts one on an ally). "Faces of Elation" (Aeon) Innate Trace.
 *
 * IN-GAME CHECK notes mark readings neither the text nor the script settles.
 */

const MAX_ENERGY = 180
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ENHANCED_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_ENERGY = 5

const SKILL_BANGER = 15
const ULT_BANGER = 20
const TECHNIQUE_BANGER = 20
const CHARGES = 3
const BANGER_CAP = 50
const BANGER_CAP_ASCENDED = 75
/** "Pearl's Certified Banger lasts indefinitely": the module counts turns, so more of hers than a battle has. */
const FOREVER_TURNS = 1_000_000
const ALLY_TURN_BANGER = 5
const ALLY_TURN_BANGER_MAX = 50

/** By Elation characters standing, 1 to 4: the AA's action advance. */
const ADVANCE = [0.1, 0.15, 0.3, 0.3]
const EXTRA_TURN_COUNT = 4
const EXTRA_TURN_BANGER = 30
const EXTRA_TURN_PUNCHLINE = 60
const B3_ENERGY = 90
const LOW_HP = 0.5
const E1_REVIVES = 2
const E1_REVIVE_HP = 0.5
const E6_PORTRAIT = 2.4

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ENHANCED = 90

export const PEARL_DEEP_LEARNING = 'pearl.deep_learning'
/** On an ally: its next attack carries her Elation Skill's hit. `stacks` is the multiple. */
export const PEARL_PROC = 'pearl.elation_proc'
const DR_KEY = 'pearl.talent'

/** Ability multiples at the maximum level of the eidolon (E3: Ultimate, Basic, Elation Skill; E5: Skill, Talent, Elation Skill). */
export function pearlScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 0.99 : 0.9,
    enhanced: eidolon >= 3 ? 1.1 : 1,
    enhancedElation: eidolon >= 3 ? 0.1625 : 0.15,
    enhancedHeal: eidolon >= 3 ? { share: 0.088, flat: 176 } : { share: 0.08, flat: 160 },
    skillHeal: eidolon >= 5 ? { share: 0.132, flat: 264 } : { share: 0.12, flat: 240 },
    /** The Ultimate's Elation DMG on the AA's stats. */
    portrait: eidolon >= 3 ? 0.66 : 0.6,
    lowHpReduction: eidolon >= 5 ? 0.33 : 0.3,
    elationSkill: eidolon >= 5 ? [0.11, 0.165, 0.22, 0.44] : eidolon >= 3 ? [0.105, 0.1575, 0.21, 0.42] : [0.1, 0.15, 0.2, 0.4],
  }
}

export const Pearl: Kit = {
  characterId: '1503',
  path: 'Elation',
  element: 'Ice',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = pearlScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '150301', 0),
      enhanced: base.enhanced * lv.ratio('basic', '150310', 0),
      enhancedElation: base.enhancedElation * lv.ratio('basic', '150308', 4),
      portrait: base.portrait * lv.ratio('ult', '150303', 1),
      lowHpReduction: base.lowHpReduction * lv.ratio('talent', '150304', 3),
      elationSkill: base.elationSkill.map((m, i) => m * lv.ratio('elation', '150320', i) * (e >= 4 ? 2 : 1)),
    }

    /** The Aesthetic Archetype, and her Charges. `deepLearning` outlives the last Charge until that action has resolved. */
    let archetype: string | undefined
    let charges = 0
    let deepLearning = false
    /** The AA whose next Ultimate gives her the B3 energy. */
    let refundFrom: string | undefined
    /** The AA an extra turn was granted to and has not started yet, then what that turn gave. */
    let extraTurnFor: string | undefined
    let lent: { unit: string, modifiers: string[], punchline: number } | undefined
    /** CB gained from allies' turns since her last turn. */
    let turnBanger = 0
    let revives = e >= 1 ? E1_REVIVES : 0

    const standing = (unit: UnitId) => party.has(unit) && !party.get(unit).downed
    const banger = () => elation.certifiedBanger(me)
    const cap = () => (elation.ascension === undefined ? BANGER_CAP : BANGER_CAP_ASCENDED)
    const elationCount = () => Math.min(4, elation.members().length)
    /** Every ally standing, memosprites included, in party order. */
    const allies = (): UnitId[] => battle.members.flatMap((m) => [m.key, ...battle.memospritesOf(m.key)]).filter(standing)
    const archetypeStanding = () => archetype !== undefined && standing(archetype)
    const archetypeIsElation = () => archetypeStanding() && battle.member(archetype!).kit.path === 'Elation'

    elation.setBangerTurns(me, FOREVER_TURNS)
    elation.shareCertifiedBanger(`pearl.cap:${me}`, (unit, points) => (unit === me ? Math.min(points, Math.max(0, cap() - banger())) : points))
    const gainBanger = (points: number) => elation.gainCertifiedBanger(me, points)

    // ---------------------------------------------------------------- heals

    /**
     * One of her two heals: every ally, then the one with the lowest share of HP once more (the first on a tie; the
     * script sorts after the first heal). The kernel prices the maximum level: a lower one is scaled on her DEF.
     */
    const healTeam = (ability: 'SKILL_HEAL' | 'BASIC_HEAL') => {
      let amount = battle.healAmount(me, ability)
      const [kind, skill, share, flat, formula] = ability === 'SKILL_HEAL'
        ? ['skill', '150302', 1, 2, base.skillHeal] as const
        : ['basic', '150310', 1, 3, base.enhancedHeal] as const
      if (lv.below(kind)) {
        const def = battle.combatStats(me).DEF
        const max = formula.share * def + formula.flat
        amount *= (formula.share * lv.ratio(kind, skill, share) * def + formula.flat * lv.ratio(kind, skill, flat)) / max
      }
      const targets = allies()
      for (const unit of targets) party.heal(unit, amount, me)
      const share_ = (unit: UnitId) => party.get(unit).hp / party.get(unit).maxHp
      const lowest = targets.reduce<UnitId | undefined>((best, unit) => (best === undefined || share_(unit) < share_(best) - 1e-9 ? unit : best), undefined)
      if (lowest !== undefined) party.heal(lowest, amount, me)
    }

    // ---------------------------------------------------------------- Talent

    const syncReduction = () => {
      for (const member of battle.members) {
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          if (!party.has(unit)) continue
          const { hp, maxHp } = party.get(unit)
          const low = standing(me) && standing(unit) && hp <= LOW_HP * maxHp + 1e-9
          party.setDamageReduction(unit, DR_KEY, low ? s.lowHpReduction : undefined)
        }
      }
    }
    for (const event of ['hpLost', 'healed', 'memospriteAdded', 'turnStart'] as const) timeline.bus.on(event, syncReduction)

    // ---------------------------------------------------------------- E1

    if (e >= 1) {
      party.addKnockdownGuard(`${me}.e1`, ({ unit }) => {
        // Characters only (the script leaves memosprites out), herself included.
        if (revives <= 0 || !standing(me) || !battle.isCharacter(unit)) return undefined
        revives -= 1
        return E1_REVIVE_HP * party.get(unit).maxHp
      })
    }

    // ---------------------------------------------------------------- extra hits on allies' stats

    const PORTRAIT = `${me}.portrait`
    const PORTRAIT_E6 = `${me}.portrait_e6`
    const DISSOLVE = `${me}.dissolve`
    // IN-GAME CHECK: the 60% / 240% hits count the AA's Certified Banger, not hers.
    const elationHit = (id: string, attacker: UnitId): ExtraHit => ({ id, damageType: 'ELATION', multiple: 1, punchline: elation.certifiedBanger(attacker) })

    /** The extra hits `attacker` can be dealing now because of her. */
    const extraHitsFor = (attacker: string): ExtraHit[] => [
      ...(deepLearning && attacker === archetype && archetypeIsElation()
        ? [elationHit(PORTRAIT, attacker), ...(e >= 6 ? [elationHit(PORTRAIT_E6, attacker)] : [])]
        : []),
      ...([attacker, ...battle.memospritesOf(attacker)].some((unit) => timeline.modifiers.has(unit, PEARL_PROC)) ? [elationHit(DISSOLVE, attacker)] : []),
    ]

    /** The 60% (and at E6 240%) Ice Elation DMG on the AA's stats, on every enemy the enhanced Basic ATK hit. */
    const portraitHits = () => {
      if (!archetypeIsElation()) return
      const who = archetype!
      const element = battle.member(who).kit.element
      const weak = battle.weaknesses
      if (weak !== 'all' && weak.includes('Ice') !== weak.includes(element)) {
        throw new Error(
          `${me}'s Ice Elation DMG on ${who}'s stats is priced as ${element} DMG, and the enemies are weak to only one of the two: not modelled`,
        )
      }
      const hits: Array<[string, number]> = [[PORTRAIT, s.portrait], ...(e >= 6 ? [[PORTRAIT_E6, E6_PORTRAIT] as [string, number]] : [])]
      for (const [id, scaling] of hits) {
        const hit = battle.extraHitIndex(who, id)
        battle.attack({ attacker: who, ability: EXTRA_ABILITY, parts: [{ shape: 'aoe', scaling, hit, additional: true }] })
      }
    }

    // Her Elation Skill's hit: with the holder's next attack. A summon's attack is not an ally's.
    // IN-GAME CHECK: the Elation DMG counts the attacker's Certified Banger (Fribbels counts Punchline instead).
    timeline.bus.on('actionUsed', (action) => {
      if (action.summon !== undefined || action.kind === 'trigger') return
      if (action.enemiesHit.length === 0 || !(action.expectedEnemiesHit > 0)) return
      const proc = timeline.modifiers.get(action.actor, PEARL_PROC)
      if (proc === undefined) return
      const attacker = action.owner ?? action.actor
      // A memosprite that left during its own action, or an attacker knocked down by it, adds nothing.
      if (!standing(attacker) || (attacker !== action.actor && !battle.memospritesOf(attacker).includes(action.actor))) return
      const hit = battle.extraHitIndex(attacker, DISSOLVE)
      // The marker stays until the damage is dealt: the extra hit is in the kernel request only while it is there.
      battle.attack({
        attacker,
        ability: EXTRA_ABILITY,
        parts: action.enemiesHit.map((target) => ({
          shape: 'single' as const,
          target,
          scaling: proc.stacks * (action.hitChance[target] ?? 1),
          hit,
          additional: true,
        })),
      })
      timeline.modifiers.remove(action.actor, PEARL_PROC)
    })

    // ---------------------------------------------------------------- Deep Learning

    const dropArchetypeMark = () => {
      if (archetype !== undefined) timeline.modifiers.remove(archetype, PEARL_DEEP_LEARNING)
    }
    const endDeepLearning = () => {
      dropArchetypeMark()
      deepLearning = false
      charges = 0
    }
    // After the listener above: the action that spends the last Charge still counts as under Deep Learning.
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && deepLearning && charges <= 0) endDeepLearning()
    })

    // ---------------------------------------------------------------- the extra turn

    const returnLent = () => {
      if (lent === undefined) return
      const { unit, modifiers, punchline } = lent
      lent = undefined
      for (const id of modifiers) timeline.modifiers.remove(unit, id)
      elation.losePunchline(punchline, me)
    }
    const bangerIds = (unit: UnitId) => timeline.modifiers.on(unit).filter((m) => elation.isCertifiedBanger(m)).map((m) => m.id)

    timeline.bus.on('turnStart', (turn: TurnInfo) => {
      // IN-GAME CHECK: an ally's extra turn does not count as its turn beginning (B2).
      if (turn.extra) {
        if (turn.unit !== extraTurnFor) return
        extraTurnFor = undefined
        const factor = e >= 2 ? 2 : 1
        const before = new Set(bangerIds(turn.unit))
        elation.gainCertifiedBanger(turn.unit, EXTRA_TURN_BANGER * factor)
        lent = { unit: turn.unit, modifiers: bangerIds(turn.unit).filter((id) => !before.has(id)), punchline: EXTRA_TURN_PUNCHLINE * factor }
        elation.gainPunchline(lent.punchline, me)
        return
      }
      if (!lv.major(2) || !standing(me) || !battle.isAlly(turn.unit)) return
      if (turn.unit === me) turnBanger = 0
      const gain = Math.min(ALLY_TURN_BANGER, ALLY_TURN_BANGER_MAX - turnBanger)
      if (gain <= 0) return
      turnBanger += gain
      gainBanger(gain)
    })
    timeline.bus.on('turnEnd', (turn: TurnInfo) => {
      if (turn.extra && turn.unit === lent?.unit) returnLent()
    })

    // ---------------------------------------------------------------- B3 and knockdowns

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (kind !== 'ultimate' || actor !== refundFrom) return
      refundFrom = undefined
      if (standing(me)) party.gainEnergy(me, B3_ENERGY, { fixed: true })
    })

    timeline.bus.on('unitDowned', ({ unit }) => {
      timeline.modifiers.remove(unit, PEARL_PROC)
      if (unit === extraTurnFor) extraTurnFor = undefined
      if (unit === lent?.unit) returnLent()
      if (unit === refundFrom) refundFrom = undefined
      if (unit === me) {
        endDeepLearning()
        refundFrom = undefined
        for (const ally of allies()) timeline.modifiers.remove(ally, PEARL_PROC)
      }
      // IN-GAME CHECK: a downed AA leaves her Charges; the hits on its stats stop.
      syncReduction()
    })

    // ---------------------------------------------------------------- what the kernel is told

    const conditionals = () => ({
      deepLearning,
      certifiedBangerStacks: standing(me) ? banger() : 0,
      punchlineStacks: elation.accounted ?? 0,
      traceEffectRes: lv.major(2),
      talentLowHpDmgReduction: false,
      e1ElationShare: e >= 1 && standing(me),
      e2Merrymake: e >= 2 && standing(me),
      e4ElationSkillBoost: e >= 4,
      e6Buffs: e >= 6,
    })
    const enhancedElationHit = () => deepLearning && archetypeIsElation() && banger() > 0

    // ---------------------------------------------------------------- actions

    const basicAttack = () =>
      battle.performAction(me, 'basic', 'basic', () => {
        battle.gainSkillPoints(1)
        party.gainEnergy(me, BASIC_ENERGY)
        battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }] })
      })

    const enhancedBasic = () =>
      battle.performAction(me, 'enhanced_basic', 'basic', () => {
        charges -= 1
        battle.gainSkillPoints(1)
        party.gainEnergy(me, ENHANCED_ENERGY)
        battle.attack({
          attacker: me,
          ability: 'BASIC',
          parts: [
            { shape: 'aoe', scaling: s.enhanced, hit: 0, toughness: TOUGHNESS_ENHANCED },
            ...(enhancedElationHit() ? [{ shape: 'aoe' as const, scaling: s.enhancedElation, hit: 1 }] : []),
          ],
        })
        portraitHits()
        healTeam('BASIC_HEAL')
      })

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () => (charges > 0 ? enhancedBasic() : basicAttack()),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              gainBanger(SKILL_BANGER)
              healTeam('SKILL_HEAL')
            }),
        },
        ultimate: {
          kind: 'ultimate',
          // The script disables it with no other character standing.
          canUse: () => party.get(me).energy >= MAX_ENERGY && battle.members.some((m) => m.key !== me && standing(m.key)),
          use: (target) => {
            if (target === undefined) throw new PolicyError(`${me}'s Ultimate needs a target: the ally that gets Deep Learning (the policy rule's "target")`)
            if (!battle.isCharacter(target) || target === me) throw new PolicyError(`${me}'s Ultimate target "${target}" must be another character of the team`)
            if (!standing(target)) throw new PolicyError(`${me}'s Ultimate target "${target}" is downed`)
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              gainBanger(ULT_BANGER)
              dropArchetypeMark()
              archetype = target
              charges = CHARGES
              deepLearning = true
              timeline.modifiers.apply({ id: PEARL_DEEP_LEARNING, target, source: me })
              const count = elationCount()
              const advance = ADVANCE[count - 1]!
              timeline.advance(target, advance)
              if (e >= 2) {
                for (const other of elation.members()) if (other !== me && other !== target) timeline.advance(other, advance)
              }
              if (count >= EXTRA_TURN_COUNT) {
                extraTurnFor = target
                battle.grantExtraTurn(target)
              }
              // B3: a new Ultimate takes the old one's away, so it never stacks.
              refundFrom = lv.major(3) && battle.member(target).kit.path === 'Elation' ? target : undefined
              party.gainEnergy(me, ULT_ENERGY)
            })
          },
        },
      },

      elationSkill: {
        order: PARTICIPANT_IDS['1503']!,
        use: () =>
          battle.performAction(me, 'elation_skill', 'elationSkill', () => {
            party.gainEnergy(me, ELATION_ENERGY)
            const multiple = s.elationSkill[elationCount() - 1]!
            for (const ally of allies()) {
              timeline.modifiers.remove(ally, PEARL_PROC)
              timeline.modifiers.apply({ id: PEARL_PROC, target: ally, source: me, stacks: multiple })
            }
          }),
      },

      quantities: {
        deep_learning: () => deepLearning,
        charges: () => charges,
        certified_banger: () => banger(),
      },

      attackerState: () => ({
        characterConditionals: {
          ...conditionals(),
          certifiedBanger: enhancedElationHit(),
          lowestHpTargetHeal: false,
          traceDefToElation: lv.major(1),
          traceElationToHealing: lv.major(1),
        },
        extraHits: extraHitsFor(me),
      }),

      teammateState: (attacker) => ({
        characterConditionals: { ...conditionals(), elationSkillProc: false },
        extraHits: extraHitsFor(attacker.key),
      }),

      onBattleStart: ({ techniques }) => {
        // Technique: her Certified Banger. Its Deep Learning is NOT MODELLED (see the header).
        if (techniques) gainBanger(TECHNIQUE_BANGER)
      },
    }
  },
}
