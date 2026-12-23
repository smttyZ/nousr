import { describe, expect, it } from 'vitest'
import { EQUIPMENT } from '../../equipment'
import { lightConePath } from '../../equipment/lightConePaths'
import type { Kit } from '../../kits/kit'
import { buildResult } from '../../result/build'
import { KERNEL_ID } from '../../result/identity'
import { resultProblems } from '../../result/validate'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import { FribbelsKernel } from './fribbelsKernel'
import gameData from '../../../vendor/hsr-optimizer/src/data/game_data.json'

/**
 * Every light cone of the game on a character of its Path, through the whole of `nousr run`. No number is checked beyond being one: it
 * catches a light cone that is missing from the registry, one under a wrong id, and one that stops a real battle.
 */

/** A plain character of each Path. `aim`: its Skill and Ultimate need an ally. */
const WEARER: Partial<Record<Kit['path'], { character: string, aim?: true }>> = {
  Abundance: { character: '1105', aim: true },
  Destruction: { character: '1107' },
  Elation: { character: '1501' },
  Erudition: { character: '1103' },
  Harmony: { character: '1202', aim: true },
  Hunt: { character: '1206' },
  Nihility: { character: '1106' },
  Preservation: { character: '1104' },
  Remembrance: { character: '1402' },
}

/** Patience Is All You Need prices its DoT for a Lightning wearer only. */
const OWN_WEARER: Record<string, { character: string, aim?: true }> = { 23006: { character: '1005' } }

/** Light cones that refuse their own Path until equipment can add a hit (docs/open-design-questions.md). */
const REFUSED = new Set(['20018', '21029', '21030'])

const run = (id: string) => {
  const wearer = OWN_WEARER[id] ?? WEARER[lightConePath(id)!]!
  const at = wearer.aim ? { target: 'dhpt' } : {}
  const other = { eidolon: 0, light_cone: { id: '21016', superimposition: 1 }, relics: 'standard' }
  const content = {
    format: 'nousr-scenario', version: 1, game_version: '4.7', name: id,
    battle: { mode: 'moc', cycles: 2, start: { energy: 0.5, skill_points: 3, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 't', name: 't',
      members: [
        { key: 'me', character: wearer.character, eidolon: 0, light_cone: { id, superimposition: 5 }, relics: 'standard' },
        { key: 'fuxuan', character: '1208', ...other },
        { key: 'dhpt', character: '1414', ...other },
      ],
      policy: [
        { unit: 'me', use: 'ultimate', ...at },
        { unit: 'me', use: 'skill', ...at, when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'me', use: 'basic' },
        ...['fuxuan', 'dhpt'].flatMap((unit) => [{ unit, use: 'ultimate' }, { unit, use: 'basic' }]),
      ],
    }],
  }
  const scenario = parseScenario(content)
  return { content, scenario, runs: runScenario(scenario, { kernel }) }
}
const kernel = new FribbelsKernel()

describe('every light cone runs on a character of its Path', { timeout: 60_000 }, () => {
  const cones = Object.entries(gameData.lightCones as Record<string, { name: string, path: string }>)

  it('the registry has every light cone of the game, under its own name', () => {
    expect(cones.filter(([id]) => !EQUIPMENT.lightCones.has(id)).map(([id, { name }]) => `${id} ${name}`)).toEqual([])
    expect(cones.length).toBe(172)
  })

  it.each(cones.map(([id, { name }]) => [id, name] as const))('%s %s', (id) => {
    if (REFUSED.has(id)) {
      expect(() => run(id)).toThrow(/not modelled/)
      return
    }
    const answer = run(id)
    const { result, warnings } = answer.runs[0]! as (typeof answer.runs)[0] & { warnings?: unknown }
    expect(JSON.stringify(warnings ?? [])).not.toContain('light-cone-path-mismatch')
    const generator = { nousr: '0.0.0', nousr_commit: '0'.repeat(40), kernel: KERNEL_ID }
    expect(resultProblems(buildResult({ ...answer, scenarioSha256: '0'.repeat(64), generator }))).toEqual([])
    expect(result.actions.filter((a) => a.actor === 'me').length).toBeGreaterThan(1)
    expect(Number.isFinite(result.totalDamage) && result.totalDamage > 0).toBe(true)
  })
})
