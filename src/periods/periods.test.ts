import { describe, expect, it } from 'vitest'
import { Battle, type BattleSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { createPeriodRegistry, MOC_2026_11_SURVIVAL_OF_THE_FITTEST, PERIODS, resolvePeriod, SurvivalOfTheFittest } from './index'

const kit = (path: Kit['path']): Kit => ({
  characterId: 'x',
  path,
  element: 'Fire',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

function setup(paths: Kit['path'][]): BattleSetup {
  return {
    members: paths.map((path, i) => ({ key: `m${i}`, kit: kit(path), eidolon: 0, affinitiveEidolon: false, technique: false, stats: { ...ZERO_STATS, maxHp: 1000, def: 100, baseSpd: 100 + i }, kernel: { unit: {} as never, build: {} as never } })),
    policy: [],
    profile: loadEnemyProfile('generic-moc'),
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0.5, skillPoints: 3, techniques: false },
    kernel: { damage: () => fakeResult({}) } as never,
    period: SurvivalOfTheFittest,
  }
}

describe('the period registry', () => {
  it('knows the current period by its id', () => {
    expect(resolvePeriod(MOC_2026_11_SURVIVAL_OF_THE_FITTEST, PERIODS)).toBe(SurvivalOfTheFittest)
    expect(MOC_2026_11_SURVIVAL_OF_THE_FITTEST).toBe('moc-2026-11-survival-of-the-fittest')
  })

  it('stops on an unknown id and lists the known ones', () => {
    const two = createPeriodRegistry([SurvivalOfTheFittest, { id: 'other', name: 'Other', create: () => {} }])
    expect(() => resolvePeriod('nope', two)).toThrow('unknown period "nope" (known periods: moc-2026-11-survival-of-the-fittest, other)')
    expect(() => resolvePeriod('nope', createPeriodRegistry([]))).toThrow('known periods: none')
  })

  it('refuses a duplicate id', () => {
    expect(() => createPeriodRegistry([SurvivalOfTheFittest, SurvivalOfTheFittest])).toThrow(/registered twice/)
  })
})

describe('Survival of the Fittest', () => {
  /** Runs a battle where each member uses a Basic ATK every turn and, with `ultimate`, m0 also uses its Ultimate on its first turn. */
  function play(paths: Kit['path'][], options: { period?: boolean, cycles?: number, ultimate?: boolean } = {}) {
    let ulted = false
    const acting = (path: Kit['path']): Kit => ({
      ...kit(path),
      create: (battle, self) => ({
        actions: {
          basic: {
            kind: 'basic',
            canUse: () => true,
            use: () => {
              if (self.key === 'm0' && options.ultimate && !ulted) {
                ulted = true
                battle.performAction(self.key, 'ultimate', 'ultimate', () => {})
              }
              battle.performAction(self.key, 'basic', 'basic', () => {})
            },
          },
        },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }),
    })
    const { period, ...base } = setup(paths)
    const battle = new Battle({
      ...base,
      members: base.members.map((m, i) => ({ ...m, kit: acting(paths[i]!) })),
      policy: base.members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
      cycles: options.cycles ?? 1,
      ...(options.period !== false && { period: period! }),
    })
    const { bus } = battle.timeline
    const gains: Array<{ amount: number, by?: string }> = []
    const instants: Array<{ at: number, punchline: number, extra: boolean }> = []
    bus.on('punchlineChanged', (e) => gains.push({ amount: e.after - e.before, ...(e.by !== undefined && { by: e.by }) }))
    bus.on('ahaInstantStart', (e) => instants.push({ at: battle.timeline.now, ...e }))
    battle.run()
    return { battle, gains, fixed: instants.filter((i) => i.extra), regular: instants.filter((i) => !i.extra) }
  }

  it('gives Aha one extra turn with a fixed 20 Punchline at the start of every cycle', () => {
    const { fixed } = play(['Elation', 'Harmony'], { cycles: 3 })
    expect(fixed).toEqual([0, 150, 250].map((at) => ({ at, punchline: 20, extra: true })))
    expect(play(['Elation', 'Harmony'], { cycles: 3, period: false }).fixed).toEqual([])
  })

  it('gives the team 5 Punchline for each ally Ultimate, whoever uses it, and nothing for other actions', () => {
    for (const paths of [['Elation', 'Harmony'], ['Harmony', 'Elation']] as Kit['path'][][]) {
      expect(play(paths, { ultimate: true }).gains.filter((g) => g.by !== undefined)).toEqual([{ amount: 5, by: 'm0' }])
      expect(play(paths, { ultimate: true, period: false }).gains.filter((g) => g.by !== undefined)).toEqual([])
      expect(play(paths).gains.filter((g) => g.by !== undefined)).toEqual([])
    }
  })

  it('does nothing for a team with no Elation character', () => {
    const paths: Kit['path'][] = ['Destruction', 'Hunt', 'Harmony', 'Nihility']
    const { battle, gains, fixed } = play(paths, { ultimate: true, cycles: 3 })
    expect([battle.elation.active, gains, fixed]).toEqual([false, [], []])
  })
})
