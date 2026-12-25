import { describe, expect, it } from 'vitest'
import type { Battle, MemberSetup } from '../battle/battle'
import type { Kit } from '../kits/kit'
import { battleOf, idle, memberOf, policyOf, recordingKernel, scriptedKit } from './setTestKit'
import type { Step } from './setTestKit'
import { UponTheFirstEchoOfAha } from './uponTheFirstEchoOfAha'

/** A Skill that puts a mark on each of `targets`. */
const mark = (...targets: string[]): Step => ({
  use: 'skill',
  attack: false,
  effect: (battle, self) => {
    for (const target of targets) battle.timeline.modifiers.apply({ id: `test.mark:${self}`, target, source: self })
  },
})

const elation = (key: string, script: Step[] = []): Kit => ({ ...scriptedKit(key, script), path: 'Elation' })

const wearing = (kit: Kit, key: string, superimposition = 1): MemberSetup => {
  const member = memberOf(key, kit)
  return {
    ...member,
    kernel: { ...member.kernel, unit: { ...member.kernel.unit, superimposition } },
    equipment: { lightCone: UponTheFirstEchoOfAha, sets: [] },
  }
}

function setup(script: Step[], options: { superimposition?: number, path?: 'Harmony', second?: Step[] } = {}) {
  const kit = options.path ? scriptedKit('me', script) : elation('me', script)
  const battle = battleOf(
    [
      wearing(kit, 'me', options.superimposition),
      options.second ? wearing(elation('a', options.second), 'a') : memberOf('a', scriptedKit('a')),
      memberOf('b', scriptedKit('b')),
    ],
    [idle('me'), idle('a'), idle('b')],
    recordingKernel().kernel,
  )
  if (!options.path) battle.elation.start()
  const before = battle.elation.punchline
  let serial = 0
  const act = (key: string, use: 'basic' | 'skill' | 'ultimate') => battle.member(key).instance.actions[use]!.use()
  /** A turn of `unit` with `body` in it. */
  const turn = (unit: string, body: () => void = () => {}) => {
    serial += 1
    const info = { unit, serial: 100 + serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.modifiers.tick(info, 'turnStart')
    body()
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  return { battle, act, turn, punchline: () => battle.elation.punchline - before }
}

const on = (battle: Battle, key = 'me', attacker = 'a') => {
  const instance = battle.member(key).equipmentInstances[0]!
  const own = instance.attackerState!('enemy1').lightConeConditionals!.teamDefPen
  const team = instance.teammateState!(battle.member(attacker), 'enemy1').lightConeConditionals!.teamDefPen
  expect(own).toBe(team)
  return own
}

describe('Upon the First Echo of "Aha"', () => {
  it('has no DEF ignore until a Skill on one other ally, then keeps it and gains Punchline by superimposition', () => {
    for (const [superimposition, gain] of [[1, 10], [2, 12], [3, 14], [4, 16], [5, 18]] as const) {
      const t = setup([mark('a')], { superimposition })
      expect(on(t.battle)).toBe(false)
      t.act('me', 'skill')
      expect([t.punchline(), on(t.battle)]).toEqual([gain, true])
      for (let i = 0; i < 5; i++) t.turn('me')
      expect(on(t.battle)).toBe(true)
    }
  })

  it('refuses a superimposition outside 1 to 5', () => {
    expect(() => setup([], { superimposition: 6 })).toThrow(/superimposition must be 1 to 5/)
  })

  it('does not fire on a Skill on herself, on two allies or on nobody, nor on a Basic ATK, nor off the Elation path', () => {
    for (const script of [[mark('me')], [mark('a', 'b')], [mark()], [{ ...mark('a'), use: 'basic' as const }]]) {
      const t = setup(script)
      t.act('me', script[0]!.use)
      expect([t.punchline(), on(t.battle)]).toEqual([0, false])
    }
    const harmony = setup([mark('a')], { path: 'Harmony' })
    harmony.act('me', 'skill')
    expect([harmony.punchline(), on(harmony.battle)]).toEqual([0, false])
  })

  it('counts a Skill that puts itself on the wearer and on one ally, and one that heals or shields one', () => {
    for (const script of [
      mark('me', 'a'),
      { use: 'skill', attack: false, effect: (b: Battle) => b.party.heal('a', 1, 'me') } as Step,
      { use: 'skill', attack: false, effect: (b: Battle) => b.party.setShield('a', 'k', 1, 'me') } as Step,
    ]) {
      const t = setup([script])
      t.act('me', 'skill')
      expect(t.punchline()).toBe(10)
    }
  })

  it('has a gap of 1 turn: a Skill every turn triggers it every other turn', () => {
    const script = Array.from({ length: 5 }, () => mark('a'))
    const battle = battleOf([wearing(elation('me', script), 'me'), memberOf('a', scriptedKit('a'))], [...policyOf('me', script), idle('a')], recordingKernel().kernel, { cycles: 5 })
    const gained: boolean[] = []
    let now = 0
    battle.timeline.bus.on('punchlineChanged', ({ before, after, by }) => { if (by === 'me' && after - before === 10) now += 1 })
    battle.timeline.bus.on('actionUsed', ({ actor, action }) => {
      if (actor === 'me' && action === 'skill') {
        gained.push(now > 0)
        now = 0
      }
    })
    battle.run()
    expect(gained).toEqual([true, false, true, false, true])
  })

  it('does not stack: only the first of two wearers reports it', () => {
    const t = setup([mark('b')], { second: [mark('b')] })
    t.act('a', 'skill')
    expect([on(t.battle, 'me'), on(t.battle, 'a', 'b')]).toEqual([false, true])
    t.act('me', 'skill')
    expect([on(t.battle, 'me'), on(t.battle, 'a', 'b')]).toEqual([true, false])
  })

  it('is off while the wearer is down', () => {
    const t = setup([mark('a')])
    t.act('me', 'skill')
    t.battle.party.takeDamage('me', 1e12, 'enemy1')
    expect(on(t.battle)).toBe(false)
  })
})
