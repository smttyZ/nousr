import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'
import { highestBreakEffectTeammate, isWeaknessImplant } from './weaknessImplants'

/**
 * The Dahlia (1321), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1321`), the ability script
 * (`ability-script.mjs 1321`, Constance) and Fribbels' `conditionals/character/1300/TheDahlia.ts`. Nihility, Fire, 130 energy.
 * Values are E0 (E3 / E5 in brackets).
 *
 * - Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: deploys the Zone, THEN a blast of 160% (176%), +30 energy, -1 SP.
 *   Ultimate (130, then +5): Wilt on every enemy, THEN 300% (324%) split evenly over the enemies.
 * - Zone: 3 turns, counted down at the start of her turns. All allies' Weakness Break Efficiency +50% (Fribbels), and toughness
 *   taken from an enemy that is not broken also converts into Super Break DMG.
 * - Wilt: 4 of the enemy's turns, DEF -18% (20%), and a Weakness of every Dance Partner's type.
 * - Talent: +35 energy at battle start. She and one teammate are Dance Partners: the script takes the teammate that triggered
 *   combat, else the one with the highest Break Effect. A battle here has no trigger, so it is the highest Break Effect; a
 *   replacement is chosen when the partner is knocked down. A Dance Partner's attack deals 60% (66%) Super Break DMG.
 *   After the OTHER partner attacks, her Follow-Up ATK: 5 hits of 30% (33%) on random enemies, 9 toughness each, +2 energy each
 *   (the script gives each hit its full energy), and after each hit 200% (220%) Super Break DMG on the toughness it took. Both
 *   Super Breaks count for the Follow-Up (the script runs the per-hit one and the after-attack one).
 *   "Once per turn" is read from the script: the cooldown is removed at the end of HER turn (OnPhase2), not of any turn.
 * - B1: the other characters get +24% of her Break Effect + 50%, for 1 turn at battle start and for 3 turns again when a teammate
 *   heals or shields her, at most once per turn (the cooldown ends at any turn's end). The value is taken when applied.
 * - B2: a Follow-Up ATK recovers 1 Skill Point, every 2nd use counting (the 1st, 3rd, ...).
 * - B3: whoever implants a Weakness gets SPD +30% for 2 turns (script: the implanter). A Fire character who implants one with an
 *   attack then deals 20 fixed toughness (internal units, the script's StanceValue, not raised by Break Efficiency) to the
 *   implanted enemies, and gains 10% of max energy, but not past 50% of it.
 * - E1: every character gets the talent's Super Break, a Dance Partner +40 points more (Fribbels, additive). After a partner's
 *   attack, 25% of max toughness (10 to 300) comes off each enemy hit, whatever its weaknesses, once per enemy per battle (used
 *   up on a broken enemy too: the script's cooldown does not ask).
 * - E2: All-Type RES -20% while she is up, and Wilt on every enemy for 3 turns at battle start.
 * - E4: 5 more hits per Follow-Up, and every enemy takes +12% DMG for 2 turns, before the hits.
 * - E6: partners' Break Effect +150% (Fribbels); a Follow-Up advances both partners by 20%.
 * - Technique: the Zone at battle start.
 *
 * Countdowns: the Zone at her turn start (text); Wilt and E4 at the enemy's turn end; B1 and B3 at the holder's turn end, the
 * turn they were given in not counted. The script names no phase for the last four.
 *
 * Fribbels: its Super Break switch (`superBreakDmg`) stays off (the battle deals Super Break) and so does its guessed B1
 * (`beConversion`); B1 is injected with her live Break Effect.
 *
 * NOT MODELLED:
 * - Weaknesses per enemy: with a weakness list lacking a Dance Partner's element, the Ultimate (and E2 at battle start) stops
 *   with an error. With "all", or a list holding both partners' elements, the implant changes no toughness.
 * - A Dance Partner's memosprite is not a Dance Partner (the script gives it no such modifier), so it neither converts nor
 *   triggers the Follow-Up. Fribbels would give it the Super Break.
 * - The Technique's Super Break on the attack that starts the combat (no attack is simulated there).
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const FUA_HIT_ENERGY = 2
const BATTLE_START_ENERGY = 35

/** Internal units (the kit text's "toughness a/b/c"). */
const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 30
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60
const TOUGHNESS_FUA_HIT = 9

const ZONE_TURNS = 3
const WILT_TURNS = 4
const E2_WILT_TURNS = 3
const FUA_HITS = 5
const E4_EXTRA_HITS = 5
const E4_TURNS = 2
const BE_SHARE = 0.24
const BE_FLAT = 0.5
const BE_START_TURNS = 1
const BE_HEAL_TURNS = 3
const SPD_BONUS = 0.3
const SPD_TURNS = 2
const IMPLANT_TOUGHNESS = 20
const IMPLANT_ENERGY_SHARE = 0.1
const IMPLANT_ENERGY_CAP = 0.5
const E1_SUPER_BREAK_BONUS = 0.4
const E1_TOUGHNESS_SHARE = 0.25
const E1_TOUGHNESS_MIN = 10
const E1_TOUGHNESS_MAX = 300
const E6_ADVANCE = 0.2

