import { certain } from '../battle/battle'
import type { Battle, HitPart, Member } from '../battle/battle'
import { PolicyError } from '../battle/policyError'
import type { EngineEvents, UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Kit, KitInstance } from './kit'

/**
 * Fugue (1225), from the 4.7.0 in-game text (`node tools/gamedata/kit-text.mjs 1225`) and ability script
 * (`ability-script.mjs 1225`, Avatar_Fugue_00_Ability.json). Fribbels:
 * vendor/hsr-optimizer/src/lib/conditionals/character/1200/Fugue.ts. Nihility, Fire, 130 energy. Values below are Skill/Talent
 * level 10 (12 with E3 / E5).
 *
 * - Basic ATK: 100% ATK (110% at E3), +20 energy, +1 Skill Point, toughness 30. In Torrid Scorch it is Fiery Caress, a Blast:
 *   100% (110%) on the target, 50% (55%) on the adjacent, toughness 30 and 15.
 * - Skill: -1 Skill Point, +30 energy, one ally (herself allowed) gets Foxian Prayer and she gets Torrid Scorch for 3 turns,
 *   counted down at the start of her turns (script: ModifierPhase1End). Both end together (script: the state's OnDestroy removes
 *   the Prayer). Only the most recent target holds it.
 *   - Foxian Prayer: Break Effect +30% (33%), toughness removed even without the Weakness Type, at 50%.
 *   - An attack by a holder gives the attacked enemies DEF -18% (20%) for 2 turns (their turn end). Script:
 *     `OnBeforeBeingAttacked`, so before the attack lands.
 * - Ultimate: costs 130, +5 energy, 200% (220%) to all enemies, ignores Weakness Type for toughness (60), split over 5 hits
 *   60/10/10/10/10 (script `HitSplitRatio`).
 * - Talent: while she is on the field, every ally attack on a Weakness Broken enemy turns its toughness reduction into 100%
 *   (110%) Super Break DMG (`battle.superBreak`). Cloudflame Luster: see NOT MODELLED.
 * - Traces: B1 an ally's Weakness Break delays the enemy 15% more. B2 Break Effect +30% (Fribbels adds it, unconditionally) and
 *   1 Skill Point back after her first Skill. B3 on a Weakness Break, teammates get Break Effect +6%, +12% more if Fugue's Break
 *   Effect is 220% or higher, 2 turns, 2 stacks. Script (`PointB3_Sub02`): the value per stack is that of the latest break, so all
 *   stacks move to the new tier together; the stacks share one duration (`PointB3_Sub`), renewed by every break.
 * - E1: holder Weakness Break Efficiency +50%. E2: +3 energy on a Weakness Break; after her Ultimate all allies advance 24%
 *   (her and memosprites, not battle events: script `RemoveBattleEvent`). E4: holder's Break DMG +20%. E6: her Weakness Break
 *   Efficiency +50%, and in Torrid Scorch the Prayer is on all allies.
 * - Technique: her action advances 40% and every enemy gets the same DEF reduction for 2 turns.
 *
 * Kernel: Fribbels' E4 Break DMG buff (and DEF PEN) reaches Super Break DMG too, which matches the script (Super Break is
 * `AttackType=ElementDamage`, what E4 checks). Fribbels' own Super Break switch stays off.
 *
 * Timing of the DEF reduction: on her own attacks it lands before the attack is priced. On another ally's attack the engine has
 * no "about to attack" event, so it lands when the attack call ends (`attackResolved`): that call does not yet see it. A
 * memosprite's attack applies it only at E6 (the Prayer is given to the targeted unit alone); a summon's (Lightning-Lord) applies
 * it for its owner (script: the Prayer modifier has `ListenBattleEventSkill`). Summon attacks deal no Super Break DMG (they are
 * not "allies"). See the IN-GAME CHECKs.
 *
 * IN-GAME CHECK: whether Fugue can target herself with the Skill (read as yes).
 * IN-GAME CHECK: whether Lightning-Lord gets the holder's DEF reduction and no Super Break DMG (read as yes to both).
 * IN-GAME CHECK: whether a holder's memosprite applies the DEF reduction below E6 (read as no).
 * IN-GAME CHECK: whether E2's 3 energy is scaled by Energy Regeneration Rate (read as yes).
 *
 * NOT MODELLED:
 * - Cloudflame Luster: the second toughness bar (40% of max) and its second Weakness Break DMG. The engine has one bar and no way
 *   for a kit to deal a Break.
 * - Foxian Prayer's 50% toughness reduction without the Weakness Type, for an ally other than herself: no interface changes another
 *   character's toughness reduction. With `weaknesses` leaving such an ally's element out, the Skill stops with an error.
 */

