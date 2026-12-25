import { certain } from '../battle/battle'
import type { Battle, Member } from '../battle/battle'
import { kernelDot } from '../battle/dots'
import type { DotType } from '../battle/dots'
import type { UnitId } from '../engine/events'
import type { InjectedBuff } from '../kernel/types'
import { levelBuff, levelsOf } from '../levels/levels'
import type { Element } from '../scenario/types'
import type { Kit, KitInstance } from './kit'

/**
 * Black Swan, buffed version 1 (game id 1307, ability_version 1, Fribbels id 1307b1), from the 4.7.0 in-game text
 * (`node tools/gamedata/kit-text.mjs 1307 --version 1`) and ability script (`ability-script.mjs 1307 --version 1`).
 * Fribbels: vendor/hsr-optimizer/src/lib/conditionals/character/1300/BlackSwanB1.ts. Values are E0 (E3 / E5 in brackets).
 *
 * - Energy 120. Basic ATK: 100% (110%), +20 energy, +1 Skill Point. Skill: blast 90% (99%) on the primary and adjacent, +30
 *   energy, -1 Skill Point, then DEF -20.8% (22%) for 3 turns. Ultimate: costs 120, then +5; Epiphany on every enemy for 2
 *   turns, then 120% (129.6%) to all.
 * - Talent: every instance of DoT an enemy takes (any source, hers included) gives it 1 Arcana. Arcana is a debuff and a DoT
 *   that counts as Wind Shear, Bleed, Burn and Shock. At the start of the enemy's turn it deals 240% (264%) ATK + 12% (13.2%)
 *   per stack, ignoring 20% DEF (Fribbels), and 180% (198%) to each adjacent enemy (only then). It holds 50 stacks (E6: 80);
 *   stacks beyond that count for that damage and are removed after it. Then the stacks are halved.
 * - Epiphany: +25% (27%) DMG taken (Fribbels), no halving, and each stack she inflicts has a 50% fixed chance of one more
 *   (expected value: x1.5).
 * - Trace B1: her attacks give 5 stacks. B2: at the start of battle 1 stack and the Skill's DEF reduction (3 turns) on every
 *   enemy; after her Basic ATK or Ultimate the same reduction on the enemies hit. B3: DMG of all allies +60% of her Effect Hit
 *   Rate, at most 72% (Fribbels).
 * - E1: RES -25% for Wind / Physical / Fire / Lightning on enemies under Wind Shear / Bleed / Burn / Shock, while she is
 *   standing. Fribbels grants all four under its switch, which is on while the enemy has Arcana; without Arcana the matching
 *   one is injected. E2: 30 stacks on every enemy at the start of battle. E4: Epiphany +20% DMG taken (Fribbels) and +8 energy
 *   at the start of each turn of an enemy in it. E6: cap +30, a teammate's attack gives 1 stack, and every stack she inflicts
 *   brings 1 more (not itself raised by Epiphany; script).
 * - Technique: 1 stack on every enemy at the start of battle (see NOT MODELLED for the repeats).
 *
 * Arcana is one modifier per enemy (`blackSwan.arcana:<key>`); its expected stack count when present is kept here. A turn's
 * damage counts the stacks the enemy has then; the stack the instance itself gives is added after it (script), then the
 * excess over the cap that was there for the damage is removed, then the count is halved. A detonation also removes the excess
 * (script), but does not halve. The halved count stays fractional.
 *
 * IN-GAME CHECK: how halving rounds an odd count, and whether 1 stack halves to 0 (read as exact halves, never 0).
 * IN-GAME CHECK: when Epiphany's 2 turns count down (read as the enemy's turn end, so two of its turns are covered).
 * IN-GAME CHECK: whether E6's teammate stack lands before that attack (read as after: its own hits do not see it).
 * IN-GAME CHECK: whether E4's 8 energy is raised by Energy Regeneration Rate (read as yes, "regenerates").
 *
 * NOT MODELLED:
 * - The technique's repeats: each success tries again at half the base chance. With debuffs always landing that never ends
 *   (design question); only the first, 150% base chance, stack is applied.
 * - E4 on a defeated enemy (enemies never die, S6).
 * - Break DoTs (K7b), which would also give stacks.
 * - The technique on the overworld.
 */

