import { describe, expect, it } from 'vitest'
import { Adversarial } from '../../equipment/adversarial'
import { Arrows } from '../../equipment/arrows'
import { DartingArrow } from '../../equipment/dartingArrow'
import { createRegistry, type LightConeModule } from '../../equipment/equipment'
import { FinalVictor } from '../../equipment/finalVictor'
import { EQUIPMENT } from '../../equipment/index'
import { RaceToTheHorizon } from '../../equipment/raceToTheHorizon'
import { ReturnToDarkness } from '../../equipment/returnToDarkness'
import { RiverFlowsInSpring } from '../../equipment/riverFlowsInSpring'
import { SeeYouAtTheEnd } from '../../equipment/seeYouAtTheEnd'
import { SubscribeForMore } from '../../equipment/subscribeForMore'
import { AfterTheCharmonyFall } from '../../equipment/afterTheCharmonyFall'
import { ADreamScentedInWheat } from '../../equipment/aDreamScentedInWheat'
import { DataBank } from '../../equipment/dataBank'
import { GeniusesRepose } from '../../equipment/geniusesRepose'
import { LifeShouldBeCastToFlames } from '../../equipment/lifeShouldBeCastToFlames'
import { Passkey } from '../../equipment/passkey'
import { Sagacity } from '../../equipment/sagacity'
import { TheDayTheCosmosFell } from '../../equipment/theDayTheCosmosFell'
import { TheSeriousnessOfBreakfast } from '../../equipment/theSeriousnessOfBreakfast'
import { ALittleGetaway } from '../../equipment/aLittleGetaway'
import { LingeringTear } from '../../equipment/lingeringTear'
import { MushyShroomysAdventures } from '../../equipment/mushyShroomysAdventures'
import { SeeYouAtTheWorldsEnd } from '../../equipment/seeYouAtTheWorldsEnd'
import { Sneering } from '../../equipment/sneering'
import { TodaysGoodLuck } from '../../equipment/todaysGoodLuck'
import { TomorrowTogether } from '../../equipment/tomorrowTogether'
import { KITS } from '../../kits'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { DamageRequest, DamageResult } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Light cone batch B, each on a wearer of its Path, through `nousr run` with the real kernel: the module switches what it says,
 * and the request is worth what the text says against the same request without it.
 */

const CONES: LightConeModule[] = [
  Arrows, DartingArrow, Adversarial, SubscribeForMore, RiverFlowsInSpring, ReturnToDarkness, FinalVictor, SeeYouAtTheEnd, RaceToTheHorizon,
  DataBank, Passkey, Sagacity, GeniusesRepose, TheSeriousnessOfBreakfast, TheDayTheCosmosFell, AfterTheCharmonyFall,
  ADreamScentedInWheat, LifeShouldBeCastToFlames,
  Sneering, LingeringTear, MushyShroomysAdventures, TodaysGoodLuck, ALittleGetaway, TomorrowTogether, SeeYouAtTheWorldsEnd,
]
const equipment = createRegistry([
  ...[...EQUIPMENT.lightCones.values()].filter((m) => !CONES.some((c) => c.id === m.id)),
  ...EQUIPMENT.setsByName.values(),
  ...CONES,
])
const kernel = new FribbelsKernel()

const kitOf = (name: string) => {
  const found = [...KITS.values()].find((k) => k.name === name) ?? [...KITS.values()].find((k) => k.name.startsWith(name))
  if (!found) throw new Error(`no kit ${name}`)
  return found.kit
}

const cache = new Map<string, DamageRequest[]>()
const actionsOf = new Map<string, { actor: string, kind: string }[]>()

