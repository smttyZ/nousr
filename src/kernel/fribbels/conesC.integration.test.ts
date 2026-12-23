import { describe, expect, it } from 'vitest'
import type { Battle } from '../../battle/battle'
import { Amber } from '../../equipment/amber'
import { Chorus } from '../../equipment/chorus'
import { ConcertForTwo } from '../../equipment/concertForTwo'
import { Cornucopia } from '../../equipment/cornucopia'
import { Defense } from '../../equipment/defense'
import { DestinysThreadsForewoven } from '../../equipment/destinysThreadsForewoven'
import { DreamsMontage } from '../../equipment/dreamsMontage'
import { DreamvilleAdventure } from '../../equipment/dreamvilleAdventure'
import { createRegistry, lightConeWithoutBehaviour, type LightConeModule } from '../../equipment/equipment'
import { FineFruit } from '../../equipment/fineFruit'
import { ForTomorrowsJourney } from '../../equipment/forTomorrowsJourney'
import { HeyOverHere } from '../../equipment/heyOverHere'
import { EQUIPMENT } from '../../equipment/index'
import { InPursuitOfTheWind } from '../../equipment/inPursuitOfTheWind'
import { JourneyForeverPeaceful } from '../../equipment/journeyForeverPeaceful'
import { Mediation } from '../../equipment/mediation'
import { MeshingCogs } from '../../equipment/meshingCogs'
import { Multiplication } from '../../equipment/multiplication'
import { PerfectTiming } from '../../equipment/perfectTiming'
import { Pioneering } from '../../equipment/pioneering'
import { PoisedToBloom } from '../../equipment/poisedToBloom'
import { QuidProQuo } from '../../equipment/quidProQuo'
import { SharedFeeling } from '../../equipment/sharedFeeling'
import { TheForeverVictual } from '../../equipment/theForeverVictual'
import { ThisIsMe } from '../../equipment/thisIsMe'
import { UntoTomorrowsMorrow } from '../../equipment/untoTomorrowsMorrow'
import { WeAreWildfire } from '../../equipment/weAreWildfire'
import { KITS } from '../../kits'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { DamageRequest, DamageResult } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The Harmony, Abundance and Preservation batch of light cones through `runScenario` with the real kernel. A cone with a Fribbels
 * switch: the battle turns it on, and the request with it on differs from the same request with it off. A cone that acts on the
 * timeline: the battle's Energy, healing, damage taken or turns differ from the same cone with no behaviour.
 */

const kernel = new FribbelsKernel()
const idOf = (name: string) => {
  const found = [...KITS.values()].find((k) => k.name.startsWith(name))
  if (!found) throw new Error(`no kit ${name}`)
  return found.kit
}

interface Run {
  requests: DamageRequest[]
  energy: number
  healed: number
  taken: number
  turns: { unit: string, at: number }[]
  damage: number
}

