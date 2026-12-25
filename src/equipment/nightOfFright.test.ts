import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import type { Kit } from '../kits/kit'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, KernelBuild } from '../kernel/types'
import { atkStacksId, NightOfFright } from './nightOfFright'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const kernel: DamageKernel = { actionDamage: () => fakeResult({ BASIC: [{ damage: 1, scaling: 1 }] }, { ...ZERO_STATS, OHB: 0.2 }) }

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {}) },
      ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const member = (key: string, maxHp: number, superimposition = 1): MemberSetup => ({
  key,
  kit: ally,
  eidolon: 0,
  affinitiveEidolon: false,
  stats: { maxHp, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: key, lightConeId: 'none', eidolon: 0, superimposition }, build: noBuild },
  ...(key === 'w' && { equipment: { lightCone: NightOfFright, sets: [] } }),
})

function setup(superimposition = 1) {
  const battle = new Battle({
    members: [member('w', 10_000, superimposition), member('a', 8000), member('b', 4000)],
    policy: ['w', 'a', 'b'].map((unit) => ({ unit, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const act = (who: string, action = 'ultimate') => battle.member(who).instance.actions[action]!.use()
  const module = () => battle.member('w').equipmentInstances[0]!
  const stacks = (unit: string) => battle.timeline.modifiers.get(unit, atkStacksId('w'))?.stacks ?? 0
  const heal = (unit: string, source = 'w') => battle.party.heal(unit, 100, source)
  return { battle, healed, act, module, stacks, heal }
}

describe('Night of Fright', () => {
  it('heals the lowest HP percentage for 10% to 14% of that ally\'s Max HP, with Outgoing Healing, on any ally\'s Ultimate', () => {
    for (const [s, share] of [[1, 0.1], [2, 0.11], [3, 0.12], [4, 0.13], [5, 0.14]] as const) {
      const t = setup(s)
      t.battle.party.takeDamage('a', 4000, 'enemy1')
      t.battle.party.takeDamage('b', 1000, 'enemy1')
      t.act('b')
      // a is at 50%, b at 75%.
      expect(t.healed.map((h) => [h.unit, h.amount + h.overheal, h.source])).toEqual([['a', expect.closeTo(share * 8000 * 1.2, 6), 'w']])
    }
  })

  it('answers the wearer\'s own Ultimate, not a Basic ATK or a Skill; ties go left', () => {
    const t = setup()
    t.act('a', 'basic')
    t.act('a', 'skill')
    expect(t.healed).toEqual([])
    t.act('w')
    expect(t.healed.map((h) => h.unit)).toEqual(['w'])
  })

  it('stacks ATK to 5 on the healed ally for 2 of its turns, from the wearer\'s heals only', () => {
    const t = setup()
    t.heal('a', 'b')
    expect(t.stacks('a')).toBe(0)
    for (let i = 1; i <= 7; i++) {
      t.heal('a')
      expect(t.stacks('a')).toBe(Math.min(5, i))
    }
    expect(t.battle.timeline.modifiers.get('a', atkStacksId('w'))!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: 'a' })
  })

  it('gives the kernel the attacker\'s own stacks, for the wearer and for a teammate', () => {
    const t = setup()
    t.heal('a')
    t.heal('a')
    t.heal('w')
    expect(t.module().attackerState!('enemy1').lightConeConditionals).toEqual({ atkBuffStacks: 1 })
    expect(t.module().teammateState!(t.battle.member('a'), 'enemy1').lightConeConditionals).toEqual({ atkBuffStacks: 2 })
    expect(t.module().teammateState!(t.battle.member('b'), 'enemy1').lightConeConditionals).toEqual({ atkBuffStacks: 0 })
  })

  it('does nothing once the wearer is down', () => {
    const t = setup()
    t.battle.party.takeDamage('w', 20_000, 'enemy1')
    t.act('a')
    expect(t.healed).toEqual([])
  })
})
