import { describe, expect, it } from 'vitest'
import { KITS } from '../../kits'
import { buildResult } from '../../result/build'
import { KERNEL_ID } from '../../result/identity'
import { resultProblems } from '../../result/validate'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Every registered character, on its own standard build, through the whole of `nousr run`: scenario, battle with the real kernel, and a
 * result that keeps to its format. Two healthy teammates and a plain rotation; no number is checked here beyond being one. It is
 * what a kit's own tests cannot see: Sparxie passed all of hers and could not be run, because her Skill Points are fractions.
 */

/** A light cone every registry has. Its passive is for one Path; what matters here is the kit. */
const LIGHT_CONE = { id: '21018', superimposition: 1 }

const team = (character: string, version: number, target: string | undefined, aims: { skill: boolean, ultimate: boolean }) => {
  const at = (on: boolean) => (on && target !== undefined ? { target } : {})
  const others = [{ key: 'fuxuan', character: '1208' }, { key: 'dhpt', character: '1414' }].filter((m) => m.character !== character)
  return {
    format: 'nousr-scenario', version: 1, game_version: '4.7', name: character,
    battle: { mode: 'moc', cycles: 2, start: { energy: 0.5, skill_points: 3, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 't', name: 't',
      members: [
        { key: 'me', character, eidolon: 0, light_cone: LIGHT_CONE, relics: 'standard', ...(version > 0 && { ability_version: version }) },
        ...others.map((m) => ({ ...m, eidolon: 0, light_cone: LIGHT_CONE, relics: 'standard' })),
      ],
      policy: [
        { unit: 'me', use: 'ultimate', ...at(aims.ultimate) },
        { unit: 'me', use: 'skill', ...at(aims.skill), when: [{ what: 'team.skill_points', min: 1 }] },
        { unit: 'me', use: 'basic' },
        ...others.flatMap((m) => [{ unit: m.key, use: 'ultimate' }, { unit: m.key, use: 'basic' }]),
      ],
    }],
  }
}

describe('every registered character runs from scenario to result', { timeout: 60_000 }, () => {
  const kernel = new FribbelsKernel()
  it.each([...KITS.values()].map(({ name, kit }) => [name, kit] as const))('%s', (_name, kit) => {
    const ally = kit.characterId === '1208' ? 'dhpt' : 'fuxuan'
    const run = (skill: boolean, ultimate: boolean) => {
      const content = team(kit.characterId, kit.abilityVersions?.[0] ?? 0, ally, { skill, ultimate })
      const scenario = parseScenario(content)
      return { content, scenario, runs: runScenario(scenario, { kernel }) }
    }
    // A support's Skill, its Ultimate or both need an ally to aim at.
    let answer: ReturnType<typeof run> | undefined
    for (const [skill, ultimate] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      try {
        answer = run(skill, ultimate)
        break
      } catch (error) {
        if ((skill && ultimate) || !/target|ally/i.test((error as Error).message)) throw error
      }
    }
    if (answer === undefined) throw new Error('no aim worked')
    const { runs } = answer
    const generator = { nousr: '0.0.0', nousr_commit: '0'.repeat(40), kernel: KERNEL_ID }
    const result = buildResult({ ...answer, scenarioSha256: '0'.repeat(64), generator })
    expect(resultProblems(result)).toEqual([])
    expect(runs[0]!.result.actions.filter((a) => a.actor === 'me').length).toBeGreaterThan(1)
    expect(Number.isFinite(runs[0]!.result.totalDamage)).toBe(true)
  })
})
