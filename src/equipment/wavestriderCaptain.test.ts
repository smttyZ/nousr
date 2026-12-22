import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import type { SetPieces } from './equipment'
import { WavestriderCaptain, wavestriderModifierId } from './wavestriderCaptain'

const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const Stub: Kit = {
  characterId: 's',
  path: 'Destruction',
  element: 'Physical',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: 'skill' | 'ultimate', body: () => void) => ({ kind, canUse: () => true, use: () => battle.performAction(self.key, name, kind, body) })
    return {
      actions: {
        buff: act('buff', 'skill', () => battle.timeline.modifiers.apply({ id: 'x', target: 'w', source: self.key })),
        double: act('double', 'skill', () => {
          battle.timeline.modifiers.apply({ id: 'x', target: 'w', source: self.key })
          battle.party.heal('w', 1, self.key)
        }),
        other: act('other', 'skill', () => battle.timeline.modifiers.apply({ id: 'y', target: self.key, source: self.key })),
        ultimate: act('ultimate', 'ultimate', () => {}),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup(pieces: SetPieces = 4) {
  const member = (key: string) => ({
    key,
    kit: Stub,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 100, baseSpd: 100 },
    kernel: { unit: { characterId: 's', lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === 'w' && { equipment: { lightCone: { kind: 'lightCone' as const, id: 'x', name: 'x', create: () => ({}) }, sets: [{ module: WavestriderCaptain, pieces }] } }),
  })
  const battle = new Battle({ members: [member('w'), member('o')], policy: [], profile: loadEnemyProfile('generic-moc'), enemyCount: 1, weaknesses: 'all', cycles: 1, start: { energy: 0, skillPoints: 3, techniques: false }, kernel: { actionDamage: () => fakeResult({}) } })
  const act = (who: string, what: string) => battle.member(who).instance.actions[what]!.use()
  const on = () => battle.member('w').equipmentInstances[1]?.attackerState?.('enemy1').setConditionals?.['Wavestrider Captain']
  const atk = () => battle.timeline.modifiers.get('w', wavestriderModifierId('w'))
  return { battle, act, on, atk }
}

describe('Wavestrider Captain', () => {
  it('2 Help from two teammate abilities gives the ATK when he uses his Ultimate, for 1 turn', () => {
    const t = setup()
    t.act('o', 'buff')
    t.act('w', 'ultimate')
    expect(t.on()).toBe(false)
    t.act('o', 'buff')
    expect(t.on()).toBe(false)
    t.act('w', 'ultimate')
    expect(t.on()).toBe(true)
    expect(t.atk()!.turnsLeft).toBe(1)
    t.battle.timeline.grantExtraTurn('w')
    t.battle.timeline.step(() => {})
    expect(t.on()).toBe(false)
  })

  it('consumes the Help: the next Ultimate alone gives nothing', () => {
    const t = setup()
    t.act('o', 'buff')
    t.act('o', 'buff')
    t.act('w', 'ultimate')
    t.battle.timeline.modifiers.remove('w', wavestriderModifierId('w'))
    t.act('w', 'ultimate')
    expect(t.on()).toBe(false)
  })

  it('one ability counts once, and an ability that does not touch him not at all', () => {
    const t = setup()
    t.act('o', 'double')
    t.act('o', 'other')
    t.act('w', 'ultimate')
    expect(t.on()).toBe(false)
  })

  it('2 pieces do nothing here', () => {
    const t = setup(2)
    t.act('o', 'buff')
    t.act('o', 'buff')
    t.act('w', 'ultimate')
    expect(t.on()).toBeUndefined()
  })
})