const MAX_ENERGY = 130
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E2_ENERGY = 3

const TOUGHNESS_BASIC = 30
const TOUGHNESS_ADJACENT = 15
const TOUGHNESS_ULT = 60
const ULT_HITS: readonly number[] = [0.6, 0.1, 0.1, 0.1, 0.1]
/** Foxian Prayer: share of the toughness removed from an enemy not weak to the attacker's element. */
const PRAYER_OFF_WEAKNESS = 0.5

const TORRID_TURNS = 3
const DEF_DOWN_TURNS = 2
const BE_TURNS = 2
const BE_STACKS = 2
const BE_THRESHOLD = 2.2
/** Traces B2's Break Effect, which Fribbels adds whatever the trace's state. */
const B2_BE = 0.3
const B1_DELAY = 0.15
const E2_ADVANCE = 0.24
const TECHNIQUE_ADVANCE = 0.4

export const TORRID_SCORCH = 'fugue.torrid_scorch'
export const FOXIAN_PRAYER = 'fugue.foxian_prayer'
export const DEF_DOWN = 'fugue.def_down'
export const TRACE_BE = 'fugue.trace_be'

export function fugueScalings(eidolon: number) {
  const e3 = eidolon >= 3 // Skill +2, Basic ATK +1
  const e5 = eidolon >= 5 // Ultimate +2, Talent +2
  return {
    basic: e3 ? 1.1 : 1.0,
    basicAdjacent: e3 ? 0.55 : 0.5,
    ult: e5 ? 2.2 : 2.0,
    superBreak: e5 ? 1.1 : 1.0,
    prayerBe: e3 ? 0.33 : 0.3,
    defDown: e3 ? 0.2 : 0.18,
  }
}

type Running = Pick<EngineEvents['actionStarted'], 'actor' | 'owner' | 'summon'>

