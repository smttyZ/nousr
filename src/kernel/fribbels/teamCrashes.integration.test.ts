import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { repoPath } from '../../paths'
import { buildResult } from '../../result/build'
import { resultProblems } from '../../result/validate'
import { RunError, runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import type { ScenarioFile } from '../../scenario/types'
import type { DamageRequest, ScenarioKernel } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Ordinary teams that used to stop with an internal error, run through the real kernel. The light cone (Memory's Curtain Never
 * Falls) only gives base stats to most of them; it is there because every member needs one.
 */

type TeamFile = ScenarioFile['teams'][number]

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const member = (key: string, character: string, eidolon: number): TeamFile['members'][number] => ({
  key, character, eidolon, relics: 'standard', light_cone: { id: '24005', superimposition: 1 },
})

function run(members: TeamFile['members'], policy: TeamFile['policy'], using: ScenarioKernel = kernel) {
  const file: ScenarioFile = {
    format: 'nousr-scenario',
    version: 1,
    game_version: '4.7',
    battle: { mode: 'moc', cycles: 6, start: { energy: 1, skill_points: 5, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3] },
    teams: [{ id: 't', members, policy }],
  }
  const scenario = parseScenario(file)
  const runs = runScenario(scenario, { kernel: using })
  return buildResult({
    runs, scenario, content: file as unknown as Record<string, unknown>, scenarioSha256: 'a'.repeat(64), generator: { nousr: '1', nousr_commit: null, kernel: 'k' },
  })
}

const withCerydra = (character: string, eidolon: number, using?: ScenarioKernel) =>
  run([member('x', character, eidolon), member('cer', '1412', eidolon)], [
    { unit: 'x', use: 'ultimate' },
    { unit: 'cer', use: 'ultimate', target: 'x' },
    { unit: 'x', use: 'skill' },
    { unit: 'x', use: 'basic' },
    { unit: 'cer', use: 'skill', target: 'x' },
    { unit: 'cer', use: 'basic' },
  ], using)

describe('teams with Cerydra', () => {
  it.each([0, 6])("Phainon E%i: her copy of a Stardeath that used the last Scourge does nothing", (eidolon) => {
    const r = withCerydra('1408', eidolon)
    expect(r.runs[0]!.by_member.reduce((sum, m) => sum + m.damage, 0)).toBeGreaterThan(0)
    expect(resultProblems(r)).toEqual([])
  })

  it.each([0, 4, 6])("Hyacine E%i: the kernel counts Cerydra's SPD +20 on her, as the timeline does", (eidolon) => {
    const r = withCerydra('1409', eidolon)
    expect(r.runs[0]!.by_member.reduce((sum, m) => sum + m.damage, 0)).toBeGreaterThan(0)
  })
})

describe("Cerydra's SPD +20 on a character with a memosprite", () => {
  // Aglaea's damage reads the memosprite's SPD as well as hers, so a buff that reached both would be counted twice.
  it.each(['1402', '1409'])('is on the character %s alone', (character) => {
    const requests: DamageRequest[] = []
    const recording: ScenarioKernel = Object.create(kernel, {
      actionDamage: { value: (request: DamageRequest) => (requests.push(request), kernel.actionDamage(request)) },
    })
    withCerydra(character, 0, recording)
    const spd = (r: DamageRequest) => (r.injectedBuffs ?? []).filter((b) => b.label === 'Cerydra Vici SPD')
    const mine = requests.filter((r) => r.attacker.characterId.startsWith(character) && spd(r).length > 0)
    expect(mine.length).toBeGreaterThan(0)
    for (const r of mine) expect(spd(r)).toMatchObject([{ value: 20, target: 'self' }])
    const without = { ...mine[0]!, injectedBuffs: mine[0]!.injectedBuffs!.filter((b) => b.label !== 'Cerydra Vici SPD') }
    expect(kernel.actionDamage(mine[0]!).stats.SPD - kernel.actionDamage(without).stats.SPD).toBeCloseTo(20, 9)
  })
})

describe('a policy target that is missing or wrong', () => {
  it("is the scenario's problem, named with its team", () => {
    const bronya = [member('x', '1212', 0), member('bro', '1101', 0)]
    const policy = (target?: string): TeamFile['policy'] => [
      { unit: 'x', use: 'basic' }, { unit: 'bro', use: 'skill', ...(target !== undefined && { target }) }, { unit: 'bro', use: 'basic' },
    ]
    expect(() => run(bronya, policy())).toThrow(RunError)
    expect(() => run(bronya, policy())).toThrow('team "t": bro\'s Skill needs a target')
    expect(() => run(bronya, policy('x'))).not.toThrow()
    // Seele attacks an enemy, and the rule names an ally.
    const seele = [member('see', '1102', 0), member('x', '1212', 0)]
    expect(() => run(seele, [{ unit: 'see', use: 'basic', target: 'x' }, { unit: 'x', use: 'basic' }])).toThrow(RunError)
  })

  // Running every kit without a target would take minutes, and a kit added later would be missed. This reads their source instead.
  it('is a PolicyError in every kit', () => {
    const dir = repoPath('src/kits')
    const plain = readdirSync(dir)
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .flatMap((name) => readFileSync(join(dir, name), 'utf8').split('\n').map((line, i) => ({ at: `${name}:${i + 1}`, line })))
      .filter(({ line }) => /throw new Error\(.*(needs a (standing )?"?target|target "\$\{|cannot target|can only target|is not an enemy)/.test(line))
      .map(({ at }) => at)
    expect(plain).toEqual([])
  })
})
