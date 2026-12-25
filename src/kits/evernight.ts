import { CYRENE_KERNEL_ID } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance, TeammateState } from './kit'

/**
 * Evernight (1413), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1413`), the ability scripts (game data fe15a954:
 * `Avatar_Evernight_00_Ability.json`, `Servant_EvernightServant_00_Ability.json`, `Avatar_Evernight_00_Config.json`) and Fribbels'
 * `Evernight.ts`. Remembrance, Ice, 240 energy. Max levels by eidolon: Basic ATK Lv7, Skill Lv12 and Memosprite Talent Lv7 from E3;
 * Ultimate and Talent Lv12 and Memosprite Skill Lv7 from E5.
 *
 * Abilities
 * - Basic ATK: 50% of her Max HP (E3: 55%) to one enemy, +20 energy, +1 Skill Point, toughness 30.
 * - Skill: NO Skill Point (the skill's game data has no `BPNeed`, unlike a normal Skill's 1). Consumes 10% of her current HP, summons
 *   Evey (or, if Evey is on the field, restores 50% of Evey's Max HP), +2 Memoria (+12 more in Darkest Riddle), and for 2 turns gives
 *   every ally memosprite CRIT DMG equal to 24% (26.4%) of her CRIT DMG. Counted down at the start of her turns. +30 energy. The
 *   hidden skill 141309 the game swaps in once Evey exists carries other numbers (40%), but the character config reads every value
 *   from skill 141302, so its numbers are never used.
 * - Ultimate (240 energy): summons Evey, who deals 200% (220%) of Evey's Max HP to all enemies (toughness 90); Darkest Riddle: all
 *   enemies take +30% (33%), she and Evey deal +60% (66%), 2 Charge (E2: 4). +5 energy.
 * - Talent: Evey is summoned on entering combat (SPD 160, Max HP 50% of hers, aggro 125). Each HP loss of Evernight or Evey: both get
 *   CRIT DMG +60% (66%) for 2 turns and she gains 2 Memoria. At 16 Memoria Evey acts at once (again only after Evey used Dew).
 * - Evey's Memosprite Skill: 50% (55%) of Evey's Max HP, +10% (11%) per 4 Memoria, one enemy, then +1 Memoria; +20 energy, toughness 30.
 *   At 16 Memoria she uses "Dream, Dissolving, as Dew" instead: per Memoria 12% (13.2%) to the primary target and 6% (6.6%) to every
 *   other enemy, toughness 90 / 60, +10 energy; consumes all Memoria and Evey's HP, Evey leaves.
 * - Evey's talents: while on the field she and Evernight deal +50% (55%); she acts as soon as she is summoned; when she leaves,
 *   Evernight's SPD +10%, +1% per Memoria consumed (max 40) if it was Dew, removed at the start of Evernight's next turn.
 * - Trace B1: CRIT Rate +35% for both. "When using an ability", Evernight and Evey each consume 5% of their own current HP and both get
 *   CRIT DMG +15% for 2 turns; after Dew +1 Skill Point.
 * - Trace B2: combat start +70 energy and 1 Memoria; each ability of hers or of an ally memosprite: +5 energy and +1 Memoria, counted
 *   before the ability (the script listens to `OnListenBeforeSkillUse`).
 * - Trace B3: 1/2/3/4 Remembrance characters: ally memosprites' CRIT DMG +5/15/50/65% while her Skill lasts.
 * - Technique: the Skill's CRIT DMG effect and 1 Memoria at battle start.
 * - E1: ally memosprites deal 150/130/125/120% with 1/2/3/4+ enemies. E2: CRIT DMG +40% for both, every Memoria gain +2 (each gain
 *   event, as the script adds it: the Skill's two gains in Darkest Riddle get it twice), Ultimate +2 more Charge. E4: ally memosprites'
 *   Break Efficiency +25%, Evey's another +25%. E6: team RES PEN +20%; after Dew she gains 30% of the Memoria consumed.
 * - Cyrene's Ode to Time on her (`Battle.cyreneEffect`): Dew +18% (19.8%), +1 Memoria after her Skill and Ultimate, and the Skill's CRIT
 *   DMG share +12% (13.2%) of her CRIT DMG.
 *
 * Pricing. Fribbels' BASIC hit 0, ULT hit 0 (Evey's) and MEMO_SKILL hit 0 (Evey's two skills; the kit asks its own multiple, the
 * kernel prices per 100%). Evernight and Evey each hold their own copies of the two timed CRIT DMG buffs, counted on their own turns,
 * and the one of the unit attacking is priced. Where Fribbels applies something always or at the maximum level that the game limits,
 * the kit injects the difference: Trace B1's 15% when its buff is down; Trace B3 when the Skill buff is down or the trace is locked
 * (Fribbels gates it on nothing); Cyrene's extra share in Fribbels' own-stats conversion when Cyrene is in the team but has not used
 * the Ode on Evernight; and the level differences. Injections on memosprite damage only are filtered by the MEMO damage tag.
 * E4: Fribbels puts the +50% on the Evey entity, but the battle reads Weakness Break Efficiency from the attacker (Evernight), so the
 * kit scales Evey's toughness damage itself.
 *
 * IN-GAME CHECK:
 * - Talent and Trace B1 buff durations: counted at the END of the holder's turns, the turn of application not counted (the script
 *   names no phase for them).
 * - Evey's HP lost by Dew counts as "loses HP": Evernight gets 2 Memoria (E2: 4) after the consumption and the CRIT DMG buff.
 * - E6's refund is not rounded (30% of 17 = 5.1 Memoria; the script rounds in a way that could not be read).
 * - B2 counts a teammate memosprite's Basic, Skill or Ultimate-kind actions, not its follow-ups or triggered effects.
 *
 * Approximations (expected value): an enemy hit gives Memoria weighted by the chance the unit was hit (once per attack), and the
 * buff in full whenever that chance is above 0.
 *
 * NOT MODELLED:
 * - Crowd Control immunity and dispel (no CC on allies in the sim), and Evey's higher aggro beyond its 125.
 * - E4's +25% Break Efficiency for TEAMMATES' memosprites (the battle reads Break Efficiency from the owner).
 * - Evey's Max HP is taken when she is summoned; later changes of Evernight's Max HP do not move it (her damage is priced live).
 */

