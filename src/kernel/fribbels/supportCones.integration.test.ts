import { describe, expect, it } from 'vitest'
import { AGroundedAscent } from '../../equipment/aGroundedAscent'
import { BeforeDawn } from '../../equipment/beforeDawn'
import { createRegistry, type LightConeModule } from '../../equipment/equipment'
import { IfTimeWereAFlower } from '../../equipment/ifTimeWereAFlower'
import { IncessantRain } from '../../equipment/incessantRain'
import { EQUIPMENT } from '../../equipment/index'
import { IntoTheUnreachableVeil } from '../../equipment/intoTheUnreachableVeil'
import { LongMayRainbowsAdornTheSky } from '../../equipment/longMayRainbowsAdornTheSky'
import { MakeTheWorldClamor } from '../../equipment/makeTheWorldClamor'
import { RiseAndSing } from '../../equipment/riseAndSing'
import { SheAlreadyShutHerEyes } from '../../equipment/sheAlreadyShutHerEyes'
import { ThoughWorldsApart } from '../../equipment/thoughWorldsApart'
import { KITS } from '../../kits'
import { buildResult } from '../../result/build'
import { KERNEL_ID } from '../../result/identity'
import { resultProblems } from '../../result/validate'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { DamageRequest, DamageResult } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The ten light cones of the support batch, each on its usual wearer, through `nousr run` with the real kernel: the battle
 * switches the effect on, and the switched-on request is worth what the text says against the same request with it off.
 */

const CONES: LightConeModule[] = [
  IncessantRain, MakeTheWorldClamor, BeforeDawn, SheAlreadyShutHerEyes, AGroundedAscent, IntoTheUnreachableVeil,
  IfTimeWereAFlower, LongMayRainbowsAdornTheSky, ThoughWorldsApart, RiseAndSing,
]
const equipment = createRegistry([
  ...[...EQUIPMENT.lightCones.values()].filter((m) => !CONES.some((c) => c.id === m.id)),
  ...EQUIPMENT.setsByName.values(),
  ...CONES,
])
const kernel = new FribbelsKernel()

const idOf = (name: string) => {
  const found = [...KITS.values()].find((k) => k.name.startsWith(name))
  if (!found) throw new Error(`no kit ${name}`)
  return found.kit
}

/** Runs the wearer with two teammates and returns every request the kernel was asked, once the result has checked out. */
function run(wearer: string, cone: string, mates: [string, string], superimposition = 1): DamageRequest[] {
  const kit = idOf(wearer)
  const requests: DamageRequest[] = []
  const recording = new FribbelsKernel()
  const price = recording.actionDamage.bind(recording)
  recording.actionDamage = (request: DamageRequest): DamageResult => {
    requests.push(structuredClone(request))
    return price(request)
  }
  const member = (key: string, name: string, lightCone: { id: string, superimposition: number }) => {
    const k = idOf(name)
    const version = k.abilityVersions?.[0] ?? 0
    return { key, character: k.characterId, eidolon: 0, light_cone: lightCone, relics: 'standard', ...(version > 0 && { ability_version: version }) }
  }
  let failure: unknown
  for (const [skill, ultimate] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const at = (on: boolean) => (on ? { target: 'mate' } : {})
    const content = {
      format: 'nousr-scenario', version: 1, game_version: '4.7', name: kit.characterId,
      battle: { mode: 'moc', cycles: 4, start: { energy: 1, skill_points: 5, techniques: true } },
      enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
      teams: [{
        id: 't', name: 't',
        members: [
          member('me', wearer, { id: cone, superimposition }),
          member('mate', mates[0], { id: '21018', superimposition: 1 }),
          member('other', mates[1], { id: '21018', superimposition: 1 }),
        ],
        policy: [
          { unit: 'me', use: 'ultimate', ...at(ultimate) },
          { unit: 'me', use: 'skill', ...at(skill), when: [{ what: 'team.skill_points', min: 1 }] },
          { unit: 'me', use: 'basic' },
          ...['mate', 'other'].flatMap((unit) => [{ unit, use: 'ultimate' }, { unit, use: 'basic' }]),
        ],
      }],
    }
    requests.length = 0
    try {
      const scenario = parseScenario(content)
      const runs = runScenario(scenario, { kernel: recording, equipment })
      const generator = { nousr: '0.0.0', nousr_commit: '0'.repeat(40), kernel: KERNEL_ID }
      expect(resultProblems(buildResult({ content, scenario, runs, scenarioSha256: '0'.repeat(64), generator }))).toEqual([])
      expect(Number.isFinite(runs[0]!.result.totalDamage)).toBe(true)
      return requests
    } catch (error) {
      if (!/target|ally/i.test((error as Error).message)) throw error
      failure = error
    }
  }
  throw failure
}