/** Every request of a run of the wearer (4 cycles, 3 enemies) with two teammates. */
function allRequestsOf(wearer: string, cone: string, superimposition = 1, mate = 'Fu Xuan'): DamageRequest[] {
  const key = `${wearer}|${cone}|${superimposition}`
    + (mate === 'Fu Xuan' ? '' : `|${mate}`)
  const known = cache.get(key)
  if (known) return known
  const requests: DamageRequest[] = []
  const recording = new FribbelsKernel()
  const price = recording.actionDamage.bind(recording)
  recording.actionDamage = (request: DamageRequest): DamageResult => {
    requests.push(structuredClone(request))
    return price(request)
  }
  const member = (id: string, name: string, lightCone?: string) => {
    const k = kitOf(name)
    const version = k.abilityVersions?.[0] ?? 0
    return {
      key: id, character: k.characterId, eidolon: 0, relics: 'standard', ...(version > 0 && { ability_version: version }),
      light_cone: { id: lightCone ?? '21018', superimposition: lightCone ? superimposition : 1 },
    }
  }
  const content = {
    format: 'nousr-scenario', version: 1, game_version: '4.7', name: 'batch-b',
    battle: { mode: 'moc', cycles: 4, start: { energy: 1, skill_points: 5, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 't', name: 't',
      members: [member('me', wearer, cone), member('mate', mate), member('other', wearer === 'Serval' ? 'Dan Heng' : 'Serval')],
      policy: [
        { unit: 'me', use: 'ultimate' },
        { unit: 'me', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'me', use: 'basic' },
        ...['mate', 'other'].flatMap((unit) => [{ unit, use: 'ultimate' }, { unit, use: 'basic' }]),
      ],
    }],
  }
  const runs = runScenario(parseScenario(content), { kernel: recording, equipment })
  expect(Number.isFinite(runs[0]!.result.totalDamage)).toBe(true)
  cache.set(key, requests)
  actionsOf.set(key, runs[0]!.result.actions)
  return requests
}

const isWearer = (id: string, wearer: string) => id === kitOf(wearer).characterId || id === `${kitOf(wearer).characterId}b1`

/** The requests priced with the wearer as the attacker. */
function requestsOf(wearer: string, cone: string, superimposition = 1): DamageRequest[] {
  const mine = allRequestsOf(wearer, cone, superimposition).filter((r) => isWearer(r.attacker.characterId, wearer))
  expect(mine.length).toBeGreaterThan(0)
  return mine
}

/** The first request that satisfies `where`. */
function first(requests: DamageRequest[], where: (r: DamageRequest) => boolean = () => true): DamageRequest {
  const found = requests.find(where)
  expect(found).toBeDefined()
  return found!
}

/** `request` priced after `change`. */
function changed(request: DamageRequest, change: (copy: DamageRequest) => void): DamageResult {
  const copy = structuredClone(request)
  change(copy)
  return kernel.actionDamage(copy)
}

const withSwitch = (request: DamageRequest, key: string, value: unknown) =>
  changed(request, (c) => { c.attacker.lightConeConditionals = { ...c.attacker.lightConeConditionals, [key]: value as number } })

const atLevel = (request: DamageRequest, level: number) => changed(request, (c) => { c.attacker.superimposition = level })

const gain = (on: DamageResult, off: DamageResult, ability: string) => on.damage[ability]! / off.damage[ability]! - 1

const T = { timeout: 180_000 }

