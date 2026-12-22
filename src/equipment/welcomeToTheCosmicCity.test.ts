import { describe, expect, it } from 'vitest'
import type { Kit } from '../kits/kit'
import { battleOf, memberOf, policyOf, recordingKernel } from './setTestKit'
import { WelcomeToTheCosmicCity } from './welcomeToTheCosmicCity'

/** An Elation wearer (by default Silver Wolf LV.999's id, whose Ultimate targets herself) with actions used by hand. */
const wearerKit = (characterId: string, path: Kit['path']): Kit => ({
  characterId,
  path,
  element: 'Imaginary',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: Object.fromEntries(
      (['basic', 'skill', 'ultimate'] as const).map((use) => [use, {
        kind: use,
        canUse: () => true,
        use: () => battle.performAction(self.key, use, use, () => {}),
      }]),
    ),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

function setup(options: { superimposition?: number, id?: string, path?: Kit['path'] } = {}) {
  const member = memberOf('w', wearerKit(options.id ?? '1506', options.path ?? 'Elation'))
  member.kernel.unit.superimposition = options.superimposition ?? 1
  member.equipment = { lightCone: WelcomeToTheCosmicCity, sets: [] }
  const ally = memberOf('ally', wearerKit('1506', 'Elation'))
  const battle = battleOf([member, ally], policyOf('w', []), recordingKernel().kernel)
  battle.elation.start()
  const before = battle.elation.punchline
  const gained = () => battle.elation.punchline - before
  const use = (name: string, key = 'w') => battle.member(key).instance.actions[name]!.use()
  const state = () => battle.member('w').equipmentInstances[0]!.attackerState!(battle.enemies.ids[0]!)
  return { battle, gained, use, state }
}

describe('Welcome to the Cosmic City', () => {
  it('gains Punchline by superimposition when the wearer uses the Ultimate, before the Ultimate does anything', () => {
    for (const [superimposition, points] of [[1, 20], [2, 25], [3, 30], [4, 35], [5, 40]] as const) {
      const t = setup({ superimposition })
      const at: number[] = []
      t.battle.timeline.bus.on('actionStarted', () => at.push(t.gained()))
      t.use('ultimate')
      expect(t.gained()).toBe(points)
      expect(at).toEqual([points])
    }
  })

  it('triggers once, and again after exactly 3 Basic ATKs of the wearer', () => {
    const t = setup()
    t.use('ultimate')
    t.use('ultimate')
    expect(t.gained()).toBe(20)
    t.use('basic')
    t.use('basic')
    t.use('skill')
    t.use('basic', 'ally')
    t.use('ultimate')
    expect(t.gained()).toBe(20)
    t.use('basic')
    t.use('ultimate')
    expect(t.gained()).toBe(40)
    t.use('ultimate')
    expect(t.gained()).toBe(40)
  })

  it('does not count Basic ATKs from before the first Ultimate', () => {
    const t = setup()
    for (let i = 0; i < 3; i++) t.use('basic')
    t.use('ultimate')
    t.use('ultimate')
    expect(t.gained()).toBe(20)
  })

  it('takes nothing from an ally using an Ultimate', () => {
    const t = setup()
    t.use('ultimate', 'ally')
    expect(t.gained()).toBe(0)
  })

  it('ignores DEF on Elation DMG for an Elation wearer only', () => {
    expect(setup().state()).toEqual({ lightConeConditionals: { elationDefPen: true } })
    expect(setup({ path: 'Harmony' }).state()).toEqual({ lightConeConditionals: { elationDefPen: false } })
  })

  it('gives no Punchline to a wearer whose Ultimate it does not know to be on themselves, or of another path', () => {
    for (const options of [{ id: '1502' }, { path: 'Harmony' as const }]) {
      const t = setup(options)
      t.use('ultimate')
      expect(t.gained()).toBe(0)
    }
  })
})
