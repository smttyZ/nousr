import { describe, expect, it } from 'vitest'
import type { DotType } from '../battle/dots'
import type { LightConeModule } from './equipment'
import { ReforgedRemembrance } from './reforgedRemembrance'
import { battleOf, idle, instanceOf, memberOf, recordingKernel, scriptedKit } from './setTestKit'

function setup() {
  const wearer = memberOf('w', scriptedKit('w'))
  wearer.equipment = { lightCone: ReforgedRemembrance as LightConeModule, sets: [] }
  const battle = battleOf([wearer, memberOf('a', scriptedKit('a'))], [idle('w'), idle('a')], recordingKernel().kernel, { enemyCount: 2 })
  const [first, second] = battle.enemies.ids as unknown as [never, never]
  const afflict = (id: string, types: DotType[], enemy = first, chance = 1) => {
    battle.dots.define(id, { types, deal: () => 0 })
    battle.applyDebuff({ id, target: enemy, source: 'a', chance })
  }
  const stacks = (enemy = first) => instanceOf(battle, 'w', 0).attackerState!(enemy)!.lightConeConditionals!.prophetStacks
  const basic = (key: string) => battle.member(key).instance.actions.basic!.use()
  return { battle, first, second, afflict, stacks, basic }
}

describe('Reforged Remembrance (23022)', () => {
  it('counts the types on the enemy being hit, and keeps those the wearer has dealt damage into', () => {
    const t = setup()
    expect(t.stacks()).toBe(0)
    t.afflict('x', ['windShear'])
    expect(t.stacks()).toBe(1)
    expect(t.stacks(t.second)).toBe(0)
    t.basic('w')
    expect(t.stacks(t.second)).toBe(1)
    t.afflict('y', ['bleed', 'burn', 'shock'], t.second)
    expect(t.stacks()).toBe(1)
    expect(t.stacks(t.second)).toBe(4)
    t.basic('w')
    expect(t.stacks()).toBe(4)
  })

  it('a teammate\'s damage earns nothing', () => {
    const t = setup()
    t.afflict('x', ['windShear'])
    t.basic('a')
    expect(t.stacks(t.second)).toBe(0)
  })

  it('a type seen with a chance counts at that chance', () => {
    const t = setup()
    t.afflict('x', ['burn'], t.first, 0.4)
    expect(t.stacks()).toBeCloseTo(0.4, 12)
    t.basic('w')
    expect(t.stacks(t.second)).toBeCloseTo(0.4, 12)
    expect(t.stacks()).toBeCloseTo(0.4 + 0.6 * 0.4, 12)
  })

  it('a hit that lands on an enemy only with a chance earns at that chance', () => {
    const t = setup()
    t.afflict('x', ['shock'])
    t.battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }] })
    expect(t.stacks(t.second)).toBeCloseTo(0.5, 12)
  })
})
