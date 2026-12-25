import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { ATK_DOWN, BESOTTED, E2_BUFF, Gallagher, gallagherScalings, NECTAR } from './gallagher'
import type { Kit } from './kit'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const HEAL = { SKILL_HEAL: 1600, TALENT_HEAL: 640 }

function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      const heal = (amount: number) => [{ damage: amount, output: 'HEAL' as const }]
      return fakeResult({ BASIC: hit, ULT: hit, BREAK: hit, SKILL_HEAL: heal(HEAL.SKILL_HEAL), TALENT_HEAL: heal(HEAL.TALENT_HEAL) }, ZERO_STATS)
    },
  }
  return { kernel, requests }
}

/** An ally that attacks one or all enemies, as an attack or a `trigger`. */
const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'trigger', shape: 'single' | 'aoe') => () =>
      battle.performAction(self.key, kind, kind, () => {
        battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'single') },
        sweep: { kind: 'basic', canUse: () => true, use: act('basic', 'aoe') },
        trigger: { kind: 'basic', canUse: () => true, use: act('trigger', 'aoe') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 10_000, def: 1000, baseSpd: 1 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup(options: { eidolon?: number, enemyCount?: number, techniques?: boolean, levels?: LevelView } = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('gal', Gallagher, options.eidolon ?? 0, options.levels), member('a', ally, 0), member('b', ally, 0)],
    policy: [{ unit: 'gal', use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const gal = battle.member('gal')
  if (options.techniques !== undefined) gal.instance.onBattleStart!({ techniques: options.techniques })
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => gal.instance.actions[action]!.use(target)
  const ult = () => {
    battle.party.setEnergy('gal', 110)
    use('ultimate')
  }
  const act = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const hp = (who: string) => battle.party.get(who).hp
  const hurtAll = (amount = 8000) => ['gal', 'a', 'b'].forEach((u) => battle.party.takeDamage(u, amount, 'enemy1'))
  const stepUntil = (unit: string, during?: () => void): TurnInfo => {
    for (let i = 0; i < 2000; i++) {
      let seen: TurnInfo | undefined
      battle.timeline.step((turn) => {
        seen = turn
        if (turn.unit === unit) during?.()
        ;(battle as unknown as { takeTurn(t: TurnInfo): void }).takeTurn(turn)
      })
      if (seen?.unit === unit) return seen
    }
    throw new Error(`${unit} took no turn`)
  }
  const total = (ability: string) => dealt.filter((d) => d.ability === ability).reduce((n, d) => n + d.scaling, 0)
  return { battle, gal, dealt, requests, use, ult, act, hp, hurtAll, stepUntil, total }
}

describe('scalings', () => {
  it('follow the eidolon', () => {
    expect(gallagherScalings(0)).toEqual({ basic: 1, nectar: 2.5, ult: 1.5, besotted: 0.12 })
    expect(gallagherScalings(3)).toEqual({ basic: 1.1, nectar: 2.75, ult: 1.5, besotted: 0.12 })
    expect(gallagherScalings(5)).toEqual({ basic: 1.1, nectar: 2.75, ult: 1.65, besotted: 0.132 })
  })
})

describe('Basic ATK and Skill', () => {
  it('Basic: 100%, 30 toughness, 20 energy, +1 SP', () => {
    const t = setup()
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(1, 9)
    expect(t.battle.party.get('gal').energy).toBeCloseTo(20, 9)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(profile.toughness - 30, 9)
    expect(t.gal.instance.attackerState('enemy1').characterConditionals!.basicEnhanced).toBe(false)
  })

  it('Skill: heals the named ally for the kernel\'s amount, 1 SP, 30 energy; needs a target', () => {
    const t = setup()
    t.hurtAll()
    t.use('skill', 'a')
    expect(t.hp('a')).toBeCloseTo(2000 + 1600, 6)
    expect(t.hp('b')).toBe(2000)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.battle.party.get('gal').energy).toBeCloseTo(30, 9)
    expect(t.battle.timeline.modifiers.has('a', E2_BUFF)).toBe(false)
    expect(() => t.use('skill')).toThrow(/target/)
  })

  it('E2 gives the healed ally Effect RES for 2 of its turns', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill', 'a')
    expect(t.battle.timeline.modifiers.has('a', E2_BUFF)).toBe(true)
    expect(t.gal.instance.teammateState(t.battle.member('a'), 'enemy1').characterConditionals!.e2ResBuff).toBe(true)
    expect(t.gal.instance.teammateState(t.battle.member('b'), 'enemy1').characterConditionals!.e2ResBuff).toBe(false)
    t.stepUntil('a')
    expect(t.battle.timeline.modifiers.has('a', E2_BUFF)).toBe(true)
    t.stepUntil('a', () => expect(t.battle.timeline.modifiers.has('a', E2_BUFF)).toBe(true))
    expect(t.battle.timeline.modifiers.has('a', E2_BUFF)).toBe(false)
  })
})