function run(wearer: string, cone: LightConeModule, mates: [string, string], superimposition = 5, opts: { energy?: number, cycles?: number, skill?: boolean } = {}): Run {
  const out: Run = { requests: [], energy: 0, healed: 0, taken: 0, turns: [], damage: 0 }
  const spy: LightConeModule = {
    ...cone,
    create(battle: Battle, member) {
      const { bus } = battle.timeline
      bus.on('energyGained', (e) => { out.energy += e.amount })
      bus.on('healed', (e) => { out.healed += e.amount + e.overheal })
      bus.on('hpLost', (e) => { out.taken += e.amount })
      bus.on('turnStart', (t) => { out.turns.push({ unit: t.unit, at: t.at }) })
      return cone.create(battle, member)
    },
  }
  const recording = new FribbelsKernel()
  const price = recording.actionDamage.bind(recording)
  recording.actionDamage = (request: DamageRequest): DamageResult => {
    out.requests.push(structuredClone(request))
    return price(request)
  }
  const equipment = createRegistry([
    ...[...EQUIPMENT.lightCones.values()].filter((m) => m.id !== cone.id),
    ...EQUIPMENT.setsByName.values(),
    spy,
  ])
  const member = (key: string, name: string, lightCone: { id: string, superimposition: number }) => {
    const k = idOf(name)
    const version = k.abilityVersions?.[0] ?? 0
    return { key, character: k.characterId, eidolon: 0, light_cone: lightCone, relics: 'standard', ...(version > 0 && { ability_version: version }) }
  }
  let failure: unknown
  for (const [skill, ultimate] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const at = (on: boolean) => (on ? { target: 'mate' } : {})
    const content = {
      format: 'nousr-scenario', version: 1, game_version: '4.7', name: cone.id,
      battle: { mode: 'moc', cycles: opts.cycles ?? 4, start: { energy: opts.energy ?? 0.5, skill_points: 5, techniques: true } },
      enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
      teams: [{
        id: 't', name: 't',
        members: [
          member('me', wearer, { id: cone.id, superimposition }),
          member('mate', mates[0], { id: '21018', superimposition: 1 }),
          member('other', mates[1], { id: '21018', superimposition: 1 }),
        ],
        policy: [
          { unit: 'me', use: 'ultimate', ...at(ultimate) },
          ...(opts.skill === false ? [] : [{ unit: 'me', use: 'skill', ...at(skill), when: [{ what: 'team.skill_points', min: 1 }] }]),
          { unit: 'me', use: 'basic' },
          ...['mate', 'other'].flatMap((unit) => [{ unit, use: 'ultimate' }, { unit, use: 'basic' }]),
        ],
      }],
    }
    out.requests.length = 0
    out.turns.length = 0
    out.energy = out.healed = out.taken = 0
    try {
      const runs = runScenario(parseScenario(content), { kernel: recording, equipment })
      out.damage = runs[0]!.result.totalDamage
      expect(Number.isFinite(out.damage)).toBe(true)
      return out
    } catch (error) {
      if (!/target|ally/i.test((error as Error).message)) throw error
      failure = error
    }
  }
  throw failure
}

const entry = (request: DamageRequest, id: string) =>
  request.attacker.characterId === id ? request.attacker : request.teammates.find((t) => t.characterId === id)!

/** A request in which the wearer's switch is `on`, with the wearer as the attacker or a teammate, and the same with it `off`. */
function flipped(requests: DamageRequest[], cone: LightConeModule, wearer: string, as: 'self' | 'ally', key: string, on: unknown, off: unknown) {
  const id = idOf(wearer).characterId
  const found = requests.find((r) => (r.attacker.characterId === id) === (as === 'self') && entry(r, id).lightConeConditionals?.[key] === on)
  if (!found) throw new Error(`${cone.name}: no ${as} request with ${key} = ${String(on)}`)
  const without = structuredClone(found)
  entry(without, id).lightConeConditionals![key] = off as boolean
  return { on: kernel.actionDamage(found), off: kernel.actionDamage(without), request: found }
}

const total = (r: DamageResult) => Object.values(r.damage).reduce((a, b) => a + b, 0)
const HARMONY = 'Ruan Mei'
const ABUNDANCE = 'Gallagher'
const PRESERVATION = 'Gepard'
const DPS: [string, string] = ['Jing Yuan', 'Seele']
const blank = (cone: LightConeModule) => lightConeWithoutBehaviour({ id: cone.id, name: cone.name, reason: 'no behaviour, for comparison' })

