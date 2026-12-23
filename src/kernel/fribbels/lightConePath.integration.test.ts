import { describe, expect, it } from 'vitest'
import { getGameMetadata } from '../../../vendor/hsr-optimizer/src/lib/state/gameMetadata'
import { lightConePath } from '../../equipment/lightConePaths'
import { runScenario } from '../../run/run'
import { parseScenario } from '../../scenario/load'
import { FribbelsKernel } from './fribbelsKernel'

describe('a light cone for another Path than the wearer\'s', () => {
  const kernel = new FribbelsKernel()

  it('the table of Paths is the kernel\'s, for every light cone it has', () => {
    const cones = Object.entries(getGameMetadata().lightCones)
    expect(cones.length).toBeGreaterThan(150)
    expect(cones.filter(([id, { path }]) => lightConePath(id) !== path)).toEqual([])
    expect(lightConePath('none')).toBeUndefined()
  })

  it('gives its base stats, does nothing else, and the run says so', () => {
    const run = (character: string, cone: string) => {
      const scenario = parseScenario({
        format: 'nousr-scenario', version: 1, game_version: '4.7', name: 'x',
        battle: { mode: 'moc', cycles: 2, start: { energy: 0.5, skill_points: 3, techniques: true } },
        enemies: { profile: 'generic-moc', counts: [1], weaknesses: 'all' },
        teams: [{
          id: 't', name: 't',
          members: [{ key: 'a', character, eidolon: 0, light_cone: { id: cone, superimposition: 1 }, relics: 'standard' }],
          policy: [{ unit: 'a', use: 'ultimate' }, { unit: 'a', use: 'basic' }],
        }],
      })
      return runScenario(scenario, { kernel })
    }
    // Acheron (Nihility) with Aventurine's light cone (Preservation), whose switches the kernel does not have for her.
    const wrong = run('1308', '23023')
    const note = wrong[0]!.warnings.filter((w) => w.code === 'light-cone-path-mismatch')
    expect(note).toEqual([expect.objectContaining({ severity: 'info', member: 'a', message: expect.stringMatching(/Preservation.*Nihility/) as string })])
    expect(wrong[0]!.result.totalDamage).toBeGreaterThan(0)
    const right = run('1308', '23024')
    expect(right[0]!.warnings.filter((w) => w.code === 'light-cone-path-mismatch')).toEqual([])
  })
})
