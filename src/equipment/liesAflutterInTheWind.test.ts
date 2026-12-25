import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { FirmamentFrontlineGlamoth } from './firmamentFrontlineGlamoth'
import { BAMBOOZLE, LiesAflutterInTheWind, THEFT } from './liesAflutterInTheWind'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

const kit: Kit = {
  characterId: 'w',
  path: 'Nihility',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => {
    const hit = () => battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => hit()) },
        bare: { kind: 'basic', canUse: () => true, use: () => void hit() },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

function setup(spd = 100) {
  const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }] }) }
  const member = (key: string, lc: boolean, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd },
    kernel: { unit: { characterId: 'w', lightConeId: '23043', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(lc && { equipment: { lightCone: LiesAflutterInTheWind, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('w', true, spd), member('other', false, 100)],
    policy: [],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 0, techniques: false },
    kernel,
  })
  const actions: { debuffed: string[] }[] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const use = (key: string, name = 'basic') => battle.member(key).instance.actions[name]!.use()
  const on = (id: string) => battle.enemies.ids.filter((enemy) => battle.timeline.modifiers.has(enemy, id)).length
  const instance = battle.member('w').equipmentInstances[0]!
  const team = () => instance.teammateState!(battle.member('other'), battle.primary).lightConeConditionals
  const own = () => instance.attackerState!(battle.primary).lightConeConditionals
  let turn = 100
  const passEnemyTurns = () => {
    for (const unit of battle.enemies.ids) {
      const info = { unit, serial: turn++, index: turn, at: 0, cycle: 1 }
      battle.timeline.modifiers.tick(info, 'turnStart')
      battle.timeline.modifiers.tick(info, 'turnEnd')
    }
  }
  return { battle, use, on, team, own, actions, passEnemyTurns }
}

describe('Lies Dance on the Breeze', () => {
  it('is 23043, and Glamoth is set 311 with no behaviour', () => {
    expect([LiesAflutterInTheWind.id, FirmamentFrontlineGlamoth.setId, FirmamentFrontlineGlamoth.name]).toEqual(['23043', '311', 'Firmament Frontline: Glamoth'])
  })

  it('nothing before the wearer attacks', () => {
    const t = setup()
    expect([t.own(), t.team()]).toEqual([{ defPen: false }, { defPen: false, additionalDefPen: false }])
  })

  it('Bamboozle on every enemy after an attack, counted as that action\'s debuff; no Theft under 170', () => {
    const t = setup(169)
    t.use('w')
    expect([t.on(BAMBOOZLE), t.on(THEFT)]).toEqual([3, 0])
    expect(t.actions[0]!.debuffed).toHaveLength(3)
    expect([t.own(), t.team()]).toEqual([{ defPen: true }, { defPen: true, additionalDefPen: false }])
  })

  it('Theft as well at 170', () => {
    const t = setup(170)
    t.use('w')
    expect([t.on(BAMBOOZLE), t.on(THEFT)]).toEqual([3, 3])
    expect(t.team()).toEqual({ defPen: true, additionalDefPen: true })
  })

  it('not from a teammate\'s attack, nor from damage between actions', () => {
    const t = setup()
    t.use('other')
    t.use('w', 'bare')
    expect(t.on(BAMBOOZLE)).toBe(0)
  })

  it('lasts 2 enemy turns', () => {
    const t = setup(170)
    t.use('w')
    t.passEnemyTurns()
    expect([t.on(BAMBOOZLE), t.on(THEFT)]).toEqual([3, 3])
    t.passEnemyTurns()
    expect([t.on(BAMBOOZLE), t.on(THEFT)]).toEqual([0, 0])
  })
})