describe('Ultimate and Nectar Blitz', () => {
  it('costs 110, gives 5, Besots every enemy before 150% to all, and enhances the next Basic', () => {
    const t = setup({ enemyCount: 2 })
    t.ult()
    expect(t.battle.party.get('gal').energy).toBeCloseTo(5, 9)
    expect(t.total('ULT')).toBeCloseTo(3, 9)
    expect(t.battle.enemies.toughness('enemy2')).toBeCloseTo(profile.toughness - 60, 9)
    expect(t.battle.timeline.modifiers.get('enemy2', BESOTTED)!.debuff).toBe(true)
    const ult = t.requests.findLast((r) => r.attacker.characterId === '1301')!
    expect(ult.attacker.characterConditionals!.targetBesotted).toBe(true)
    expect(t.battle.timeline.modifiers.has('gal', NECTAR)).toBe(true)
  })

  it('Nectar Blitz: 250%, 90 toughness, ATK down on the target, then gone', () => {
    const t = setup()
    t.ult()
    const left = t.battle.enemies.toughness('enemy1')
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(2.5, 9)
    expect(left - t.battle.enemies.toughness('enemy1')).toBeCloseTo(90, 9)
    expect(t.battle.timeline.modifiers.get('enemy1', ATK_DOWN)!.debuff).toBe(true)
    expect(t.battle.timeline.modifiers.has('gal', NECTAR)).toBe(false)
    t.use('basic')
    expect(t.total('BASIC')).toBeCloseTo(3.5, 9)
  })

  it('advances him 100% outside his own turn, and not with B2 locked', () => {
    const t = setup()
    t.ult()
    expect(t.battle.timeline.gauge('gal')).toBeCloseTo(0, 6)
    const table = loadLevelTable('1301', 0)!
    const locked = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0) })
    locked.ult()
    expect(locked.battle.timeline.gauge('gal')).toBeCloseTo(10_000, 6)
  })

  it('during his own turn the advance is lost, not turned into a second turn', () => {
    const t = setup()
    let done = false
    for (let i = 0; i < 2000 && !done; i++) {
      t.battle.timeline.step((turn) => {
        if (turn.unit !== 'gal') return
        t.ult()
        done = true
      })
    }
    expect(done).toBe(true)
    expect(t.battle.timeline.gauge('gal')).toBeCloseTo(10_000, 6)
  })

  it('Besotted lasts 2 enemy turns, 3 with E4', () => {
    for (const [eidolon, turns] of [[0, 2], [4, 3]] as const) {
      const t = setup({ eidolon })
      t.ult()
      for (let i = 1; i < turns; i++) t.stepUntil('enemy1')
      t.stepUntil('enemy1', () => expect(t.battle.timeline.modifiers.has('enemy1', BESOTTED)).toBe(true))
      expect(t.battle.timeline.modifiers.has('enemy1', BESOTTED)).toBe(false)
    }
  })

  it('Nectar\'s ATK down lasts 2 enemy turns', () => {
    const t = setup()
    t.ult()
    t.use('basic')
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', ATK_DOWN)).toBe(true)
    t.stepUntil('enemy1', () => expect(t.battle.timeline.modifiers.has('enemy1', ATK_DOWN)).toBe(true))
    expect(t.battle.timeline.modifiers.has('enemy1', ATK_DOWN)).toBe(false)
  })
})

