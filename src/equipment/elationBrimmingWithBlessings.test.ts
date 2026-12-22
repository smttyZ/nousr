import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import type { Kit, KitAction } from '../kits/kit'
import { TrailblazerElation } from '../kits/trailblazerElation'
import { ElationBrimmingWithBlessings } from './elationBrimmingWithBlessings'
import { lightConeWithoutBehaviour } from './equipment'

const profile = loadEnemyProfile('generic-moc')
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const ID = 'lightcone.24006.elation:w'

/** A wearer whose actions leave one trace each. */
const caster: Kit = {
  characterId: 'caster',
  path: 'Elation',
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => {
    const me = self.key
    const { timeline, party } = battle
    const mark = (unit: string) => timeline.modifiers.apply({ id: `mark:${unit}`, target: unit, source: me })
    const act = (kind: 'basic' | 'skill' | 'ultimate', body: () => void): KitAction => ({
      kind,
      canUse: () => true,
      use: () => battle.performAction(me, kind, kind, body),
    })
    const attack = () => battle.attack({ attacker: me, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return {
      actions: {
        basicBuff: act('basic', () => mark('a')),
        buff: act('skill', () => mark('a')),
        heal: act('skill', () => void party.heal('a', 10, me)),
        energy: act('skill', () => void party.gainEnergy('a', 10)),
        advance: act('skill', () => timeline.advance('a', 0.5)),
        both: act('skill', () => { mark('a'); mark('b') }),
        selfSkill: act('skill', () => mark(me)),
        selfUlt: act('ultimate', () => mark(me)),
        ultAndSelf: act('ultimate', () => { mark(me); mark('b') }),
        hit: act('skill', () => { mark('a'); attack() }),
        downs: act('skill', () => { mark('a'); party.takeDamage('a', 1e9, battle.primary) }),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 100,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
}

function setup(wearer: Kit = caster, superimposition = 1) {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({ BASIC: [{ damage: 1, scaling: 1 }], ELATION_SKILL: [{ damage: 1, scaling: 1 }] })
    },
  }
  const member = (key: string, kit: Kit, lightCone?: typeof ElationBrimmingWithBlessings): MemberSetup => ({
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: kit.characterId, lightConeId: '24006', eidolon: 0, superimposition }, build: noBuild },
    equipment: { lightCone: lightCone ?? lightConeWithoutBehaviour({ id: 'x', name: 'x', reason: 'test' }), sets: [] },
  })
  const battle = new Battle({
    members: [member('w', wearer, ElationBrimmingWithBlessings), member('a', ally), member('b', ally)],
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const has = (unit: string) => battle.timeline.modifiers.has(unit, ID)
  const holders = () => ['w', 'a', 'b'].filter(has)
  const use = (action: string, target?: string) => battle.member('w').instance.actions[action]!.use(target)
  let serial = 100
  const tick = (unit: string, phase: 'turnStart' | 'turnEnd') => {
    serial += 1
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  }
  return { battle, requests, has, holders, use, tick }
}

describe('Elation Brimming With Blessings', () => {
  it('buffs the one ally a Skill or Ultimate did something to: a buff, a heal, energy or an advance', () => {
    for (const action of ['buff', 'heal', 'energy', 'advance']) {
      const t = setup()
      if (action === 'heal') t.battle.party.takeDamage('a', 100, t.battle.primary)
      t.use(action)
      expect([action, t.holders()]).toEqual([action, ['a']])
    }
  })

  it('does nothing for a Basic ATK, an ability on two allies, an attack, or a Skill on the wearer alone', () => {
    for (const action of ['basicBuff', 'both', 'hit', 'selfSkill']) {
      const t = setup()
      t.use(action)
      expect([action, t.holders()]).toEqual([action, []])
    }
  })

  it('gives nothing to an ally that is downed when the ability resolves', () => {
    const t = setup()
    t.use('downs')
    expect(t.battle.party.get('a').downed).toBe(true)
    expect(t.holders()).toEqual([])
  })

  it('an Ultimate on the wearer alone buffs the wearer; one that also reaches an ally buffs the ally', () => {
    const own = setup()
    own.use('selfUlt')
    expect(own.holders()).toEqual(['w'])
    const t = setup()
    t.use('ultAndSelf')
    expect(t.holders()).toEqual(['b'])
  })

  it('switches Fribbels\' buff on for the holder only, as attacker or teammate', () => {
    const t = setup()
    const wearer = t.battle.member('w')
    const instance = wearer.equipmentInstances[0]!
    const on = (key: string) => instance.teammateState!(t.battle.member(key), t.battle.primary).lightConeConditionals
    expect([on('a'), on('b'), instance.attackerState!(t.battle.primary).lightConeConditionals]).toEqual(
      [{ elationBuff: false }, { elationBuff: false }, { elationBuff: false }])
    t.use('buff')
    expect([on('a'), on('b')]).toEqual([{ elationBuff: true }, { elationBuff: false }])
    t.use('selfUlt')
    expect(instance.attackerState!(t.battle.primary).lightConeConditionals).toEqual({ elationBuff: true })
  })

  it('lasts 2 of the target\'s turns, counted at their end', () => {
    const t = setup()
    t.use('buff')
    t.tick('w', 'turnEnd')
    t.tick('a', 'turnStart')
    t.tick('a', 'turnStart')
    t.tick('a', 'turnEnd')
    expect(t.has('a')).toBe(true)
    t.tick('a', 'turnEnd')
    expect(t.has('a')).toBe(false)
  })

  it('rejects a superimposition outside 1 to 5', () => {
    expect(() => setup(caster, 6)).toThrow(/1 to 5/)
  })

  it('the Trailblazer\'s Ultimate buffs the target before the Elation Skill it has them use', () => {
    const t = setup(TrailblazerElation)
    t.battle.elation.start()
    t.use('ultimate', 'w')
    const skill = t.requests.at(-1)!
    expect(skill.attacker.characterId).toBe('8009')
    expect(t.holders()).toEqual(['w'])
    const attacker = t.battle.member('w').equipmentInstances[0]!.attackerState!(t.battle.primary)
    expect(attacker.lightConeConditionals).toEqual({ elationBuff: true })
    expect(skill.attacker.lightConeConditionals).toEqual({ elationBuff: true })
  })

  it('still reads the Trailblazer\'s Ultimate as on one ally while the path is ascended and it buffs all of them', () => {
    const t = setup(TrailblazerElation)
    t.battle.elation.start()
    t.battle.elation.setAscension('test', { level: 1, refund: 0.1 })
    t.use('ultimate', 'a')
    expect(t.holders()).toEqual(['a'])
  })
})