export const ZONE = 'theDahlia.zone'
export const WILT = 'theDahlia.wilt'
export const E4_VULNERABILITY = 'theDahlia.e4_vulnerability'
export const BREAK_EFFECT_BUFF = 'theDahlia.break_effect'
export const SPD_BUFF = 'theDahlia.spd'

export function theDahliaScalings(eidolon: number) {
  return {
    basic: eidolon >= 3 ? 1.1 : 1.0,
    skill: eidolon >= 5 ? 1.76 : 1.6,
    ult: eidolon >= 3 ? 3.24 : 3.0,
    defDown: eidolon >= 3 ? 0.2 : 0.18,
    fua: eidolon >= 5 ? 0.33 : 0.3,
    fuaSuperBreak: eidolon >= 5 ? 2.2 : 2.0,
    dancerSuperBreak: eidolon >= 5 ? 0.66 : 0.6,
  }
}

export const TheDahlia: Kit = {
  characterId: '1321',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers, bus } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = theDahliaScalings(e)
    const s = {
      ...base,
      basic: base.basic * lv.ratio('basic', '132101', 0),
      skill: base.skill * lv.ratio('skill', '132102', 0),
      ult: base.ult * lv.ratio('ult', '132103', 0),
      fua: base.fua * lv.ratio('talent', '132104', 0),
      fuaSuperBreak: base.fuaSuperBreak * lv.ratio('talent', '132104', 2),
      dancerSuperBreak: base.dancerSuperBreak * lv.ratio('talent', '132104', 4),
    }
    // Fribbels applies the Wilt's DEF reduction at the maximum level (K15a).
    const defDownDelta = lv.delta('ult', '132103', 2)

    const id = {
      zone: `${ZONE}:${me}`,
      wilt: `${WILT}:${me}`,
      e4: `${E4_VULNERABILITY}:${me}`,
      be: `${BREAK_EFFECT_BUFF}:${me}`,
      spd: `${SPD_BUFF}:${me}`,
    }

    /** The other Dance Partner (she is always one). Chosen at battle start. */
    let partner: string | undefined
    let followUpReady = true
    let followUps = 0
    let healCooldown = false
    /** B1's Break Effect as it was given to each ally. */
    const breakEffect = new Map<string, number>()
    const e1Used = new Set<UnitId>()
    /** Per Fire implanter, the enemies it implanted since its last action ended. */
    const implanted = new Map<string, Set<UnitId>>()
    /** True while a fixed toughness reduction resolves: it is not an attack, so it makes no Super Break DMG. */
    let fixedReduction = false
    /** One entry per action in progress: whether it is a summon's (Lightning-Lord is not a character). */
    const summonActions: boolean[] = []

    const alive = () => !party.get(me).downed
    const zoneUp = () => modifiers.has(me, id.zone)
    const isDancer = (key: string) => alive() && (key === me || key === partner)
    const has = (unit: UnitId, modifier: string) => certain(battle.presence(unit, modifier))

    // ---------------------------------------------------------------- Super Break

    battle.superBreak.countUnbroken(`theDahlia.zone:${me}`, () => zoneUp())
    battle.superBreak.grant(`theDahlia.talent:${me}`, (hit) => {
      if (fixedReduction || !alive() || hit.actor !== hit.attacker || summonActions.at(-1) === true) return 0
      if (isDancer(hit.attacker)) return s.dancerSuperBreak + (e >= 1 ? E1_SUPER_BREAK_BONUS : 0)
      return e >= 1 ? s.dancerSuperBreak : 0
    })

    // ---------------------------------------------------------------- weaknesses

    const requireWeaknesses = () => {
      const { weaknesses } = battle
      if (weaknesses === 'all') return
      const missing = battle.members.filter((m) => isDancer(m.key) && !weaknesses.includes(m.kit.element)).map((m) => m.kit.element)
      if (missing.length > 0) {
        throw new Error(
          `NOT MODELLED: The Dahlia's Wilt implants her Dance Partners' Weakness Types, and the scenario's weaknesses ` +
            `(${weaknesses.join(', ') || 'none'}) lack ${[...new Set(missing)].join(', ')}. The battle has no per-enemy weaknesses. ` +
            'Use weaknesses "all", or a list holding both partners\' elements.',
        )
      }
    }

    const wilt = (enemy: UnitId, turns: number) => {
      battle.applyDebuff({ id: id.wilt, target: enemy, source: me, duration: { turns, tick: 'turnEnd' } })
    }

    // B3: the implanter gets SPD; a Fire implanter's enemies are kept for after its attack.
    bus.on('modifierApplied', ({ modifier }) => {
      if (!lv.major(3) || !alive() || !isWeaknessImplant(modifier.id) || !battle.isCharacter(modifier.source)) return
      modifiers.apply({
        id: id.spd,
        target: modifier.source,
        source: me,
        spdPct: SPD_BONUS,
        duration: { turns: SPD_TURNS, tick: 'turnEnd' },
      })
      if (battle.member(modifier.source).kit.element !== 'Fire' || battle.actionSerialInProgress === undefined) return
      const enemies = implanted.get(modifier.source) ?? new Set<UnitId>()
      enemies.add(modifier.target)
      implanted.set(modifier.source, enemies)
    })

    /** Takes a fixed amount of toughness off the enemies that still have some, as `attacker`: no damage and no Super Break. */
    const reduceToughness = (
      attacker: string,
      enemies: readonly UnitId[],
      amount: (enemy: UnitId) => number,
      ignoresWeakness: boolean,
      name: string,
    ) => {
      const targets = enemies.filter((enemy) => !battle.enemies.isBroken(enemy))
      if (targets.length === 0) return
      // The battle raises a part's toughness by Weakness Break Efficiency, which a fixed amount does not take.
      const efficiency = 1 + (battle.combatStats(attacker).breakEfficiency ?? 0)
      fixedReduction = true
      try {
        battle.performAction(attacker, name, 'trigger', () => {
          battle.attack({
            attacker,
            ability: 'TOUGHNESS',
            parts: targets.map((target) => ({
              shape: 'single' as const,
              target,
              scaling: 0,
              hit: 0,
              toughness: amount(target) / efficiency,
              ignoresWeakness,
            })),
          })
        })
      } finally {
        fixedReduction = false
      }
    }

    // ---------------------------------------------------------------- Break Effect (B1)

    const giveBreakEffect = (turns: number) => {
      if (!lv.major(1) || !alive()) return
      const value = BE_SHARE * battle.combatStats(me).BE + BE_FLAT
      for (const { key } of battle.members) {
        if (key === me || party.get(key).downed) continue
        breakEffect.set(key, value)
        modifiers.apply({ id: id.be, target: key, source: me, duration: { turns, tick: 'turnEnd' } })
      }
    }

    const supported = (unit: UnitId, source: UnitId) => {
      const by = battle.ownerOf(source)
      if (unit !== me || by === undefined || by === me || healCooldown) return
      healCooldown = true
      giveBreakEffect(BE_HEAL_TURNS)
    }
    bus.on('healed', ({ unit, source }) => supported(unit, source))
    bus.on('shieldGranted', ({ unit, source }) => supported(unit, source))

    // ---------------------------------------------------------------- the Follow-Up ATK

    const followUp = () =>
      battle.performAction(me, 'follow_up', 'followUp', () => {
        followUpReady = false
        followUps += 1
        if (e >= 4) {
          for (const enemy of battle.enemies.ids) {
            battle.applyDebuff({ id: id.e4, target: enemy, source: me, duration: { turns: E4_TURNS, tick: 'turnEnd' } })
          }
        }
        if (lv.major(2) && followUps % 2 === 1) battle.gainSkillPoints(1)
        if (e >= 6) {
          for (const key of [me, partner]) if (key !== undefined) timeline.advance(key, E6_ADVANCE)
        }
        const hits = FUA_HITS + (e >= 4 ? E4_EXTRA_HITS : 0)
        for (let i = 0; i < hits; i++) {
          party.gainEnergy(me, FUA_HIT_ENERGY)
          const parts = [{ shape: 'bounce' as const, scaling: s.fua, hits: 1, hit: 0, toughness: TOUGHNESS_FUA_HIT }]
          let broken: Record<UnitId, number> = {}
          const off = bus.on('attackResolved', (attack) => {
            if (attack.parts === parts) broken = attack.brokenToughness ?? {}
          })
          try {
            battle.attack({ attacker: me, ability: 'FUA', parts })
          } finally {
            off()
          }
          for (const [enemy, amount] of Object.entries(broken)) {
            battle.superBreak.deal({ attacker: me, enemy }, s.fuaSuperBreak, amount)
          }
        }
      })

    // ---------------------------------------------------------------- after an action

    bus.on('actionStarted', ({ actor, summon }) => {
      summonActions.push(summon !== undefined)
      implanted.delete(actor)
    })
    // Ahead of every other listener, so that an action a listener performs sees the right top of the stack.
    bus.on('actionUsed', () => void summonActions.pop(), { priority: 1000 })

    /** A character's own attack: not a memosprite's, a summon's or a trigger. */
    const isAttack = (action: EngineEvents['actionUsed']) =>
      action.kind !== 'trigger' && action.summon === undefined && battle.isCharacter(action.actor) && action.enemiesHit.length > 0

    bus.on('actionUsed', (action) => {
      if (!isAttack(action)) return
      const { actor, enemiesHit } = action
      const targets = implanted.get(actor)
      implanted.delete(actor)
      const fromPartner = actor === partner

      if (e >= 1 && isDancer(actor)) {
        const fresh = enemiesHit.filter((enemy) => !e1Used.has(enemy))
        for (const enemy of fresh) e1Used.add(enemy)
        const amount = (enemy: UnitId) =>
          Math.min(E1_TOUGHNESS_MAX, Math.max(E1_TOUGHNESS_MIN, E1_TOUGHNESS_SHARE * battle.enemies.maxToughness(enemy)))
        reduceToughness(actor, fresh, amount, true, 'e1_toughness')
      }

      if (targets !== undefined && alive()) {
        reduceToughness(actor, enemiesHit.filter((enemy) => targets.has(enemy)), () => IMPLANT_TOUGHNESS, false, 'implant_toughness')
        const { maxEnergy, energy } = party.get(actor)
        const amount = Math.max(0, Math.min(IMPLANT_ENERGY_SHARE * maxEnergy, IMPLANT_ENERGY_CAP * maxEnergy - energy))
        party.gainEnergy(actor, amount, { fixed: true })
      }

      if (fromPartner && alive() && followUpReady) followUp()
    })

    // ---------------------------------------------------------------- turns and knockdowns

    bus.on('turnEnd', (turn) => {
      healCooldown = false
      if (turn.unit === me) followUpReady = true
    })

    bus.on('unitDowned', ({ unit }) => {
      // Her Zone goes with her: the battle takes a downed unit's modifiers off.
      if (unit === me) {
        partner = undefined
      } else if (unit === partner) {
        partner = highestBreakEffectTeammate(battle, me)
      }
    })

    // ---------------------------------------------------------------- the kit

    const deployZone = () => {
      modifiers.apply({ id: id.zone, target: me, source: me, duration: { turns: ZONE_TURNS, tick: 'turnStart' } })
    }

    /** Fribbels' switches that depend on the enemy being priced, for her damage and her teammates' alike. */
    const shared = (enemy: UnitId) => ({
      zoneActive: zoneUp(),
      ultDefPen: has(enemy, id.wilt),
      superBreakDmg: false,
      e1Buffs: false,
      e2ResPen: e >= 2 && alive(),
      e4Vuln: has(enemy, id.e4),
      e6BeBuff: e >= 6,
    })
    const defDownBuffs = (enemy: UnitId): InjectedBuff[] =>
      has(enemy, id.wilt) ? levelBuff('DEF_PEN', defDownDelta, 'team', 'The Dahlia Wilt DEF') : []

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              deployZone()
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skill,
                  adjacent: s.skill,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              requireWeaknesses()
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              for (const enemy of battle.enemies.ids) wilt(enemy, WILT_TURNS)
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: s.ult / battle.enemies.ids.length, hit: 0, toughness: TOUGHNESS_ULT }],
              })
            }),
        },
      },

      quantities: {
        zone: () => zoneUp(),
        zone_turns_left: () => modifiers.get(me, id.zone)?.turnsLeft ?? 0,
        follow_up_ready: () => followUpReady,
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          ...shared(enemy),
          dancePartner: alive(),
          spdBuff: modifiers.has(me, id.spd),
        },
        injectedBuffs: defDownBuffs(enemy),
      }),

      teammateState: (attacker, enemy) => {
        const who = attacker.key
        const be = modifiers.has(who, id.be) ? breakEffect.get(who)! : 0
        const injected: InjectedBuff[] = [...defDownBuffs(enemy)]
        if (be > 0) {
          injected.push(
            { stat: 'BREAK_EFFECT', value: be, target: 'team', label: 'The Dahlia Yet Another Funeral' },
            { stat: 'UNCONVERTIBLE_BREAK_EFFECT', value: be, target: 'team', label: 'The Dahlia Yet Another Funeral' },
          )
        }
        return {
          characterConditionals: {
            ...shared(enemy),
            dancePartner: isDancer(who),
            beConversion: false,
            spdBuff: modifiers.has(who, id.spd),
          },
          injectedBuffs: injected,
        }
      },

      onBattleStart: ({ techniques }) => {
        party.gainEnergy(me, BATTLE_START_ENERGY)
        partner = highestBreakEffectTeammate(battle, me)
        giveBreakEffect(BE_START_TURNS)
        if (e >= 2) {
          requireWeaknesses()
          for (const enemy of battle.enemies.ids) wilt(enemy, E2_WILT_TURNS)
        }
        if (techniques) deployZone()
      },
    }
  },
}