describe('batch B Hunt light cones, real kernel', T, () => {
  it('Arrows: CRIT Rate 12% at S1 and 24% at S5, then gone', () => {
    for (const [level, value] of [[1, 0.12], [5, 0.24]] as const) {
      const r = first(requestsOf('Seele', '20000', level), (q) => q.attacker.lightConeConditionals?.critBuff === true)
      expect(r.attacker.lightConeConditionals).toEqual({ critBuff: true })
      expect(kernel.actionDamage(r).stats.CR - withSwitch(r, 'critBuff', false).stats.CR).toBeCloseTo(value, 6)
    }
    expect(requestsOf('Seele', '20000').some((r) => r.attacker.lightConeConditionals?.critBuff === false)).toBe(true)
  })

  it('Darting Arrow and Adversarial: Fribbels\' default would have given ATK and SPD the battle never has', () => {
    const atk = first(requestsOf('Seele', '20007'))
    expect(atk.attacker.lightConeConditionals).toEqual({ defeatedEnemyAtkBuff: false })
    expect(withSwitch(atk, 'defeatedEnemyAtkBuff', true).stats.ATK).toBeGreaterThan(kernel.actionDamage(atk).stats.ATK)
    const spd = first(requestsOf('Seele', '20014'))
    expect(spd.attacker.lightConeConditionals).toEqual({ defeatedEnemySpdBuff: false })
    expect(withSwitch(spd, 'defeatedEnemySpdBuff', true).stats.SPD).toBeGreaterThan(kernel.actionDamage(spd).stats.SPD)
  })

  it('Subscribe for More!: the extra DMG is on Basic ATK and Skill only', () => {
    const r = first(requestsOf('Seele', '21017'))
    const on = withSwitch(r, 'maxEnergyDmgBoost', true)
    const off = withSwitch(r, 'maxEnergyDmgBoost', false)
    expect(gain(on, off, 'BASIC')).toBeGreaterThan(0)
    expect(gain(on, off, 'SKILL')).toBeGreaterThan(0)
    expect(gain(on, off, 'ULT')).toBeCloseTo(0, 9)
    // The module sets it from the live Energy, which is below the maximum when a Skill or Basic ATK is priced here.
    expect(typeof r.attacker.lightConeConditionals?.maxEnergyDmgBoost).toBe('boolean')
  })

  it('River Flows in Spring: the injected SPD and DMG', () => {
    const mine = (b: { label?: string }) => b.label === 'River Flows in Spring'
    const r = first(requestsOf('Seele', '21024', 5), (q) => q.injectedBuffs?.some((b) => mine(b) && b.value === 0.24) === true)
    const on = kernel.actionDamage(r)
    const off = changed(r, (c) => { c.injectedBuffs = c.injectedBuffs!.filter((b) => !mine(b)) })
    expect(gain(on, off, 'BASIC')).toBeGreaterThan(0)
    expect(on.stats.SPD / off.stats.SPD).toBeGreaterThan(1.05)
    // The switch is off, so nothing is counted twice.
    expect(r.attacker.lightConeConditionals).toEqual({ spdDmgBuff: false })
  })

  it('Return to Darkness and See You at the End: Fribbels adds the stats by itself', () => {
    const dark = first(requestsOf('Seele', '21031'))
    expect(atLevel(dark, 5).stats.CR - atLevel(dark, 1).stats.CR).toBeCloseTo(0.12, 6)
    const end = first(requestsOf('Seele', '21062'))
    expect(atLevel(end, 5).stats.CD - atLevel(end, 1).stats.CD).toBeCloseTo(0.16, 6)
    expect(gain(atLevel(end, 5), atLevel(end, 1), 'SKILL')).toBeGreaterThan(gain(atLevel(end, 5), atLevel(end, 1), 'BASIC'))
  })

  it('Final Victor: CRIT DMG per stack, and ATK that Fribbels adds', () => {
    for (const [level, value] of [[1, 0.08], [5, 0.12]] as const) {
      const r = first(requestsOf('Seele', '21037', level), (q) => (q.attacker.lightConeConditionals?.goodFortuneStacks as number) > 0)
      expect(withSwitch(r, 'goodFortuneStacks', 4).stats.CD - withSwitch(r, 'goodFortuneStacks', 0).stats.CD).toBeCloseTo(4 * value, 6)
    }
    const r = first(requestsOf('Seele', '21037'))
    expect(atLevel(r, 5).stats.ATK).toBeGreaterThan(atLevel(r, 1).stats.ATK)
  })

  it('Race to the Horizon on Topaz: CRIT DMG from her Follow-Ups, and ATK that Fribbels adds', () => {
    for (const [level, value] of [[1, 0.03], [5, 0.05]] as const) {
      const r = first(requestsOf('Topaz & Numby', '22008', level), (q) => (q.attacker.lightConeConditionals?.fuaCdStacks as number) > 0)
      const stacks = r.attacker.lightConeConditionals!.fuaCdStacks as number
      expect(kernel.actionDamage(r).stats.CD - withSwitch(r, 'fuaCdStacks', 0).stats.CD).toBeCloseTo(stacks * value, 6)
    }
    const r = first(requestsOf('Topaz & Numby', '22008'))
    expect(atLevel(r, 5).stats.ATK).toBeGreaterThan(atLevel(r, 1).stats.ATK)
  })
})