const EVEY_SPD = 160
/** 125 aggro in the game data, over 25 per point. */
const EVEY_AGGRO = 5
const EVEY_HP_SHARE = 0.5
const ULT_COST = 240
const SKILL_HP_SHARE = 0.1
const TRACE_HP_SHARE = 0.05
const SKILL_HEAL_SHARE = 0.5
const SKILL_TURNS = 2
const TALENT_TURNS = 2
const TRACE_CD_TURNS = 2
const TRACE_CD = 0.15
const THRESHOLD = 16
const SPD_BASE = 0.1
const SPD_PER_MEMORIA = 0.01
const SPD_MEMORIA_CAP = 40
const B3_VALUES = [0.05, 0.15, 0.5, 0.65] as const
const ENERGY_BASIC = 20
const ENERGY_SKILL = 30
const ENERGY_ULT = 5
const ENERGY_MEMO = 20
const ENERGY_DEW = 10
const ENERGY_B2_START = 70
const ENERGY_B2 = 5
const TOUGHNESS_BASIC = 30
const TOUGHNESS_ULT = 90
const TOUGHNESS_MEMO = 30
const TOUGHNESS_DEW = 90
const TOUGHNESS_DEW_OTHER = 60
const EPSILON = 1e-9

export const SKILL_CD_MODIFIER = 'evernight.skill_cd'
export const TALENT_CD_MODIFIER = 'evernight.talent_cd'
export const TRACE_CD_MODIFIER = 'evernight.trace_cd'
export const SPD_MODIFIER = 'evernight.parting_spd'
export const eveyId = (me: string): UnitId => `${me}.evey`