const wearerId = (name: string) => idOf(name).characterId
/** The wearer's entry in a request: the attacker, or one of the teammates. */
const entry = (request: DamageRequest, id: string) =>
  request.attacker.characterId === id ? request.attacker : request.teammates!.find((t) => t.characterId === id)!

/** The first request with the switch on for the wearer as attacker (or as a teammate), and the same request with it off. */
function onAndOff(requests: DamageRequest[], id: string, key: string, as: 'attacker' | 'teammate', on: unknown = true, off: unknown = false) {
  const found = requests.filter((r) => (r.attacker.characterId === id) === (as === 'attacker') && entry(r, id)?.lightConeConditionals?.[key] === on)
  expect(found.length).toBeGreaterThan(0)
  const request = found[0]!
  const without = structuredClone(request)
  entry(without, id).lightConeConditionals![key] = off as boolean
  return { found, on: kernel.actionDamage(request), off: kernel.actionDamage(without) }
}

const gain = (on: DamageResult, off: DamageResult, ability: string) => on.damage[ability]! / off.damage[ability]! - 1

describe('the support light cones on their usual wearers', { timeout: 120_000 }, () => {
  it('Incessant Rain on Silver Wolf: Aether Code and, from 3 debuffs, CRIT Rate', () => {
    // Her buffed version's kernel id.
    const id = '1006b1'
    const requests = run('Silver Wolf', '23007', ['Fu Xuan', 'Dan Heng'])
    const cr = onAndOff(requests, id, 'enemy3DebuffsCrBoost', 'attacker')
    expect(cr.on.stats.CR - cr.off.stats.CR).toBeCloseTo(0.12, 6)
    const code = onAndOff(requests, id, 'targetCodeDebuff', 'attacker')
    expect(gain(code.on, code.off, 'BASIC')).toBeGreaterThan(0)
    const team = onAndOff(requests, id, 'targetCodeDebuff', 'teammate')
    expect(Math.max(...Object.keys(team.on.damage).map((a) => team.on.damage[a]! - team.off.damage[a]!))).toBeGreaterThan(0)
  })

  it('Make the World Clamor on Serval: Ultimate DMG only', () => {
    const t = onAndOff(run('Serval', '21013', ['Fu Xuan', 'Dan Heng']), wearerId('Serval'), 'ultDmgBuff', 'attacker')
    expect(gain(t.on, t.off, 'ULT')).toBeGreaterThan(0)
    expect(gain(t.on, t.off, 'SKILL')).toBeCloseTo(0, 9)
  })

  it('Before Dawn on Jing Yuan: Lightning-Lord consumes Somnus Corpus', () => {
    const t = onAndOff(run('Jing Yuan', '23010', ['Fu Xuan', 'Dan Heng']), wearerId('Jing Yuan'), 'fuaDmgBoost', 'attacker')
    expect(gain(t.on, t.off, 'FUA')).toBeGreaterThan(0)
    expect(gain(t.on, t.off, 'SKILL')).toBeCloseTo(0, 9)
  })

  it('She Already Shut Her Eyes on Fu Xuan: for her and for a teammate', () => {
    const id = wearerId('Fu Xuan')
    const requests = run('Fu Xuan', '23011', ['Serval', 'Dan Heng'])
    for (const as of ['attacker', 'teammate'] as const) {
      const t = onAndOff(requests, id, 'hpLostDmgBuff', as)
      expect(gain(t.on, t.off, 'BASIC')).toBeGreaterThan(0)
    }
  })

  it('A Grounded Ascent on Sunday: Hymn reaches the attacker from the teammate entry', () => {
    const id = wearerId('Sunday')
    const requests = run('Sunday', '23034', ['Jing Yuan', 'Fu Xuan'])
    const t = onAndOff(requests, id, 'dmgBuffStacks', 'teammate', 1, 0)
    expect(gain(t.on, t.off, 'BASIC')).toBeGreaterThan(0)
    // Three stacks are worth three times one, and reach Lightning-Lord's hits too.
    const three = onAndOff(requests, id, 'dmgBuffStacks', 'teammate', 3, 0)
    const one = structuredClone(three.found[0]!)
    entry(one, id).lightConeConditionals!.dmgBuffStacks = 1
    const single = kernel.actionDamage(one)
    for (const ability of ['BASIC', 'FUA']) {
      expect(three.on.damage[ability]! - three.off.damage[ability]!).toBeGreaterThan(0)
      expect((three.on.damage[ability]! - three.off.damage[ability]!) / (single.damage[ability]! - three.off.damage[ability]!)).toBeCloseTo(3, 6)
    }
  })

  it('A Grounded Ascent on a wearer that is not Sunday: Hymn still reaches the attacker', () => {
    const id = wearerId('Tribbie')
    const request = run('Tribbie', '23034', ['Jing Yuan', 'Fu Xuan']).find((r) => r.attacker.characterId !== id)!
    const at = (stacks: number) => {
      const copy = structuredClone(request)
      entry(copy, id).lightConeConditionals = { dmgBuffStacks: stacks }
      return kernel.actionDamage(copy)
    }
    expect(gain(at(3), at(0), 'BASIC')).toBeGreaterThan(0)
  })

  it('Into the Unreachable Veil on The Herta: Skill and Ultimate DMG', () => {
    const t = onAndOff(run('The Herta', '23037', ['Fu Xuan', 'Dan Heng']), wearerId('The Herta'), 'skillUltDmgBoost', 'attacker')
    expect(gain(t.on, t.off, 'ULT')).toBeGreaterThan(0)
    expect(gain(t.on, t.off, 'SKILL')).toBeGreaterThan(0)
    expect(gain(t.on, t.off, 'BASIC')).toBeCloseTo(0, 9)
  })

  it('If Time Were a Flower on Tribbie: CRIT DMG for her and for a teammate', () => {
    const id = wearerId('Tribbie')
    const requests = run('Tribbie', '23038', ['Jing Yuan', 'Fu Xuan'])
    for (const as of ['attacker', 'teammate'] as const) {
      const t = onAndOff(requests, id, 'presage', as)
      expect(t.on.stats.CD - t.off.stats.CD).toBeCloseTo(0.48, 6)
    }
  })

  it('Long May Rainbows on Hyacine: DMG received after Little Ica\'s Skill', () => {
    const id = wearerId('Hyacine')
    const requests = run('Hyacine', '23042', ['Jing Yuan', 'Fu Xuan'])
    const t = onAndOff(requests, id, 'vulnerability', 'teammate')
    expect(gain(t.on, t.off, 'BASIC')).toBeCloseTo(0.18, 6)
    onAndOff(requests, id, 'vulnerability', 'attacker')
  })

  it('Though Worlds Apart on Dan Heng PT: the injected DMG is worth what Fribbels\' own switch is', () => {
    const id = wearerId('Dan Heng')
    const requests = run('Dan Heng', '23051', ['Serval', 'Fu Xuan'])
    // Serval has no summon: 24% and nothing more.
    // The battle merges a teammate's injected buffs into the request's own list.
    const isMine = (b: { label?: string }) => b.label?.startsWith('Though Worlds Apart') === true
    const all = (r: DamageRequest) => r.injectedBuffs ?? []
    const found = requests.find((r) => r.attacker.characterId === wearerId('Serval') && all(r).some(isMine))
    expect(found).toBeDefined()
    expect(all(found!).filter(isMine).map((b) => b.value)).toEqual([0.24])
    const stripped = (dmgBoost: boolean) => {
      const copy = structuredClone(found!)
      copy.injectedBuffs = copy.injectedBuffs?.filter((b) => !isMine(b))
      entry(copy, id).lightConeConditionals!.dmgBoost = dmgBoost
      return kernel.actionDamage(copy)
    }
    const injected = kernel.actionDamage(found!)
    expect(gain(injected, stripped(false), 'BASIC')).toBeGreaterThan(0)
    expect(injected.damage.BASIC).toBeCloseTo(stripped(true).damage.BASIC!, 6)
    // His own hits have the summon part (the Souldragon) when it is on the field.
    const own = requests.flatMap((r) => (r.attacker.characterId === id ? all(r).filter(isMine).map((b) => +b.value.toFixed(9)) : []))
    expect(own.length).toBeGreaterThan(0)
    expect(own.every((v) => v === 0.24 || v === 0.36)).toBe(true)
  })

  it('Rise and Sing on Robin Summeretto: the SPD the pricing reads', () => {
    const id = wearerId('Robin')
    const requests = run('Robin', '23063', ['Jing Yuan', 'Fu Xuan'])
    for (const as of ['attacker', 'teammate'] as const) {
      const t = onAndOff(requests, id, 'newMelodySpdBuff', as)
      expect(t.on.stats.SPD).toBeGreaterThan(t.off.stats.SPD)
    }
  })
})