describe('batch B Erudition light cones, real kernel', T, () => {
  it('Data Bank and A Dream Scented in Wheat: Fribbels adds them by itself', () => {
    const bank = first(requestsOf('Serval', '20006'))
    expect(gain(atLevel(bank, 5), atLevel(bank, 1), 'ULT')).toBeGreaterThan(0)
    expect(gain(atLevel(bank, 5), atLevel(bank, 1), 'BASIC')).toBeCloseTo(0, 9)
    const wheat = first(requestsOf('Serval', '21060'))
    expect(atLevel(wheat, 5).stats.CR - atLevel(wheat, 1).stats.CR).toBeCloseTo(0.08, 6)
    expect(gain(atLevel(wheat, 5), atLevel(wheat, 1), 'ULT')).toBeGreaterThan(gain(atLevel(wheat, 5), atLevel(wheat, 1), 'BASIC'))
  })

  it('Passkey: its Energy never puts the second Ultimate later (the amounts are in passkey.test.ts)', () => {
    const second = (cone: string, level: number) => {
      requestsOf('Serval', cone, level)
      const mine = actionsOf.get(`Serval|${cone}|${level}`)!.filter((a) => a.actor === 'me')
      return mine.map((a, i) => (a.kind === 'ultimate' ? i : -1)).filter((i) => i >= 0)[1]!
    }
    expect(second('20013', 5)).toBeLessThanOrEqual(second('20006', 1))
  })

  it('Sagacity: ATK at S1 24% and S5 48% of base, after the Ultimate only', () => {
    const run = requestsOf('Serval', '20020')
    expect(run.some((q) => q.attacker.lightConeConditionals?.postUltAtkBuff === false)).toBe(true)
    const r = first(run, (q) => q.attacker.lightConeConditionals?.postUltAtkBuff === true)
    const delta = (level: number) => atLevel(r, level).stats.ATK - changed(r, (c) => {
      c.attacker.superimposition = level
      c.attacker.lightConeConditionals = { postUltAtkBuff: false }
    }).stats.ATK
    expect(delta(5) / delta(1)).toBeCloseTo(2, 6)
  })

  it('Geniuses\' Repose and The Seriousness of Breakfast: Fribbels\' defaults would have counted kills', () => {
    const repose = first(requestsOf('Serval', '21020'))
    expect(repose.attacker.lightConeConditionals).toEqual({ defeatedEnemyCdBuff: false })
    expect(withSwitch(repose, 'defeatedEnemyCdBuff', true).stats.CD - kernel.actionDamage(repose).stats.CD).toBeCloseTo(0.24, 6)
    expect(atLevel(repose, 5).stats.ATK).toBeGreaterThan(atLevel(repose, 1).stats.ATK)
    const breakfast = first(requestsOf('Serval', '21027'))
    expect(breakfast.attacker.lightConeConditionals).toEqual({ defeatedEnemyAtkStacks: 0 })
    expect(withSwitch(breakfast, 'defeatedEnemyAtkStacks', 3).stats.ATK).toBeGreaterThan(kernel.actionDamage(breakfast).stats.ATK)
    expect(gain(atLevel(breakfast, 5), atLevel(breakfast, 1), 'BASIC')).toBeGreaterThan(0)
  })

  it('The Day The Cosmos Fell: CRIT DMG 20% and 40%, and ATK', () => {
    for (const [level, value] of [[1, 0.2], [5, 0.4]] as const) {
      const r = first(requestsOf('Serval', '21040', level), (q) => q.attacker.lightConeConditionals?.cdBuffActive === true)
      expect(kernel.actionDamage(r).stats.CD - withSwitch(r, 'cdBuffActive', false).stats.CD).toBeCloseTo(value, 6)
    }
    const r = first(requestsOf('Serval', '21040'))
    expect(atLevel(r, 5).stats.ATK).toBeGreaterThan(atLevel(r, 1).stats.ATK)
  })

  it('After the Charmony Fall: SPD after the Ultimate, and Break Effect', () => {
    for (const level of [1, 5]) {
      const r = first(requestsOf('Serval', '21045', level), (q) => q.attacker.lightConeConditionals?.spdBuff === true)
      expect(kernel.actionDamage(r).stats.SPD).toBeGreaterThan(withSwitch(r, 'spdBuff', false).stats.SPD)
    }
    const r = first(requestsOf('Serval', '21045'))
    expect(atLevel(r, 5).stats.BE - atLevel(r, 1).stats.BE).toBeCloseTo(0.28, 6)
  })

  it('Life Should Be Cast to Flames on Anaxa: implanted DMG and DEF reduction, and for a teammate', () => {
    const r = first(requestsOf('Anaxa', '23041'), (q) => q.attacker.lightConeConditionals?.dmgBoost === true)
    const on = kernel.actionDamage(r)
    expect(gain(on, withSwitch(r, 'dmgBoost', false), 'SKILL')).toBeGreaterThan(0)
    expect(gain(on, withSwitch(r, 'defPen', false), 'SKILL')).toBeGreaterThan(0)
    const team = allRequestsOf('Anaxa', '23041').find((q) => !isWearer(q.attacker.characterId, 'Anaxa')
      && q.teammates?.some((m) => isWearer(m.characterId, 'Anaxa') && m.lightConeConditionals?.defPen === true))
    expect(team).toBeDefined()
    const off = changed(team!, (c) => { c.teammates!.find((m) => isWearer(m.characterId, 'Anaxa'))!.lightConeConditionals!.defPen = false })
    const full = kernel.actionDamage(team!)
    expect(Object.keys(full.damage).some((a) => full.damage[a]! > off.damage[a]!)).toBe(true)
  })
})

