import { describe, expect, it } from 'vitest'
import { KITS } from '../../kits'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { DamageRequest, DamageResult } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Damage that equipment adds, in whole battles of the characters who would wear it, with the real kernel. */

function run(character: string, cone: string, superimposition: number, aims: { skill: boolean, ultimate: boolean }, cycles = 4, team = ['1202', '1105']) {
  const kernel = new FribbelsKernel()
  const asked: Array<{ request: DamageRequest, result: DamageResult }> = []
  const price = kernel.actionDamage.bind(kernel)
  kernel.actionDamage = (request) => {
    const result = price(request)
    asked.push({ request: structuredClone(request), result })
    return result
  }
  const mates = team.filter((id) => id !== character)
  const at = (on: boolean) => (on ? { target: 'mate0' } : {})
  const member = (key: string, id: string, light_cone: { id: string, superimposition: number }) => ({ key, character: id, eidolon: 0, light_cone, relics: 'standard' })
  const plain = { id: '20001', superimposition: 1 }
  const scenario = parseScenario({
    format: 'nousr-scenario', version: 1, game_version: '4.7', name: character,
    battle: { mode: 'moc', cycles, start: { energy: 1, skill_points: 5, techniques: false } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 't', name: 't',
      members: [member('me', character, { id: cone, superimposition }), ...mates.map((id, i) => member(`mate${i}`, id, plain))],
      policy: [
        { unit: 'me', use: 'ultimate', ...at(aims.ultimate) },
        { unit: 'me', use: 'skill', ...at(aims.skill), when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'me', use: 'basic' },
        ...mates.flatMap((_id, i) => [...(cycles > 4 ? [{ unit: `mate${i}`, use: 'ultimate' }] : []), { unit: `mate${i}`, use: 'basic' }]),
      ],
    }],
  })
  const { result } = runScenario(scenario, { kernel })[0]!
  const added = asked.filter(({ request }) => request.extraHits?.some((h) => h.id.startsWith(`lightcone.${cone}`)))
  return { result, added }
}
const aimed = (character: string, cone: string, s: number, cycles?: number, team?: string[]) => {
  let failure: unknown
  for (const [skill, ultimate] of [[false, false], [true, false], [false, true], [true, true]] as const) {
    try {
      return run(character, cone, s, { skill, ultimate }, cycles, team)
    } catch (error) {
      if (!/target|ally/i.test((error as Error).message)) throw error
      failure = error
    }
  }
  throw failure
}
const ofPath = (path: string) => [...KITS.values()].filter(({ kit }) => kit.path === path).map(({ name, kit }) => [`${name} ${kit.characterId}`, kit.characterId] as const)

describe('This Is Me! (21030)', { timeout: 120_000 }, () => {
  it.each(ofPath('Preservation'))('%s: DEF damage in the Ultimate, if it attacks', (_name, id) => {
    const { result, added } = aimed(id, '21030', 5)
    expect(result.actions.filter((a) => a.actor === 'me' && a.kind === 'ultimate').length).toBeGreaterThan(0)
    if (id === '1104') {
      // Gepard's Ultimate is a Shield.
      expect(added).toEqual([])
      return
    }
    expect(added.length).toBeGreaterThan(0)
    for (const { request, result: { hits, stats } } of added) {
      const copy = request.extraHits!.findIndex((h) => h.id === 'lightcone.21030.def')
      const ult = hits.ULT![0]!
      // The Ultimate's own hit and the added damage differ only in the base damage.
      const perPoint = hits.EXTRA![copy]!.damage / stats.DEF
      // The Trailblazer's Ultimate is 100% of ATK and 150% of DEF together; the others' scale on one stat.
      const bases = id === '8003' || id === '8004' ? [stats.ATK + 1.5 * stats.DEF] : [stats.ATK, stats.HP, stats.DEF].map((stat) => ult.scaling! * stat)
      expect(Math.min(...bases.map((base) => Math.abs(ult.damage / base / perPoint - 1)))).toBeLessThan(1e-9)
    }
  })
})

describe('Long May Rainbows Adorn the Sky (23042)', { timeout: 120_000 }, () => {
  it.each(ofPath('Remembrance'))('%s: the memosprite deals it', (_name, id) => {
    const { added } = aimed(id, '23042', 1, 15, ['1409', '1208', '1414'])
    expect(added.length).toBeGreaterThan(0)
    for (const { result } of added) expect(result.hits.EXTRA!.every((h) => Number.isFinite(h.damage) && h.damage > 0)).toBe(true)
  })
})