const MAX_ENERGY = 120
const BASIC_ENERGY = 20
const SKILL_ENERGY = 30
const ULT_ENERGY = 5
const E4_ENERGY = 8

const TOUGHNESS_BASIC = 30
const TOUGHNESS_SKILL = 60
const TOUGHNESS_SKILL_ADJACENT = 30
const TOUGHNESS_ULT = 60

const DEF_TURNS = 3
const EPIPHANY_TURNS = 2
const ATTACK_STACKS = 5
const START_STACKS = 1
const E2_STACKS = 30
const CAP = 50
const E6_CAP = 30
const EPIPHANY_EXTRA = 0.5
const E1_RES = 0.25
/** Fribbels' `arcanaStacks` slider. It only weighs the DoT's application chance: the multiple asked for is this kit's own. */
const SLIDER_MIN = 1
const SLIDER_MAX = 100

/** Ids before `:<her key>`. */
export const ARCANA = 'blackSwan.arcana'
export const ARCANA_SPREAD = 'blackSwan.arcana_spread'
export const DEF_DOWN = 'blackSwan.def_down'
export const EPIPHANY = 'blackSwan.epiphany'
const TYPES: readonly DotType[] = ['windShear', 'bleed', 'burn', 'shock']
const E1_ELEMENT: Partial<Record<Element, DotType>> = { Wind: 'windShear', Physical: 'bleed', Fire: 'burn', Lightning: 'shock' }

export function blackSwanScalings(eidolon: number) {
  return {
    basic: eidolon >= 5 ? 1.1 : 1.0,
    skill: eidolon >= 3 ? 0.99 : 0.9,
    defDown: eidolon >= 3 ? 0.22 : 0.208,
    ult: eidolon >= 5 ? 1.296 : 1.2,
    vuln: eidolon >= 5 ? 0.27 : 0.25,
    dot: eidolon >= 3 ? 2.64 : 2.4,
    perStack: eidolon >= 3 ? 0.132 : 0.12,
    spread: eidolon >= 3 ? 1.98 : 1.8,
  }
}