describe('batch B Elation light cones, real kernel', T, () => {
  const sneer = (b: { label?: string }) => b.label === 'Sneering'

  it('Sneering on Sparxie: the injected Elation raises Elation Skill DMG, Fribbels\' own switch is off', () => {
    for (const level of [1, 5]) {
      const r = first(requestsOf('Sparxie', '20023', level), (q) => q.injectedBuffs?.some(sneer) === true)
      expect(r.attacker.lightConeConditionals).toEqual({ elationBuff: false })
      const off = changed(r, (c) => { c.injectedBuffs = c.injectedBuffs!.filter((b) => !sneer(b)) })
      expect(gain(kernel.actionDamage(r), off, 'ELATION_SKILL')).toBeGreaterThan(0)
    }
    expect(requestsOf('Sparxie', '20023').some((q) => q.injectedBuffs?.some(sneer) !== true)).toBe(true)
  })

  it('Lingering Tear: CRIT DMG 20% and 40%', () => {
    for (const [level, value] of [[1, 0.2], [5, 0.4]] as const) {
      const r = first(requestsOf('Sparxie', '20024', level))
      expect(withSwitch(r, 'cdBuff', true).stats.CD - withSwitch(r, 'cdBuff', false).stats.CD).toBeCloseTo(value, 6)
    }
  })

  it('Mushy Shroomy\'s Adventures: Elation vulnerability for the wearer and a teammate', () => {
    for (const [level, value] of [[1, 0.06], [5, 0.1]] as const) {
      const r = first(requestsOf('Sparxie', '21064', level), (q) => q.attacker.lightConeConditionals?.elationVulnerability === true)
      expect(gain(kernel.actionDamage(r), withSwitch(r, 'elationVulnerability', false), 'ELATION_SKILL')).toBeCloseTo(value, 6)
    }
    const team = allRequestsOf('Sparxie', '21064').find((q) => !isWearer(q.attacker.characterId, 'Sparxie')
      && q.teammates?.some((m) => isWearer(m.characterId, 'Sparxie') && m.lightConeConditionals?.elationVulnerability === true))
    expect(team).toBeDefined()
    const r = first(requestsOf('Sparxie', '21064'))
    expect(atLevel(r, 5).stats.ELATION! - atLevel(r, 1).stats.ELATION!).toBeCloseTo(0.08, 6)
  })

  it('Today\'s Good Luck: Elation per stack, and CRIT Rate', () => {
    for (const [level, value] of [[1, 0.12], [5, 0.2]] as const) {
      const r = first(requestsOf('Sparxie', '21065', level), (q) => (q.attacker.lightConeConditionals?.elationStacks as number) > 0)
      expect(withSwitch(r, 'elationStacks', 2).stats.ELATION! - withSwitch(r, 'elationStacks', 0).stats.ELATION!).toBeCloseTo(2 * value, 6)
    }
    const r = first(requestsOf('Sparxie', '21065'))
    expect(atLevel(r, 5).stats.CR - atLevel(r, 1).stats.CR).toBeCloseTo(0.08, 6)
  })

  it('A Little Getaway: Elation, and DEF ignore on Elation Skills only', () => {
    const r = first(requestsOf('Sparxie', '21066'))
    const on = kernel.actionDamage(r)
    const off = withSwitch(r, 'elationSkillDefPen', false)
    expect(gain(on, off, 'ELATION_SKILL')).toBeGreaterThan(0)
    expect(gain(on, off, 'BASIC')).toBeCloseTo(0, 9)
    expect(atLevel(r, 5).stats.ELATION! - atLevel(r, 1).stats.ELATION!).toBeCloseTo(0.2, 6)
  })

  it('Tomorrow, Together: Elation for the wearer and a teammate after the Ultimate, and CRIT DMG', () => {
    for (const [level, value] of [[1, 0.08], [5, 0.12]] as const) {
      const r = first(requestsOf('Sparxie', '22007', level), (q) => q.attacker.lightConeConditionals?.elationBuff === true)
      expect(kernel.actionDamage(r).stats.ELATION! - withSwitch(r, 'elationBuff', false).stats.ELATION!).toBeCloseTo(value, 6)
    }
    const team = allRequestsOf('Sparxie', '22007').find((q) => !isWearer(q.attacker.characterId, 'Sparxie')
      && q.teammates?.some((m) => isWearer(m.characterId, 'Sparxie') && m.lightConeConditionals?.elationBuff === true))
    expect(team).toBeDefined()
    const off = changed(team!, (c) => { c.teammates!.find((m) => isWearer(m.characterId, 'Sparxie'))!.lightConeConditionals!.elationBuff = false })
    expect(kernel.actionDamage(team!).stats.ELATION! - off.stats.ELATION!).toBeCloseTo(0.08, 6)
    const r = first(requestsOf('Sparxie', '22007'))
    expect(atLevel(r, 5).stats.CD - atLevel(r, 1).stats.CD).toBeCloseTo(0.12, 6)
  })

  it('See You at the World\'s End!: Fribbels counts Elation characters and Aha', () => {
    const cd = (mate: string, level: number) => {
      const r = first(allRequestsOf('Sparxie', '22009', level, mate), (q) => isWearer(q.attacker.characterId, 'Sparxie'))
      const at = (on: number) => atLevel(r, on).stats.CD
      return at(5) - at(1)
    }
    // S1 to S5: 4% per Elation character (Sparxie alone, then with Aha) and 8% for Aha.
    expect(cd('Fu Xuan', 1)).toBeCloseTo(0.04, 6)
    expect(cd('Aeon', 1)).toBeCloseTo(2 * 0.04 + 0.08, 6)
  })
})
