import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Evanescia (1505, Elation, Physical), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1505`), the game's script
 * (`node tools/gamedata/ability-script.mjs 1505`) and Fribbels' conditionals (`conditionals/character/1500/Evanescia.ts`).
 * The text's numbers below are at maximum level without eidolons; E3 and E5 raise the levels.
 *
 * - Energy 480. Basic ATK: 100% ATK, +20 energy, +1 SP, toughness 30. Skill: 300% ATK and 150% on the adjacent, +30 energy, -1 SP,
 *   +10 Punchline (after the damage), toughness 60 / 30. Ultimate: costs 240 energy, +5 energy, 160% ATK on every enemy
 *   (toughness 60) and then 5 bounces of 120% (toughness 15 each). Elation Skill (Participant ID 146): 110% Elation DMG on every
 *   enemy (toughness 60), +5 energy, +5 Certified Banger.
 * - Talent: Elation +20% of CRIT DMG (Fribbels). Energy gained gives as much Certified Banger, and Certified Banger gained gives as
 *   much energy (at most 100 per gain). Neither echoes back. The energy from Certified Banger is scaled by Energy Regeneration
 *   Rate: the script uses `AddValue`, not `FixedAddValue` (IN-GAME CHECK). Every energy gain, whatever it came from, counts
 *   (up to 240 of one gain) toward Master Fox: at 240 it is consumed and a Follow-Up ATK hits every enemy for 100% ATK
 *   (toughness 30) and gives 10 energy. While she holds Certified Banger: the Skill adds 16% Elation DMG on the enemies it hits, the
 *   Ultimate 24% on every enemy and 28% with each bounce (script: one Elation hit per bounce), counting at least 480 Certified
 *   Banger, and Master Fox adds 25% on every enemy.
 * - Energy held at the start of battle becomes Certified Banger (uncapped) and counts toward Master Fox, as the script's
 *   `Avatar_Evanescia_00_PassiveSkill01` does. At 50% energy she therefore opens with a Follow-Up (IN-GAME CHECK).
 * - Traces: B1 CRIT Rate +30% (Fribbels); the Ultimate bounces 1 / 2 / 4 more times with 3+ / 2 / 1 enemies; when a teammate with a
 *   Participant ID below hers gains Certified Banger she gains 50% of it. B2: Master Fox's attack first makes every enemy take 12%
 *   more DMG for 3 turns (script: applied before the damage, so that attack has it). B3: when a teammate's Certified Banger runs
 *   out she gains 50% of it.
 * - E1: RES PEN +20% (Fribbels); after Master Fox she uses her Elation Skill once; her Elation Skill gives 10 more Certified
 *   Banger. E2: CRIT DMG +36% (Fribbels); after the B1 / B3 gain she gains another 50% / 100% of it. E4: ignores 15% DEF
 *   (Fribbels). E6: her Certified Banger lasts 1 turn longer, Elation DMG merrymakes (Fribbels), and the 1st, 5th, 9th, ...
 *   Ultimate gives 120 fixed energy.
 * - Faces of Elation ★ Pages to Petals (only while the path is ascended, `Elation.ascension`): energy over 480 is stored, up to 60
 *   (240 at level 2), and given back after the Ultimate as fixed energy that gives no Certified Banger; every 480 Certified Banger
 *   she gains raises the next Ultimate's multiples, ATK and Talent Elation, by 75% (150%), not stacking. The DEF ignore (10% / 24%)
 *   is Fribbels', read from Aeon ★ Aha's own conditional, so this kit does not add it.
 * - Participant IDs are not in the pinned tables: 146 and the teammates' come from
 *   https://bittopup.com/article/evanescia-team-aha-teammates-that-feed-her. A teammate counts for B1 when its kit's
 *   `ElationSkill.order` is below 146, so every Elation kit must use the real ID as its order.
 *
 * Readings not settled (IN-GAME CHECK): the E1 Elation Skill takes the team's Punchline into account, as Fribbels does (it could be
 * her Certified Banger); energy from the Skill and Ultimate is gained before their damage.
 *
 * NOT MODELLED:
 * - The teammate keeps the Certified Banger B1 converts. The script also lowers the teammate's gain by the same 50% (a negative
 *   value in its before-gain listener), which the Elation module has no way to express: teammates are overstated.
 * - The Technique's 100% ATK hit and its toughness (technique damage stays out). Its 20 Certified Banger is given.
 * - Overflow stored under the Innate Trace is dropped when the ascension ends (IN-GAME CHECK).
 */

const PARTICIPANT_ID = 146
const MAX_ENERGY = 480
const ULT_COST = 240
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const ELATION_ENERGY = 5
const SKILL_PUNCHLINE = 10
const FOX_THRESHOLD = 240
const FOX_ENERGY = 10
const BANGER_TO_ENERGY_CAP = 100
const TECHNIQUE_BANGER = 20
const ELATION_BANGER = 5
const E1_BANGER = 10
const E6_ENERGY = 120
const E6_EVERY = 4
const VULN_TURNS = 3
const CONVERT = 0.5
const E2_REVELS = 0.5
const E2_BLOOMS = 1
const B1_CRIT_RATE = 0.3
const BOUNCES = 5
const PARTY_TRICK_STEP = 480
/** Innate Trace by level: what overflow energy it stores, and how much it raises the boosted Ultimate. */
const INNATE = { 1: { overflow: 60, boost: 0.75 }, 2: { overflow: 240, boost: 1.5 } } as const

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_BOUNCE = 15
const TOUGHNESS_FOX = 30
const TOUGHNESS_ELATION = 60

const EPSILON = 1e-9
/** The Elation module's Certified Banger modifiers (src/battle/elation.ts). It announces gains only, so their end is read here. */
export const BANGER_PREFIX = 'elation.certified_banger#'
export const VULNERABILITY = 'evanescia.master_fox_vulnerability'

/** Ability multiples by eidolon, at the maximum trace level. */
export function evanesciaScalings(eidolon: number) {
  const e3 = eidolon >= 3
  const e5 = eidolon >= 5
  return {
    basic: e3 ? 1.1 : 1.0,
    skill: e5 ? 3.3 : 3.0,
    skillAdjacent: e5 ? 1.65 : 1.5,
    skillElation: e5 ? 0.176 : 0.16,
    ult: e3 ? 1.76 : 1.6,
    bounce: e3 ? 1.296 : 1.2,
    ultElation: e5 ? 0.264 : 0.24,
    bounceElation: e5 ? 0.308 : 0.28,
    fox: e5 ? 1.1 : 1.0,
    foxElation: e5 ? 0.275 : 0.25,
    elation: e5 ? 1.21 : e3 ? 1.155 : 1.1,
  }
}

/** Trace B1's extra bounces for the number of enemies on the field. */
export const extraBounces = (enemies: number): number => (enemies >= 3 ? 1 : enemies === 2 ? 2 : 4)

export const Evanescia: Kit = {
  characterId: '1505',
  path: 'Elation',
  element: 'Physical',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'elation'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party, elation } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const max = evanesciaScalings(e)
    const s = {
      basic: max.basic * lv.ratio('basic', '150501', 0),
      skill: max.skill * lv.ratio('skill', '150502', 1),
      skillAdjacent: max.skillAdjacent * lv.ratio('skill', '150502', 2),
      skillElation: max.skillElation * lv.ratio('talent', '150504', 6),
      ult: max.ult * lv.ratio('ult', '150503', 0),
      bounce: max.bounce * lv.ratio('ult', '150503', 2),
      ultElation: max.ultElation * lv.ratio('talent', '150504', 5),
      bounceElation: max.bounceElation * lv.ratio('talent', '150504', 7),
      fox: max.fox * lv.ratio('talent', '150504', 0),
      foxElation: max.foxElation * lv.ratio('talent', '150504', 1),
      elation: max.elation * lv.ratio('elation', '150520', 1),
    }

    const startEnergy = party.get(me).energy
    /** Energy counted toward Master Fox. */
    let accumulated = 0
    /** Set while a gain is the echo of the other resource, so that it does not echo back. */
    let fromBanger = false
    let fromEnergy = false
    let overflow = 0
    let partyTrick = 0
    let boostReady = false
    let boostActive = false
    let ultimates = 0
    /** E6: Ultimates to go until the next refund. */
    let refundIn = 1
    let depth = 0
    let running = false
    let flushing = false
    let extending = false

    const downed = () => party.get(me).downed
    const banger = () => elation.certifiedBanger(me)
    const gainBanger = (points: number) => {
      if (points > 0 && !downed()) elation.gainCertifiedBanger(me, points)
    }

    // ---------------------------------------------------------------- Talent: energy and Certified Banger

    timeline.bus.on('energyGained', ({ unit, amount }) => {
      if (unit !== me) return
      accumulated += Math.min(FOX_THRESHOLD, amount)
      if (fromBanger) return
      const outer = fromEnergy
      fromEnergy = true
      try {
        gainBanger(amount)
      } finally {
        fromEnergy = outer
      }
    })

    timeline.bus.on('certifiedBangerGained', ({ unit, points }) => {
      if (unit !== me) {
        // Watch All Revels. The order is the Participant ID.
        const order = battle.isCharacter(unit) ? battle.member(unit).instance.elationSkill?.order : undefined
        if (!lv.major(1) || order === undefined || !(order < PARTICIPANT_ID)) return
        gainBanger(points * CONVERT)
        if (e >= 2) gainBanger(points * CONVERT * E2_REVELS)
        return
      }
      if (elation.ascension !== undefined) {
        partyTrick += points
        if (partyTrick >= PARTY_TRICK_STEP - EPSILON) {
          partyTrick = Math.max(0, partyTrick % PARTY_TRICK_STEP)
          boostReady = true
        }
      }
      if (fromEnergy) return
      const outer = fromBanger
      fromBanger = true
      try {
        party.gainEnergy(me, Math.min(points, BANGER_TO_ENERGY_CAP))
      } finally {
        fromBanger = outer
      }
    })

    // E6: her Certified Banger lasts a turn longer, whoever gave it (the battle start and Aha Instants included).
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (e < 6 || extending || modifier.target !== me || !modifier.id.startsWith(BANGER_PREFIX) || !modifier.duration) return
      extending = true
      try {
        timeline.modifiers.apply({
          id: modifier.id,
          target: me,
          source: modifier.source,
          stacks: modifier.stacks,
          duration: { ...modifier.duration, turns: modifier.duration.turns + 1 },
        })
      } finally {
        extending = false
      }
    })

    // Best All Blooms.
    timeline.bus.on('modifierRemoved', ({ modifier, reason }) => {
      if (!lv.major(3) || reason === 'unitRemoved' || !modifier.id.startsWith(BANGER_PREFIX)) return
      if (modifier.target === me || !battle.isCharacter(modifier.target)) return
      gainBanger(modifier.stacks * CONVERT)
      if (e >= 2) gainBanger(modifier.stacks * CONVERT * E2_BLOOMS)
      flush()
    })

    // ---------------------------------------------------------------- Faces of Elation ★ Pages to Petals

    timeline.bus.on('energyOverflowed', ({ unit, amount }) => {
      const level = elation.ascension?.level
      if (unit !== me || level === undefined) return
      overflow = Math.min(INNATE[level].overflow, overflow + amount)
    })

    timeline.bus.on('ascensionChanged', ({ level }) => {
      if (level !== 0) return
      overflow = 0
      partyTrick = 0
      boostReady = false
    })

    // ---------------------------------------------------------------- attacks

    const attack = (ability: string, parts: HitPart[]) => battle.attack({ attacker: me, ability, parts })

    const elationSkill = () => {
      battle.performAction(me, 'elation_skill', 'elationSkill', () => {
        party.gainEnergy(me, ELATION_ENERGY)
        attack('ELATION_SKILL', [{ shape: 'aoe', scaling: s.elation, hit: 0, toughness: TOUGHNESS_ELATION }])
        gainBanger(ELATION_BANGER)
        if (e >= 1) gainBanger(E1_BANGER)
      })
    }

    const masterFox = () => {
      accumulated -= FOX_THRESHOLD
      battle.performAction(me, 'master_fox', 'followUp', () => {
        if (lv.major(2)) {
          for (const enemy of battle.enemies.ids) {
            battle.applyDebuff({ id: VULNERABILITY, target: enemy, source: me, duration: { turns: VULN_TURNS, tick: 'turnEnd' } })
          }
        }
        const parts: HitPart[] = [{ shape: 'aoe', scaling: s.fox, hit: 0, toughness: TOUGHNESS_FOX }]
        if (banger() > 0) parts.push({ shape: 'aoe', scaling: s.foxElation, hit: 1 })
        attack('UNIQUE', parts)
        party.gainEnergy(me, FOX_ENERGY)
      })
      // IN-GAME CHECK: the Punchline this Elation Skill takes into account.
      if (e >= 1 && !downed()) elation.useElationSkill(me, elation.punchline)
    }

    /** Master Fox is inserted: after the action that filled the count, not inside it. */
    const flush = () => {
      if (!running || flushing || depth > 0) return
      flushing = true
      try {
        for (let n = 0; accumulated >= FOX_THRESHOLD - EPSILON && !downed(); n++) {
          if (n >= 50) throw new Error(`${me}: Master Fox attacked 50 times in a row`)
          masterFox()
        }
      } finally {
        flushing = false
      }
    }

    timeline.bus.on('actionStarted', () => { depth++ })
    timeline.bus.on('actionUsed', () => { depth-- }, { priority: 10 })
    timeline.bus.on('actionUsed', () => flush(), { priority: -10 })
    timeline.bus.on('turnStart', () => flush())
    timeline.bus.on('turnEnd', () => flush())
    timeline.bus.on('ahaInstantEnd', () => flush())

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              attack('BASIC', [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }])
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              const parts: HitPart[] = [{
                shape: 'blast', scaling: s.skill, adjacent: s.skillAdjacent, hit: 0,
                toughness: TOUGHNESS_SKILL, adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
              }]
              if (banger() > 0) parts.push({ shape: 'blast', scaling: s.skillElation, adjacent: s.skillElation, hit: 1 })
              attack('SKILL', parts)
              elation.gainPunchline(SKILL_PUNCHLINE, me)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= ULT_COST,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, party.get(me).energy - ULT_COST)
              ultimates++
              const level = elation.ascension?.level
              boostActive = boostReady && level !== undefined
              const m = boostActive ? 1 + INNATE[level!].boost : 1
              if (boostActive) boostReady = false
              try {
                party.gainEnergy(me, ULT_ENERGY)
                const hits = BOUNCES + (lv.major(1) ? extraBounces(battle.enemies.ids.length) : 0)
                const parts: HitPart[] = [
                  { shape: 'aoe', scaling: s.ult * m, hit: 0, toughness: TOUGHNESS_ULT },
                  { shape: 'bounce', scaling: s.bounce * m, hits, hit: 0, toughness: TOUGHNESS_BOUNCE },
                ]
                if (banger() > 0) {
                  parts.push(
                    { shape: 'aoe', scaling: s.ultElation * m, hit: 1 },
                    { shape: 'bounce', scaling: s.bounceElation * m, hits, hit: 1 },
                  )
                }
                attack('ULT', parts)
              } finally {
                boostActive = false
              }
              // After the Ultimate: the stored overflow comes back, with no Certified Banger.
              if (overflow > 0) {
                const stored = overflow
                overflow = 0
                const outer = fromBanger
                fromBanger = true
                try {
                  party.gainEnergy(me, stored, { fixed: true })
                } finally {
                  fromBanger = outer
                }
              }
              if (e >= 6) {
                refundIn--
                if (refundIn <= 0) {
                  refundIn = E6_EVERY
                  party.gainEnergy(me, E6_ENERGY, { fixed: true })
                }
              }
            }),
        },
      },

      elationSkill: { order: PARTICIPANT_ID, use: elationSkill },

      quantities: {
        certified_banger: banger,
        master_fox_energy: () => accumulated,
        ultimates: () => ultimates,
        overflow_energy: () => overflow,
        ultimate_boost: () => boostReady,
      },

      attackerState: (enemy: UnitId) => {
        const points = banger()
        return {
          characterConditionals: {
            certifiedBanger: points > 0,
            certifiedBangerStacks: points,
            // Only an Elation Skill's hit reads it.
            punchlineStacks: elation.accounted ?? 0,
            masterFoxVuln: timeline.modifiers.has(enemy, VULNERABILITY),
            ascensionUltActive: boostActive,
          },
          // Fribbels always adds Trace B1's CRIT Rate.
          ...(!lv.major(1) && { injectedBuffs: [{ stat: 'CRIT_RATE' as const, value: -B1_CRIT_RATE, target: 'self' as const, label: 'evanescia: trace B1 locked' }] }),
        }
      },

      teammateState: (_attacker, enemy) => ({
        characterConditionals: { masterFoxVuln: timeline.modifiers.has(enemy, VULNERABILITY) },
      }),

      onBattleStart: ({ techniques }) => {
        // The energy she enters with, as Certified Banger.
        if (startEnergy > 0) {
          accumulated += Math.min(FOX_THRESHOLD, startEnergy)
          fromEnergy = true
          try {
            gainBanger(startEnergy)
          } finally {
            fromEnergy = false
          }
        }
        if (techniques) gainBanger(TECHNIQUE_BANGER)
        running = true
      },
    }
  },
}