describe('switch cones on the real kernel', () => {
  it('Chorus raises an ally\'s and the wearer\'s ATK', () => {
    const t = run(HARMONY, Chorus, DPS)
    for (const as of ['self', 'ally'] as const) {
      const { on, off } = flipped(t.requests, Chorus, HARMONY, as, 'inBattleAtkBuff', true, false)
      expect(on.stats.ATK).toBeGreaterThan(off.stats.ATK)
    }
  })

  it('In Pursuit of the Wind raises an ally\'s Break DMG', () => {
    const t = run(HARMONY, InPursuitOfTheWind, DPS)
    const { on, off } = flipped(t.requests, InPursuitOfTheWind, HARMONY, 'ally', 'breakDmgBoost', true, false)
    expect(on.damage.BREAK!).toBeGreaterThan(off.damage.BREAK!)
  })

  it('Poised to Bloom gives CRIT DMG only to a shared Path', () => {
    const shared = run(HARMONY, PoisedToBloom, ['Asta', 'Jing Yuan'])
    const harmony = shared.requests.find((r) => r.attacker.characterId === idOf('Asta').characterId)!
    const without = structuredClone(harmony)
    entry(without, idOf(HARMONY).characterId).lightConeConditionals!.cdBuff = false
    expect(kernel.actionDamage(harmony).stats.CD).toBeCloseTo(kernel.actionDamage(without).stats.CD + 0.32, 6)
    const other = shared.requests.find((r) => r.attacker.characterId === idOf('Jing Yuan').characterId)!
    const otherOff = structuredClone(other)
    entry(otherOff, idOf(HARMONY).characterId).lightConeConditionals!.cdBuff = false
    expect(kernel.actionDamage(other).stats.CD).toBeCloseTo(kernel.actionDamage(otherOff).stats.CD, 6)
  })

  it('Dreamville Adventure raises the type the wearer last used', () => {
    const t = run(HARMONY, DreamvilleAdventure, DPS)
    const { on, off } = flipped(t.requests, DreamvilleAdventure, HARMONY, 'ally', 'skillDmgBuff', true, false)
    expect(on.damage.SKILL!).toBeGreaterThan(off.damage.SKILL!)
    expect(on.damage.BASIC!).toBeCloseTo(off.damage.BASIC!, 6)
  })

  it('For Tomorrow\'s Journey raises the wearer\'s DMG after its Ultimate', () => {
    const t = run(HARMONY, ForTomorrowsJourney, DPS)
    const { on, off } = flipped(t.requests, ForTomorrowsJourney, HARMONY, 'self', 'ultDmgBuff', true, false)
    expect(total(on)).toBeGreaterThan(total(off))
  })

  it('The Forever Victual raises ATK by the stacks', () => {
    const t = run(HARMONY, TheForeverVictual, DPS)
    const { on, off } = flipped(t.requests, TheForeverVictual, HARMONY, 'self', 'atkStacks', 1, 0)
    expect(on.stats.ATK).toBeGreaterThan(off.stats.ATK)
  })

  it('Unto Tomorrow\'s Morrow raises a healthy ally\'s DMG', () => {
    const t = run(ABUNDANCE, UntoTomorrowsMorrow, DPS)
    const { on, off } = flipped(t.requests, UntoTomorrowsMorrow, ABUNDANCE, 'ally', 'hp50DmgBoost', true, false)
    expect(total(on)).toBeGreaterThan(total(off))
  })

  it('Hey, Over Here raises the wearer\'s healing after its Skill', () => {
    const t = run(ABUNDANCE, HeyOverHere, DPS)
    const { on, off } = flipped(t.requests, HeyOverHere, ABUNDANCE, 'self', 'postSkillHealBuff', true, false)
    expect(on.damage.SKILL_HEAL!).toBeGreaterThan(off.damage.SKILL_HEAL!)
  })

  it('Cornucopia raises Skill healing, and Perfect Timing raises healing from Effect RES', () => {
    const cases: [LightConeModule, string][] = [[Cornucopia, 'healingBuff'], [PerfectTiming, 'resToHealingBoost']]
    for (const [cone, key] of cases) {
      const t = run(ABUNDANCE, cone, DPS)
      const request = t.requests.find((r) => r.attacker.characterId === idOf(ABUNDANCE).characterId)!
      const off = structuredClone(request)
      off.attacker.lightConeConditionals = { [key]: false }
      expect(kernel.actionDamage(request).damage.SKILL_HEAL!, cone.name).toBeGreaterThan(kernel.actionDamage(off).damage.SKILL_HEAL!)
    }
  })

  it('Destiny\'s Threads Forewoven gives more DMG at a higher superimposition', () => {
    const t = run(PRESERVATION, DestinysThreadsForewoven, DPS, 5)
    const request = t.requests.find((r) => r.attacker.characterId === idOf(PRESERVATION).characterId)!
    const s1 = structuredClone(request)
    s1.attacker.superimposition = 1
    expect(total(kernel.actionDamage(request))).toBeGreaterThan(total(kernel.actionDamage(s1)))
  })

  it('This Is Me! adds nothing to the Ultimate: the gap is Fribbels\'', () => {
    const t = run(PRESERVATION, ThisIsMe, DPS)
    const request = t.requests.find((r) => r.attacker.characterId === idOf(PRESERVATION).characterId)!
    const on = structuredClone(request)
    on.attacker.lightConeConditionals = { defScalingUltDmg: true }
    expect(total(kernel.actionDamage(on))).toBe(total(kernel.actionDamage(request)))
  })

  it('Amber raises DEF below half HP', () => {
    const t = run(PRESERVATION, Amber, DPS)
    const request = t.requests.find((r) => r.attacker.characterId === idOf(PRESERVATION).characterId)!
    expect(request.attacker.lightConeConditionals).toEqual({ hp50DefBuff: false })
    const low = structuredClone(request)
    low.attacker.lightConeConditionals = { hp50DefBuff: true }
    expect(kernel.actionDamage(low).stats.DEF).toBeGreaterThan(kernel.actionDamage(request).stats.DEF)
  })

  it('Concert for Two raises DMG with the shields held', () => {
    const t = run(PRESERVATION, ConcertForTwo, DPS)
    const request = t.requests.find((r) => r.attacker.characterId === idOf(PRESERVATION).characterId)!
    const full = structuredClone(request)
    full.attacker.lightConeConditionals = { teammateShieldStacks: 4 }
    const none = structuredClone(request)
    none.attacker.lightConeConditionals = { teammateShieldStacks: 0 }
    expect(total(kernel.actionDamage(full))).toBeGreaterThan(total(kernel.actionDamage(none)))
  })

  it('Journey, Forever Peaceful raises a shielded ally\'s DMG', () => {
    const t = run(PRESERVATION, JourneyForeverPeaceful, DPS)
    const { on, off } = flipped(t.requests, JourneyForeverPeaceful, PRESERVATION, 'ally', 'dmgBoost', true, false)
    expect(total(on)).toBeGreaterThan(total(off))
  })
})