export const Evernight: Kit = {
  characterId: '1413',
  path: 'Remembrance',
  element: 'Ice',
  maxEnergy: ULT_COST,
  abilityVersions: [0],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent', 'memo_skill', 'memo_talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const modifiers = timeline.modifiers
    const me = self.key
    const e = self.eidolon
    const evey = eveyId(me)
    const levels = levelsOf(self)
    const [b1, b2, b3] = [levels.major(1), levels.major(2), levels.major(3)]

    const e3 = e >= 3
    const e5 = e >= 5
    const s = {
      basic: (e3 ? 0.55 : 0.5) * levels.ratio('basic', '141301', 0),
      ult: (e5 ? 2.2 : 2) * levels.ratio('ult', '141303', 0),
      memo: (e5 ? 0.55 : 0.5) * levels.ratio('memo_skill', '1141301', 0),
      memoPer4: (e5 ? 0.11 : 0.1) * levels.ratio('memo_skill', '1141301', 1),
      dew: (e5 ? 0.132 : 0.12) * levels.ratio('memo_skill', '1141307', 0),
      dewOther: (e5 ? 0.066 : 0.06) * levels.ratio('memo_skill', '1141307', 1),
    }
    const delta = {
      skillCd: levels.delta('skill', '141302', 0),
      ultDmg: levels.delta('ult', '141303', 2),
      ultVuln: levels.delta('ult', '141303', 3),
      talentCd: levels.delta('talent', '141304', 1),
      memoDmg: levels.delta('memo_talent', '1141303', 0),
    }

    let memoria = 0
    let charge = 0
    let riddle = false
    let present = false
    /** Whether reaching the threshold may make Evey act at once (again after each Dew). */
    let armed = true
    /** The attack being priced is Evey's (it reads Evey's own buffs). */
    let asEvey = false
    let dewing = false
    /** Memoria the Dew in progress consumed, for the SPD Boost when she leaves. */
    let dewConsumed: number | undefined
    /** Evernight's CRIT DMG and Break Efficiency, read from the kernel between actions (never from a state method). */
    let critDmg = 0
    let breakEff = 0
    let started = false

    const alive = () => !party.get(me).downed
    const holder = (): UnitId => (asEvey ? evey : me)
    const skillUp = () => modifiers.has(me, SKILL_CD_MODIFIER)

    const refresh = () => {
      if (!started || !alive()) return
      const stats = battle.combatStats(me)
      critDmg = stats.CD
      breakEff = stats.breakEfficiency ?? 0
    }

    // ---------------------------------------------------------------- Memoria and the Talent

    const checkThreshold = () => {
      if (!armed || dewing || !present || memoria < THRESHOLD - EPSILON) return
      armed = false
      timeline.advance(evey, 1)
    }

    /** One gain event of `amount` Memoria that happens with probability `chance`. */
    const gain = (amount: number, chance = 1) => {
      memoria += (amount + (e >= 2 ? 2 : 0)) * chance
      checkThreshold()
    }

    /** A CRIT DMG buff both Evernight and Evey get, each counting its own turns. */
    const buffBoth = (id: string, turns: number) => {
      for (const unit of present ? [me, evey] : [me]) {
        modifiers.apply({ id, target: unit, source: me, duration: { turns, tick: 'turnEnd' } })
      }
    }

    const lostHp = (chance: number) => {
      if (!alive()) return
      buffBoth(TALENT_CD_MODIFIER, TALENT_TURNS)
      gain(2, chance)
      refresh()
    }

    const mine = (unit: UnitId) => unit === me || (unit === evey && present)

    timeline.bus.on('hpLost', ({ unit, cause, amount }) => {
      // Enemy hits come through `allyHit`, which says how likely the hit was.
      if (mine(unit) && cause === 'consume' && amount > 0) lostHp(1)
    })

    timeline.bus.on('allyHit', ({ unit, attack, hits }) => {
      if (!mine(unit) || !(hits > 0)) return
      const profileAttack = battle.enemies.profile.attacks.find((a) => a.id === attack)
      if (!profileAttack) throw new Error(`Evernight: no enemy attack "${attack}" in the profile`)
      const chance = profileAttack.target === 'bounce'
        ? 1 - (1 - Math.min(1, hits / profileAttack.hits)) ** profileAttack.hits
        : Math.min(1, hits)
      lostHp(chance)
    })

    // ---------------------------------------------------------------- abilities

    /** An ability's cost in HP: a share of the user's own current HP, never below 1 HP. */
    const consumeShare = (unit: UnitId, share: number) => {
      const hp = party.get(unit).hp
      party.consumeHp(unit, Math.min(share * hp, Math.max(0, hp - 1)), me)
    }

    const traceTwo = () => {
      if (!b2 || !alive()) return
      party.gainEnergy(me, ENERGY_B2)
      gain(1)
    }

    /** What happens as Evernight or Evey uses an ability, before it lands: Trace B1's cost and buff, then Trace B2. */
    const onAbility = (user: UnitId) => {
      if (b1) {
        consumeShare(user, TRACE_HP_SHARE)
        buffBoth(TRACE_CD_MODIFIER, TRACE_CD_TURNS)
      }
      traceTwo()
      refresh()
    }

    // Trace B2 for other members' memosprites.
    timeline.bus.on('actionStarted', ({ owner, kind }) => {
      if (owner !== undefined && owner !== me && kind !== 'followUp' && kind !== 'trigger') traceTwo()
    })
    timeline.bus.on('actionUsed', refresh)
    timeline.bus.on('turnStart', ({ unit }) => {
      // Darkest Riddle ends at the start of her turn once no Charge is left.
      if (unit === me && riddle && charge <= EPSILON) riddle = false
      refresh()
    })
    // Listeners run before the countdown, so the values are read again when a buff on her comes or goes.
    timeline.bus.on('modifierApplied', ({ modifier }) => {
      if (modifier.target === me) refresh()
    })
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.target === me) refresh()
    })

    const applySkillBuff = () => {
      modifiers.apply({ id: SKILL_CD_MODIFIER, target: me, source: me, duration: { turns: SKILL_TURNS, tick: 'turnStart' } })
    }

    // ---------------------------------------------------------------- Evey

    /** Toughness that ends up with E4's +50% once the battle multiplies by (1 + Evernight's Break Efficiency). */
    const eveyToughness = (toughness: number) => (e >= 4 ? (toughness * (1.5 + breakEff)) / (1 + breakEff) : toughness)

    const summon = () => {
      battle.addMemosprite({
        id: evey,
        owner: me,
        name: 'evey',
        maxHp: EVEY_HP_SHARE * battle.combatStats(me).HP,
        baseAggro: EVEY_AGGRO,
        baseSpd: EVEY_SPD,
        takeTurn: eveyTurn,
      })
      present = true
      // "When summoned, this unit immediately takes action."
      timeline.advance(evey, 1)
      if (memoria >= THRESHOLD - EPSILON) armed = false
    }

    timeline.bus.on('memospriteRemoved', ({ unit, reason }) => {
      if (unit !== evey || !present) return
      present = false
      if (reason !== 'ownerDowned' && alive()) {
        const spdPct = SPD_BASE + SPD_PER_MEMORIA * Math.min(SPD_MEMORIA_CAP, dewConsumed ?? 0)
        modifiers.apply({ id: SPD_MODIFIER, target: me, source: me, spdPct, duration: { turns: 1, tick: 'turnStart' } })
      }
      dewConsumed = undefined
    })

    const useDew = () => {
      dewing = true
      battle.performAction(evey, 'dew', 'skill', () => {
        onAbility(evey)
        const consumed = memoria
        asEvey = true
        battle.attack({
          attacker: me,
          ability: 'MEMO_SKILL',
          parts: battle.enemies.ids.map((id): HitPart => {
            const main = id === battle.primary
            return {
              shape: 'single',
              target: id,
              scaling: (main ? s.dew : s.dewOther) * consumed,
              hit: 0,
              toughness: eveyToughness(main ? TOUGHNESS_DEW : TOUGHNESS_DEW_OTHER),
            }
          }),
        })
        asEvey = false
        party.gainEnergy(me, ENERGY_DEW)
        memoria = 0
        if (e >= 6) gain(0.3 * consumed)
        if (b1) battle.gainSkillPoints(1)
        if (riddle) charge = Math.max(0, charge - 1)
        dewConsumed = consumed
        // "Consumes all Memoria and HP": the HP loss feeds the Talent, then she is gone.
        consumeShare(evey, 1)
        battle.removeMemosprite(evey, 'removed')
      })
      dewing = false
      armed = true
      refresh()
    }

    const useMemoSkill = () => {
      battle.performAction(evey, 'memo_skill', 'skill', () => {
        onAbility(evey)
        asEvey = true
        battle.attack({
          attacker: me,
          ability: 'MEMO_SKILL',
          parts: [{
            shape: 'single',
            scaling: s.memo + Math.floor(memoria / 4 + EPSILON) * s.memoPer4,
            hit: 0,
            toughness: eveyToughness(TOUGHNESS_MEMO),
          }],
        })
        asEvey = false
        party.gainEnergy(me, ENERGY_MEMO)
        gain(1)
      })
    }

    function eveyTurn(): void {
      if (!present || !alive()) return
      if (memoria >= THRESHOLD - EPSILON) useDew()
      else useMemoSkill()
    }

    // ---------------------------------------------------------------- the pricing state

    const ode = () => {
      const cyrene = battle.members.find((m) => m.kernel.unit.characterId === CYRENE_KERNEL_ID)
      return cyrene === undefined ? undefined : { rate: cyrene.eidolon >= 3 ? 0.132 : 0.12 }
    }

    /** Buffs on memosprite damage that reach Evey and every teammate's memosprite alike. */
    const memoBuffs = (target: 'team' | 'selfAndMemosprite'): InjectedBuff[] => {
      const out: InjectedBuff[] = []
      const add = (value: number, label: string) => {
        if (Math.abs(value) > 1e-12) out.push({ stat: 'CRIT_DMG', value, target, damageType: 'MEMO', label })
      }
      if (skillUp()) add(delta.skillCd * critDmg, 'Evernight Skill (level)')
      if (!skillUp() || !b3) {
        const count = battle.members.filter((m) => m.kit.path === 'Remembrance').length
        add(-(B3_VALUES[Math.min(count, 4) - 1] ?? 0), 'Kindle the Morn not active')
      }
      return out
    }

    const teamBuffs = (): InjectedBuff[] => [
      ...(riddle ? levelBuff('VULNERABILITY', delta.ultVuln, 'team', 'Darkest Riddle') : []),
      ...memoBuffs('team'),
    ]

    const enemyHit = (): InjectedBuff[] => {
      const out: InjectedBuff[] = []
      const unit = holder()
      if (b1 && !modifiers.has(unit, TRACE_CD_MODIFIER)) {
        out.push({ stat: 'CRIT_DMG', value: -TRACE_CD, target: 'selfAndMemosprite', label: 'Dark the Night not active' })
      }
      if (modifiers.has(unit, TALENT_CD_MODIFIER)) out.push(...levelBuff('CRIT_DMG', delta.talentCd, 'selfAndMemosprite', 'Talent'))
      if (riddle) {
        out.push(...levelBuff('DMG_PERCENT', delta.ultDmg, 'selfAndMemosprite', 'Darkest Riddle DMG'))
        out.push(...levelBuff('VULNERABILITY', delta.ultVuln, 'selfAndMemosprite', 'Darkest Riddle'))
      }
      if (present) out.push(...levelBuff('DMG_PERCENT', delta.memoDmg, 'selfAndMemosprite', 'Solitude, Drifting'))
      out.push(...memoBuffs('selfAndMemosprite'))
      // Fribbels' own-stats conversion adds Cyrene's share whenever she is in the team.
      const share = ode()
      if (share && skillUp() && !battle.cyreneEffect(me).active) {
        out.push({ stat: 'CRIT_DMG', value: -share.rate * critDmg, target: 'selfAndMemosprite', damageType: 'MEMO', label: 'Ode to Time not used' })
      }
      return out
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              onAbility(me)
              battle.gainSkillPoints(1)
              party.gainEnergy(me, ENERGY_BASIC)
              battle.attack({
                attacker: me,
                ability: 'BASIC',
                parts: [{ shape: 'single', scaling: s.basic, hit: 0, toughness: TOUGHNESS_BASIC }],
              })
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              onAbility(me)
              consumeShare(me, SKILL_HP_SHARE)
              party.gainEnergy(me, ENERGY_SKILL)
              if (present) party.heal(evey, SKILL_HEAL_SHARE * party.get(evey).maxHp * (1 + battle.combatStats(me).OHB), me)
              else summon()
              gain(2)
              if (riddle) gain(12)
              applySkillBuff()
              if (battle.cyreneEffect(me).active) gain(1)
              refresh()
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => alive() && party.get(me).energy >= ULT_COST,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, Math.max(0, party.get(me).energy - ULT_COST))
              onAbility(me)
              if (!present) summon()
              riddle = true
              charge += e >= 2 ? 4 : 2
              refresh()
              asEvey = true
              battle.attack({
                attacker: me,
                ability: 'ULT',
                parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: eveyToughness(TOUGHNESS_ULT) }],
              })
              asEvey = false
              party.gainEnergy(me, ENERGY_ULT)
              if (battle.cyreneEffect(me).active) gain(1)
            }),
        },
      },

      quantities: {
        memoria: () => memoria,
        charge: () => charge,
        darkest_riddle: () => riddle,
        evey: () => present,
      },

      attackerState: () => ({
        characterConditionals: {
          memoTalentDmgBuff: present,
          traceCritBuffs: b1,
          skillMemoCdBuff: skillUp(),
          talentMemoCdBuff: modifiers.has(holder(), TALENT_CD_MODIFIER),
          // Picks Fribbels' Memosprite Skill form; only Dew runs with 16 or more.
          memoriaStacks: dewing ? THRESHOLD : Math.min(THRESHOLD - 1, Math.floor(memoria)),
          enhancedState: riddle,
          // Fribbels adds the Dew bonus to every Memosprite Skill, so it is on only for Dew.
          cyreneSpecialEffect: dewing && battle.cyreneEffect(me).active,
          e1FinalDmg: e >= 1,
          e2CdBuff: e >= 2,
          e4Buffs: e >= 4,
          e6ResPen: e >= 6,
        },
        injectedBuffs: enemyHit(),
      }),

      teammateState: (): TeammateState => ({
        characterConditionals: {
          enhancedState: riddle,
          cyreneSpecialEffect: battle.cyreneEffect(me).active,
          skillMemoCdBuff: skillUp(),
          evernightCombatCD: critDmg,
          e1FinalDmg: e >= 1 && alive(),
          e4Buffs: e >= 4 && alive(),
          e6ResPen: e >= 6 && alive(),
        },
        injectedBuffs: teamBuffs(),
      }),

      onBattleStart: ({ techniques }) => {
        started = true
        if (b2) {
          party.gainEnergy(me, ENERGY_B2_START)
          gain(1)
        }
        summon()
        if (techniques) {
          applySkillBuff()
          gain(1)
        }
        refresh()
      },
    }
  },
}