export const BlackSwan: Kit = {
  characterId: '1307',
  path: 'Nihility',
  element: 'Wind',
  maxEnergy: MAX_ENERGY,
  // The buffed version (Nova Flare, Fribbels' 1307b1).
  abilityVersions: [1],
  levelsModelled: { abilities: ['basic', 'skill', 'ult', 'talent'], majorTraces: [1, 2, 3] },

  create(battle: Battle, self: Member): KitInstance {
    const { timeline } = battle
    const me = self.key
    const e = self.eidolon
    const lv = levelsOf(self)
    const base = blackSwanScalings(e)
    const s = {
      basic: base.basic * lv.ratio('basic', '1130701', 0),
      skill: base.skill * lv.ratio('skill', '1130702', 0),
      ult: base.ult * lv.ratio('ult', '1130703', 0),
      dot: base.dot * lv.ratio('talent', '1130704', 0),
      perStack: base.perStack * lv.ratio('talent', '1130704', 2),
      spread: base.spread * lv.ratio('talent', '1130704', 4),
    }
    const defDelta = lv.delta('skill', '1130702', 3)
    const vulnDelta = lv.delta('ult', '1130703', 2)
    const cap = CAP + (e >= 6 ? E6_CAP : 0)

    const arcana = `${ARCANA}:${me}`
    const spreadId = `${ARCANA_SPREAD}:${me}`
    const defDown = `${DEF_DOWN}:${me}`
    const epiphany = `${EPIPHANY}:${me}`

    /** Per enemy, the expected Arcana stacks when it has any. */
    const stacks = new Map<UnitId, number>()
    /** Her Effect Hit Rate, read outside pricing, for B3's share to the team. */
    let ehr = 0

    const alive = () => !battle.party.get(me).downed
    const readEhr = () => {
      if (lv.major(3) && alive()) ehr = battle.combatStats(me).EHR
    }
    const count = (enemy: UnitId) => stacks.get(enemy) ?? 0

    /** The expected number of stacks `n` base stacks become when she inflicts them on `enemy` (Epiphany, E6). */
    const inflicted = (enemy: UnitId, n: number) =>
      n * (1 + EPIPHANY_EXTRA * battle.presence(enemy, epiphany) + (e >= 6 ? 1 : 0))

    /** `n` base stacks on `enemy`, the application happening with probability `chance`. */
    const addArcana = (enemy: UnitId, n: number, chance = 1) => {
      if (!(chance > 0)) return
      const was = battle.presence(enemy, arcana)
      const present = 1 - (1 - was) * (1 - chance)
      stacks.set(enemy, (was * count(enemy) + chance * inflicted(enemy, n)) / present)
      battle.applyDebuff({ id: arcana, target: enemy, source: me, chance })
    }

    battle.dots.define(arcana, {
      types: TYPES,
      deal: kernelDot(battle, me, arcana, (enemy) => s.dot + s.perStack * count(enemy)),
    })

    const applyDefDown = (enemy: UnitId) =>
      battle.applyDebuff({ id: defDown, target: enemy, source: me, duration: { turns: DEF_TURNS, tick: 'turnEnd' } })

    // The Talent, on every instance of DoT. Her own Arcana's also removes the excess and halves.
    timeline.bus.on('dotDealt', (dot) => {
      if (!alive()) return
      if (dot.id !== arcana) {
        addArcana(dot.enemy, 1, dot.chance)
        return
      }
      const before = count(dot.enemy)
      let after = before + inflicted(dot.enemy, 1) - Math.max(0, before - cap)
      if (dot.reason === 'turn') {
        const kept = battle.presence(dot.enemy, epiphany)
        after *= kept + (1 - kept) / 2
      }
      stacks.set(dot.enemy, after)
      if (certain(dot.chance)) battle.applyDebuff({ id: arcana, target: dot.enemy, source: me })
      if (dot.reason !== 'turn') return
      for (const neighbour of battle.adjacentEnemies(dot.enemy)) {
        battle.dots.extra(neighbour, me, spreadId, dot.chance, () =>
          battle.attack({
            attacker: me,
            ability: 'DOT',
            parts: [{ shape: 'single', target: neighbour, scaling: s.spread * dot.chance, hit: 0, additional: true }],
          }))
      }
    })

    // E4: energy at the start of each turn of an enemy in Epiphany. B3: keep her Effect Hit Rate fresh.
    timeline.bus.on('turnStart', (turn) => {
      readEhr()
      if (e < 4 || !battle.enemies.has(turn.unit) || !alive()) return
      const inState = battle.presence(turn.unit, epiphany)
      if (inState > 0) battle.party.gainEnergy(me, E4_ENERGY * inState)
    })
    timeline.bus.on('actionStarted', readEhr)

    // E6: a teammate's attack gives each enemy it hit a stack, once per action, at the chance it hit (K22).
    if (e >= 6) {
      let actionSerial: number | undefined
      let given = new Map<UnitId, number>()
      let attacked = new Map<UnitId, number>()
      timeline.bus.on('damageDealt', (hit) => {
        if (hit.attacker === me || battle.actionSerialInProgress === undefined) return
        if (hit.ability === 'DOT' || hit.ability === 'BREAK' || hit.ability === 'EXTRA' || hit.kind !== undefined) return
        attacked.set(hit.enemy, 1 - (1 - (attacked.get(hit.enemy) ?? 0)) * (1 - hit.chance))
      })
      timeline.bus.on('attackResolved', (attack) => {
        const pending = attacked
        attacked = new Map()
        const serial = battle.actionSerialInProgress
        if (serial === undefined || attack.attacker === me || !alive()) return
        if (attack.parts.every((p) => p.additional === true)) return
        if (serial !== actionSerial) {
          actionSerial = serial
          given = new Map()
        }
        for (const [enemy, chance] of pending) {
          const already = given.get(enemy) ?? 0
          const landing = chance * (1 - already)
          if (landing <= 0) continue
          given.set(enemy, already + landing)
          addArcana(enemy, 1, landing)
        }
      })
    }

    /** What Fribbels and the corrections need about `enemy`, for her damage and her teammates' alike. */
    const enemyState = (enemy: UnitId, element: Element) => {
      const reduced = certain(battle.presence(enemy, defDown))
      const inState = certain(battle.presence(enemy, epiphany))
      const afflicted = certain(battle.presence(enemy, arcana))
      const buffs: InjectedBuff[] = [
        ...(reduced ? levelBuff('DEF_PEN', defDelta, 'team', 'Black Swan DEF reduction') : []),
        ...(inState ? levelBuff('VULNERABILITY', vulnDelta, 'team', 'Black Swan Epiphany') : []),
      ]
      // E1 by the single type, where Arcana (all four, Fribbels' switch) is not there.
      const type = E1_ELEMENT[element]
      if (e >= 1 && alive() && !afflicted && type !== undefined && certain(battle.dots.chance(enemy, type))) {
        buffs.push({ stat: 'RES_PEN', value: E1_RES, target: 'team', label: 'Black Swan E1' })
      }
      return {
        characterConditionals: {
          skillDefShred: reduced,
          epiphanyDebuff: inState,
          e1ResReduction: alive() && afflicted,
          e4Vulnerability: true,
        },
        injectedBuffs: buffs,
      }
    }

    const hitAll = (ability: 'BASIC' | 'SKILL' | 'ULT', enemies: readonly UnitId[]) => {
      if (lv.major(1)) for (const enemy of enemies) addArcana(enemy, ATTACK_STACKS)
      if (lv.major(2) && ability !== 'SKILL') for (const enemy of enemies) applyDefDown(enemy)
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
              const target = battle.primary
              battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: s.basic, target, hit: 0, toughness: TOUGHNESS_BASIC }] })
              hitAll('BASIC', [target])
            }),
        },
        skill: {
          kind: 'skill',
          canUse: () => battle.skillPoints >= 1,
          use: () =>
            battle.performAction(me, 'skill', 'skill', () => {
              battle.spendSkillPoints(1)
              battle.party.gainEnergy(me, SKILL_ENERGY)
              const target = battle.primary
              battle.attack({
                attacker: me,
                ability: 'SKILL',
                parts: [{
                  shape: 'blast',
                  scaling: s.skill,
                  adjacent: s.skill,
                  target,
                  hit: 0,
                  toughness: TOUGHNESS_SKILL,
                  adjacentToughness: TOUGHNESS_SKILL_ADJACENT,
                }],
              })
              const enemies = [target, ...battle.adjacentEnemies(target)]
              for (const enemy of enemies) applyDefDown(enemy)
              hitAll('SKILL', enemies)
            }),
        },
        ultimate: {
          kind: 'ultimate',
          canUse: () => battle.party.get(me).energy >= MAX_ENERGY,
          use: () =>
            battle.performAction(me, 'ultimate', 'ultimate', () => {
              battle.party.setEnergy(me, 0)
              battle.party.gainEnergy(me, ULT_ENERGY)
              const enemies = battle.enemies.ids
              for (const enemy of enemies) {
                battle.applyDebuff({ id: epiphany, target: enemy, source: me, duration: { turns: EPIPHANY_TURNS, tick: 'turnEnd' } })
              }
              battle.attack({ attacker: me, ability: 'ULT', parts: [{ shape: 'aoe', scaling: s.ult, hit: 0, toughness: TOUGHNESS_ULT }] })
              hitAll('ULT', enemies)
            }),
        },
      },

      quantities: {
        /** Expected Arcana stacks on the primary target. */
        arcana: () => battle.presence(battle.primary, arcana) * count(battle.primary),
        epiphany_active: () => battle.presence(battle.primary, epiphany) > 0,
      },

      attackerState: (enemy) => {
        const state = enemyState(enemy, 'Wind')
        const present = certain(battle.presence(enemy, arcana))
        return {
          ...state,
          characterConditionals: {
            ...state.characterConditionals,
            arcanaStacks: present ? Math.min(SLIDER_MAX, Math.max(SLIDER_MIN, count(enemy))) : SLIDER_MIN,
            ehrToDmgBoost: lv.major(3),
            tickCoefficient: 1,
          },
        }
      },

      teammateState: (attacker, enemy) => {
        const state = enemyState(enemy, attacker.kit.element)
        return {
          ...state,
          characterConditionals: {
            ...state.characterConditionals,
            ehrToDmgBoost: lv.major(3) && alive(),
            combatEhr: Math.min(1.2, Math.max(0, ehr)),
          },
        }
      },

      onBattleStart: ({ techniques }) => {
        readEhr()
        for (const enemy of battle.enemies.ids) {
          if (lv.major(2)) {
            addArcana(enemy, START_STACKS)
            applyDefDown(enemy)
          }
          if (e >= 2) addArcana(enemy, E2_STACKS)
          if (techniques) addArcana(enemy, 1)
        }
      },
    }
  },
}
