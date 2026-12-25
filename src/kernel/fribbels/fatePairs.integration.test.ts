import { describe, expect, it } from 'vitest'
import type { DamageRequest } from '../types'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * The two pairs whose Joint Follow-Up ATKs need both characters, with both real kits and the real kernel: Gilgamesh and Saber, Rin
 * Tohsaka and Archer. The kits' own tests use a stand-in for the partner.
 */

const run = (first: string, second: string, cones: [string, string], policy: object[], kernel = new FribbelsKernel()) => {
  const scenario = parseScenario({
    format: 'nousr-scenario', version: 1, game_version: '4.7', name: `${first} and ${second}`,
    battle: { mode: 'moc', cycles: 5, start: { energy: 0.5, skill_points: 5, techniques: true } },
    enemies: { profile: 'generic-moc', counts: [3], weaknesses: 'all' },
    teams: [{
      id: 't', name: 't',
      members: [
        { key: 'a', character: first, eidolon: 0, light_cone: { id: cones[0], superimposition: 1 }, relics: 'standard' },
        { key: 'b', character: second, eidolon: 0, light_cone: { id: cones[1], superimposition: 1 }, relics: 'standard' },
        { key: 'fuxuan', character: '1208', eidolon: 0, light_cone: { id: '21018', superimposition: 1 }, relics: 'standard' },
        { key: 'hyacine', character: '1409', eidolon: 0, light_cone: { id: '21018', superimposition: 1 }, relics: 'standard' },
      ],
      policy: [...policy, ...['fuxuan', 'hyacine'].flatMap((unit) => [{ unit, use: 'ultimate' }, { unit, use: 'basic' }])],
    }],
  })
  return runScenario(scenario, { kernel })[0]!.result
}

/** The kernel without "the DMG dealt becomes 200%". */
class WithoutTheBoost extends FribbelsKernel {
  override actionDamage(request: DamageRequest) {
    return super.actionDamage({ ...request, injectedBuffs: (request.injectedBuffs ?? []).filter((b) => b.stat !== 'FINAL_DMG') })
  }
}

const plain = (unit: string) => [
  { unit, use: 'ultimate' },
  { unit, use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
  { unit, use: 'basic' },
]

describe('pairs with a Joint Follow-Up ATK', { timeout: 60_000 }, () => {
  it('Gilgamesh and Saber: one joint attack per 8 attacks of theirs, both halves dealt, and her next Ultimate hits harder', () => {
    const result = run('1509', '1014', ['23062', '23045'], [...plain('a'), ...plain('b')])
    const theirs = result.actions.filter((x) => x.actor === 'a' || x.actor === 'b')
    const joints = theirs.filter((x) => x.action === 'joint_attack')
    const others = theirs.filter((x) => x.action !== 'joint_attack')
    expect(joints.length).toBeGreaterThan(0)
    expect(joints.length).toBe(Math.floor(others.length / 8))
    for (const joint of joints) expect(joint.damage).toBeGreaterThan(0)
    // The same battle without the boost: her first Ultimate after each joint attack is twice as strong, and nothing else changes.
    const plainRun = run('1509', '1014', ['23062', '23045'], [...plain('a'), ...plain('b')], new WithoutTheBoost())
    let boosted = false
    let seen = 0
    for (const [i, x] of result.actions.entries()) {
      const ratio = x.damage / plainRun.actions[i]!.damage
      const hers = x.actor === 'b' && x.action === 'ultimate'
      if (hers && boosted) {
        seen += 1
        // A little under 2 when it also breaks: Break DMG is not Ultimate DMG.
        expect(ratio).toBeGreaterThan(1.9)
        expect(ratio).toBeLessThan(2 + 1e-9)
      } else if (x.damage > 0) expect(ratio).toBeCloseTo(1, 9)
      if (hers) boosted = false
      if (x.action === 'joint_attack') boosted = true
    }
    expect(seen).toBeGreaterThan(1)
  })

  it('Rin and Archer: his Skill casts set off her joint attack, at most once until her turn ends', () => {
    const result = run('1508', '1015', ['23061', '23046'], [...plain('a'), ...plain('b')])
    const names = result.actions.filter((x) => x.actor === 'a' || x.actor === 'b').map((x) => `${x.actor}.${x.action}`)
    const joints = names.flatMap((n, i) => (n === 'a.joint_attack' ? [i] : []))
    expect(joints.length).toBeGreaterThan(0)
    for (const i of joints) expect(names[i - 1]).toBe('b.skill')
    for (const [n, i] of joints.entries()) {
      if (n === 0) continue
      expect(names.slice(joints[n - 1]! + 1, i).some((x) => x.startsWith('a.') && x !== 'a.ultimate')).toBe(true)
    }
  })
})