describe('timeline cones on the real kernel', () => {
  const both = (wearer: string, cone: LightConeModule, opts: Parameters<typeof run>[4] = { cycles: 10, energy: 0 }) =>
    [run(wearer, cone, DPS, 5, opts), run(wearer, blank(cone), DPS, 5, opts)] as const

  it.each([
    [MeshingCogs, HARMONY], [FineFruit, ABUNDANCE], [SharedFeeling, ABUNDANCE], [QuidProQuo, ABUNDANCE], [DreamsMontage, ABUNDANCE],
  ] as const)('%o gives more Energy', (cone, wearer) => {
    // Dream's Montage needs the wearer's attacks to land on broken enemies: a breaker (Lingsha), more cycles.
    const [on, off] = both(cone === DreamsMontage ? 'Lingsha' : wearer, cone, cone === DreamsMontage ? { cycles: 20, energy: 0 } : undefined)
    expect(on.energy).toBeGreaterThan(off.energy)
  })

  it('Mediation and Multiplication move the turns earlier', () => {
    const [medOn, medOff] = both(HARMONY, Mediation)
    expect(medOn.turns[0]!.at).toBeLessThan(medOff.turns[0]!.at)
    // Multiplication, on a wearer that only uses Basic ATK: more turns in the same cycles.
    const [mulOn, mulOff] = both(ABUNDANCE, Multiplication, { skill: false })
    const mine = (r: Run) => r.turns.filter((t) => t.unit === 'me').map((t) => t.at)
    expect(mine(mulOn).reduce((a, b) => a + b, 0) / mine(mulOn).length).not.toBeCloseTo(mine(mulOff).reduce((a, b) => a + b, 0) / mine(mulOff).length, 6)
  })

  it('Defense and Pioneering heal more', () => {
    for (const cone of [Defense, Pioneering]) {
      const [on, off] = both(PRESERVATION, cone)
      expect(on.healed, cone.name).toBeGreaterThan(off.healed)
    }
  })

  it('We Are Wildfire lowers the damage taken', () => {
    const [on, off] = both(PRESERVATION, WeAreWildfire)
    expect(on.taken).toBeLessThan(off.taken)
  })
})