export const Fugue: Kit = {
  characterId: '1225',
  path: 'Nihility',
  element: 'Fire',
  maxEnergy: MAX_ENERGY,
  abilityVersions: [0],
  // Ability levels and major traces (K15, K15a): all of them.
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline, party } = battle
    const { modifiers } = timeline
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const s = fugueScalings(e)
    const basic = s.basic * lv.ratio('basic', '122501', 0)
    const blast = s.basic * lv.ratio('basic', '122508', 0)
    const blastAdjacent = s.basicAdjacent * lv.ratio('basic', '122508', 1)
    const ult = s.ult * lv.ratio('ult', '122503', 0)
    const superBreak = s.superBreak * lv.ratio('talent', '122504', 0)
    // Fribbels applies the Prayer's Break Effect and the DEF reduction at the maximum level (K15a).
    const beDelta = lv.delta('skill', '122502', 1)
    const defDelta = lv.delta('skill', '122502', 3)

    const defDown = `${DEF_DOWN}:${me}`
    const prayer = `${FOXIAN_PRAYER}:${me}`
    const torrid = `${TORRID_SCORCH}:${me}`
    const traceBe = `${TRACE_BE}:${me}`

    let holder: string | undefined
    let skillUsed = false
    /** B3's value per stack is the latest break's tier, for every holder of stacks. */
    let be220 = false
    /** The actions in progress, innermost last. */
    const running: Running[] = []

    const onField = () => !party.get(me).downed
    const scorching = () => onField() && modifiers.has(me, torrid)
    const holds = (ally: string) => scorching() && (e >= 6 || (ally === holder && modifiers.has(ally, prayer)))
    const reduced = (enemy: UnitId) => certain(battle.presence(enemy, defDown))
    const beStacks = (ally: string) => modifiers.get(ally, traceBe)?.stacks ?? 0

    const reduceDef = (enemy: UnitId, chance = 1) =>
      battle.applyDebuff({ id: defDown, target: enemy, source: me, chance, duration: { turns: DEF_DOWN_TURNS, tick: 'turnEnd' } })

    const dropPrayer = () => {
      if (holder !== undefined) modifiers.remove(holder, prayer)
      holder = undefined
    }

    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === torrid) dropPrayer()
    })
    timeline.bus.on('unitDowned', ({ unit }) => {
      if (unit === me) modifiers.remove(me, torrid)
      else if (unit === holder) dropPrayer()
    })

    // First in line, so an action another listener starts from here is tracked inside this one.
    timeline.bus.on('actionStarted', ({ actor, owner, summon }) => {
      running.push({ actor, ...(owner !== undefined && { owner }), ...(summon !== undefined && { summon }) })
    }, { priority: 100 })
    timeline.bus.on('actionUsed', () => {
      running.pop()
    }, { priority: 100 })

    /**
     * Per enemy, the chance the attack reached it, worked out as the battle's own hit chance is (K17): the parts of one random
     * group are the disjoint outcomes of each of its hits, so their chances add within a hit.
     */
    const reached = (parts: readonly HitPart[]): Map<UnitId, number> => {
      const ids = battle.enemies.ids
      const certainly = new Set<UnitId>()
      const groups = new Map<string, { hits: number, perHit: Map<UnitId, number> }>()
      const add = (enemy: UnitId, random?: { hits: number, chance: number, group?: string }) => {
        if (random === undefined) {
          certainly.add(enemy)
          return
        }
        const key = random.group ?? 'random'
        const group = groups.get(key) ?? { hits: random.hits, perHit: new Map<UnitId, number>() }
        groups.set(key, group)
        group.perHit.set(enemy, (group.perHit.get(enemy) ?? 0) + random.chance)
      }
      for (const [index, part] of parts.entries()) {
        if (part.additional === true || !(part.scaling > 0)) continue
        switch (part.shape) {
          case 'single':
            add(part.target ?? battle.primary, part.random)
            break
          case 'blast': {
            const target = part.target ?? battle.primary
            add(target, part.random)
            if (part.adjacent > 0) for (const next of battle.adjacentEnemies(target)) add(next, part.random)
            break
          }
          case 'aoe':
            for (const enemy of ids) add(enemy)
            break
          case 'bounce':
            for (const enemy of ids) add(enemy, { hits: part.hits, chance: 1 / ids.length, group: `bounce:${index}` })
            break
        }
      }
      const out = new Map<UnitId, number>()
      for (const enemy of ids) {
        let miss = certainly.has(enemy) ? 0 : 1
        for (const group of groups.values()) miss *= (1 - Math.min(1, group.perHit.get(enemy) ?? 0)) ** group.hits
        if (miss < 1) out.set(enemy, 1 - miss)
      }
      return out
    }

    timeline.bus.on('attackResolved', ({ attacker, parts }) => {
      if (!holds(attacker)) return
      const action = running.at(-1)
      // A memosprite is not the unit the Prayer was given to; at E6 every ally has it.
      if (e < 6 && action?.owner === attacker) return
      for (const [enemy, chance] of reached(parts)) reduceDef(enemy, chance)
    })

    // ---- Talent: Super Break DMG. A summon is not an ally for "after allies attack".
    battle.superBreak.grant(`fugue:${me}`, (hit) =>
      onField() && !battle.isSummon(hit.actor) && running.at(-1)?.summon === undefined ? superBreak : 0)

    // ---- on a Weakness Break: B1, B3, E2
    timeline.bus.on('weaknessBroken', ({ enemy }) => {
      if (!onField()) return
      if (lv.major(1)) timeline.delay(enemy, B1_DELAY)
      if (e >= 2) party.gainEnergy(me, E2_ENERGY)
    })
    // B3 goes on before the break's own damage (script: `OnBeforeBeingBreak`), which already has it.
    timeline.bus.on('weaknessBreaking', () => {
      if (!onField() || !lv.major(3)) return
      be220 = battle.combatStats(me).BE >= BE_THRESHOLD - 1e-9
      for (const m of battle.members) {
        if (m.key === me || party.get(m.key).downed) continue
        modifiers.apply({
          id: traceBe,
          target: m.key,
          source: me,
          stacks: Math.min(BE_STACKS, beStacks(m.key) + 1),
          duration: { turns: BE_TURNS, tick: 'turnEnd' },
        })
      }
    })

    /** The level correction of the DEF reduction, while the enemy has it. */
    const defBuffs = (enemy: UnitId): InjectedBuff[] => (reduced(enemy) ? levelBuff('DEF_PEN', defDelta, 'team', 'Fugue Skill DEF') : [])
    const beBuffs = (ally: string): InjectedBuff[] => (holds(ally) ? levelBuff('BREAK_EFFECT', beDelta, 'team', 'Fugue Foxian Prayer') : [])

    /** Her own element against the scenario's weaknesses, for the Prayer on herself. */
    const fireWeak = () => battle.weaknesses === 'all' || battle.weaknesses.includes('Fire')

    /** Toughness one of her Basic ATK parts removes: half of it off-weakness while she holds the Prayer. */
    const basicToughness = (amount: number) => (!fireWeak() && holds(me) ? amount * PRAYER_OFF_WEAKNESS : amount)

    const attack = (ability: 'BASIC' | 'ULT', part: HitPart) => {
      // "Before being attacked": her own attacks see the reduction.
      if (holds(me)) for (const [enemy, chance] of reached([part])) reduceDef(enemy, chance)
      battle.attack({ attacker: me, ability, parts: [part] })
    }

    const checkTarget = (target: string | undefined): string => {
      if (target === undefined) throw new PolicyError(`${me}'s Skill needs a target: an ally (the policy rule's "target")`)
      if (!battle.isCharacter(target)) throw new PolicyError(`${me}'s Skill target "${target}" is not an ally character`)
      if (party.get(target).downed) throw new PolicyError(`${me}'s Skill target "${target}" is downed`)
      const { weaknesses } = battle
      if (weaknesses !== 'all') {
        for (const m of e >= 6 ? battle.members : [battle.member(target)]) {
          if (m.key !== me && !weaknesses.includes(m.kit.element)) {
            throw new Error(
              `${me}'s Foxian Prayer on "${m.key}" (${m.kit.element}) is not modelled: enemies are not weak to it, and the 50% ` +
                'toughness reduction it gives cannot be applied to another character (src/kits/fugue.ts, NOT MODELLED)',
            )
          }
        }
      }
      return target
    }

    return {
      actions: {
        basic: {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(me, 'basic', 'basic', () => {
              battle.gainSkillPoints(1)
              party.gainEnergy(me, BASIC_ENERGY)
              const ignores = !fireWeak() && holds(me)
              const shared = { hit: 0, toughness: basicToughness(TOUGHNESS_BASIC), ignoresWeakness: ignores }
              attack('BASIC', scorching()
                ? { shape: 'blast', scaling: blast, adjacent: blastAdjacent, adjacentToughness: basicToughness(TOUGHNESS_ADJACENT), ...shared }
                : { shape: 'single', scaling: basic, ...shared })
            }),
        },

        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: (target) => {
            const ally = checkTarget(target)
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              party.gainEnergy(me, SKILL_ENERGY)
              dropPrayer()
              holder = ally
              modifiers.apply({ id: torrid, target: me, source: me, duration: { turns: TORRID_TURNS, tick: 'turnStart' } })
              modifiers.apply({ id: prayer, target: ally, source: me })
              if (!skillUsed && lv.major(2)) battle.gainSkillPoints(1)
              skillUsed = true
            })
          },
        },

        ultimate: {
          kind: 'ultimate',
          canUse: () => party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              party.setEnergy(me, 0)
              party.gainEnergy(me, ULT_ENERGY)
              attack('ULT', { shape: 'aoe', scaling: ult, hit: 0, toughness: TOUGHNESS_ULT, toughnessHits: ULT_HITS, ignoresWeakness: true })
              if (e < 2) return
              for (const m of battle.members) {
                if (party.get(m.key).downed) continue
                for (const unit of [m.key, ...battle.memospritesOf(m.key)]) if (timeline.has(unit)) timeline.advance(unit, E2_ADVANCE)
              }
            }),
        },
      },

      quantities: {
        torrid_scorch: () => scorching(),
        torrid_turns_left: () => modifiers.get(me, torrid)?.turnsLeft ?? 0,
        has_foxian_prayer: () => holder !== undefined,
        target_def_down: () => battle.presence(battle.primary, defDown) > 0,
      },

      attackerState: (enemy) => ({
        characterConditionals: {
          torridScorch: scorching(),
          foxianPrayer: holds(me),
          defReduction: reduced(enemy),
          superBreakDmg: false,
          e4BreakDmg: e >= 4 && holds(me),
          e6BreakEfficiency: e >= 6,
        },
        injectedBuffs: [
          ...defBuffs(enemy),
          ...beBuffs(me),
          ...(lv.major(2) ? [] : [{ stat: 'BREAK_EFFECT' as const, value: -B2_BE, target: 'self' as const, label: 'Fugue without B2' }]),
        ],
      }),

      teammateState: (attacker, enemy) => ({
        characterConditionals: {
          foxianPrayer: holds(attacker.key),
          be220Buff: be220,
          weaknessBreakBeStacks: beStacks(attacker.key),
          defReduction: reduced(enemy),
          superBreakDmg: false,
          e4BreakDmg: e >= 4 && holds(attacker.key),
        },
        injectedBuffs: [...defBuffs(enemy), ...beBuffs(attacker.key)],
      }),

      onBattleStart: ({ techniques }) => {
        if (!techniques) return
        timeline.advance(me, TECHNIQUE_ADVANCE)
        for (const enemy of battle.enemies.ids) reduceDef(enemy)
      },
    }
  },
}