describe('the Talent heal', () => {
  it('nothing without Besotted', () => {
    const t = setup()
    t.hurtAll()
    t.act('a', 'basic')
    expect(t.hp('a')).toBe(2000)
  })

  it('heals the attacker once per Besotted enemy its action hit; a trigger heals nothing', () => {
    const t = setup({ enemyCount: 3 })
    t.ult()
    t.hurtAll()
    t.act('a', 'basic')
    expect(t.hp('a')).toBeCloseTo(2000 + 640, 6)
    t.act('b', 'sweep')
    expect(t.hp('b')).toBeCloseTo(2000 + 640 * 3, 6)
    t.act('b', 'trigger')
    expect(t.hp('b')).toBeCloseTo(2000 + 640 * 3, 6)
    expect(t.hp('gal')).toBe(2000)
  })

  it('Gallagher\'s own Ultimate heals him for every enemy (Besotted is put on first)', () => {
    const t = setup({ enemyCount: 3 })
    t.hurtAll()
    t.ult()
    expect(t.hp('gal')).toBeCloseTo(2000 + 640 * 3, 6)
  })

  it('B3: Nectar Blitz on a Besotted enemy heals every ally; an ordinary Basic only him', () => {
    const t = setup()
    t.ult()
    t.hurtAll()
    t.use('basic')
    for (const who of ['gal', 'a', 'b']) expect(t.hp(who)).toBeCloseTo(2640, 6)
    t.use('basic')
    expect(t.hp('gal')).toBeCloseTo(3280, 6)
    expect(t.hp('a')).toBeCloseTo(2640, 6)
  })

  it('with B3 locked Nectar Blitz heals only him', () => {
    const table = loadLevelTable('1301', 0)!
    const t = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0) })
    t.ult()
    t.hurtAll()
    t.use('basic')
    expect(t.hp('gal')).toBeCloseTo(2640, 6)
    expect(t.hp('a')).toBe(2000)
  })
})

describe('E1, Technique, levels', () => {
  it('E1 gives 20 energy at battle start, not below E1', () => {
    expect(setup({ eidolon: 1, techniques: false }).battle.party.get('gal').energy).toBeCloseTo(20, 9)
    expect(setup({ techniques: false }).battle.party.get('gal').energy).toBeCloseTo(0, 9)
  })

  it('the Technique Besots every enemy for 2 turns, E4 or not', () => {
    const t = setup({ eidolon: 4, techniques: true, enemyCount: 2 })
    expect(t.battle.timeline.modifiers.has('enemy2', BESOTTED)).toBe(true)
    t.stepUntil('enemy1')
    t.stepUntil('enemy1')
    expect(t.battle.timeline.modifiers.has('enemy1', BESOTTED)).toBe(false)
  })

  it('a locked B1 switches off Fribbels\' conversion', () => {
    const table = loadLevelTable('1301', 0)!
    const t = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, true, true] }, 0) })
    expect(t.gal.instance.attackerState('enemy1').characterConditionals!.breakEffectToOhbBoost).toBe(false)
  })

  it('lower levels scale damage and heals and inject the Besotted difference', () => {
    const table = loadLevelTable('1301', 0)!
    const view = new LevelView(table, { ...maxLevels(table, 0), abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }, 0)
    const t = setup({ levels: view })
    t.hurtAll()
    t.use('skill', 'a')
    expect(t.hp('a')).toBeCloseTo(2000 + 1600 * view.value('skill', '130102', 0) / 1600, 6)
    t.ult()
    expect(t.total('ULT')).toBeCloseTo(view.value('ult', '130103', 0), 9)
    const before = t.hp('b')
    t.act('b', 'basic')
    expect(t.hp('b') - before).toBeCloseTo(view.value('talent', '130104', 1), 6)
    expect(t.gal.instance.teammateState(t.battle.member('a'), 'enemy1').injectedBuffs).toEqual([
      expect.objectContaining({ stat: 'VULNERABILITY', damageType: 'BREAK', value: expect.closeTo(view.value('talent', '130104', 0) - 0.12, 9) }),
    ])
  })
})
