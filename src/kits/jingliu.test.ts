import { describe, expect, it } from 'vitest'
import { Battle, FROZEN } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { Jingliu, JINGLIU_E1_BUFF } from './jingliu'
import type { Kit } from './kit'

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const me = 'jl'

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {}),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  enemies?: number
  techniques?: boolean
  controlRes?: number
  levels?: (l: MemberLevels) => void
  policy?: Rule[]
  cycles?: number
}

function setup(o: Options = {}) {
  const eidolon = o.eidolon ?? 0
  let levels: LevelView | undefined
  if (o.levels) {
    const table = loadLevelTable('1212', 1)!
    const l = maxLevels(table, eidolon)
    o.levels(l)
    levels = new LevelView(table, l, eidolon)
  }
  const member = (key: string, kit: Kit, speed: number): MemberSetup => ({
    key,
    kit,
    eidolon: key === me ? eidolon : 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: speed },
    kernel: { unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 }, build: noBuild },
    ...(key === me && levels && { levels }),
  })
  const battle = new Battle({
    members: [member(me, Jingliu, 100), member('a', ally, 90), member('b', ally, 80)],
    policy: o.policy ?? [],
    profile: { ...generic, control_res: o.controlRes ?? 0, controlRes: o.controlRes ?? 0 } as typeof generic,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 2,
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel: {
      actionDamage: () => {
        const hit = [{ damage: 1000, scaling: 1 }]
        return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, BREAK: [{ damage: 0 }] }, { ...ZERO_STATS })
      },
    },
  })
  const bus = battle.timeline.bus
  const dealt: { ability: string, enemy: string, damage: number }[] = []
  bus.on('damageDealt', (d) => dealt.push(d))
  const log: string[] = []
  bus.on('actionUsed', (a) => log.push(`${a.actor}:${a.action}`))
  const instance = battle.member(me).instance
  const use = (name: 'basic' | 'skill' | 'ultimate') => instance.actions[name]!.use()
  const q = (name: string) => instance.quantities![name]!()
  const enemy = battle.primary
  const state = () => instance.attackerState(enemy)
  const conditionals = () => state().characterConditionals!
  const turn = { serial: 1, index: 1, at: 0, cycle: 1 }
  const turnStart = (unit = me) => bus.emit('turnStart', { unit, ...turn })
  const turnEnd = (unit = me) => bus.emit('turnEnd', { unit, ...turn })
  const hp = (id: string) => battle.party.get(id).hp
  /** One enemy attack that takes HP from the listed allies: [ally, damage, expected hits]. */
  const attacked = (targets: [string, number, number][], attack = 'strike') => {
    bus.emit('enemyAttack', { enemy, attack })
    for (const [unit, damage, hits] of targets) {
      battle.party.takeDamage(unit, damage, enemy)
      bus.emit('allyHit', { unit, enemy, attack, hits, damage })
    }
  }
  /** `n` separate HP losses of 1 HP by an ally, outside any attack. */
  const losses = (n: number) => {
    for (let i = 0; i < n; i++) battle.party.consumeHp('a', 1, 'a')
  }
  /** Two Skills: she is in the state with 3 Syzygy. */
  const transmigrate = () => {
    use('skill')
    use('skill')
  }
  const sum = (from = 0) => dealt.slice(from).reduce((x, d) => x + d.damage, 0)
  return { battle, instance, use, q, state, conditionals, turnStart, turnEnd, hp, attacked, losses, transmigrate, dealt, log, sum, enemy }
}

describe('Jingliu: actions outside the state', () => {
  it('Basic ATK: 50% Max HP, +20 energy, +1 Skill Point; 55% from E5', () => {
    const t = setup()
    t.use('basic')
    expect(t.sum()).toBeCloseTo(500)
    expect(t.battle.party.get(me).energy).toBeCloseTo(20)
    expect(t.battle.skillPoints).toBe(4)
    const e5 = setup({ eidolon: 5 })
    e5.use('basic')
    expect(e5.sum()).toBeCloseTo(550)
  })

  it('Skill: 1 Skill Point, 150%, 1 Syzygy, 20 + 15 energy (B2)', () => {
    const t = setup()
    t.use('skill')
    expect(t.sum()).toBeCloseTo(1500)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.q('syzygy')).toBe(1)
    expect(t.battle.party.get(me).energy).toBeCloseTo(35)
    const locked = setup({ levels: (l) => void (l.majorTraces = [true, false, true]) })
    locked.use('skill')
    expect(locked.battle.party.get(me).energy).toBeCloseTo(20)
  })

  it('does not take HP from teammates outside the state', () => {
    const t = setup()
    t.use('skill')
    expect(t.hp('a')).toBe(10_000)
  })

  it('Ultimate: 180% and 90% adjacent (198% from E3), energy to 5, then 1 Syzygy', () => {
    const t = setup({ enemies: 3 })
    t.battle.party.setEnergy(me, 140)
    t.use('ultimate')
    const beside = t.battle.adjacentEnemies(t.battle.primary).length
    expect(t.sum()).toBeCloseTo(1800 + 900 * beside)
    expect(t.battle.party.get(me).energy).toBeCloseTo(5)
    expect(t.q('syzygy')).toBe(1)
    const e3 = setup({ eidolon: 3 })
    e3.battle.party.setEnergy(me, 140)
    e3.use('ultimate')
    // E1 is on as well: its 80% hit.
    expect(e3.sum()).toBeCloseTo(1980 + 800)
  })
})

describe('Jingliu: Spectral Transmigration', () => {
  it('enters at 2 Syzygy with 1 more, as a trigger, her action advanced 100%', () => {
    const t = setup()
    t.use('skill')
    expect(t.q('transmigration')).toBe(false)
    t.use('skill')
    expect(t.q('transmigration')).toBe(true)
    expect(t.q('syzygy')).toBe(3)
    expect(t.q('frost_wraith')).toBe(false)
    expect(t.log).toEqual(['jl:skill', 'jl:skill', 'jl:spectral_transmigration'])
    expect(t.battle.timeline.order()[0]).toEqual({ unit: me, av: 0 })
    expect(t.instance.actions.basic!.canUse()).toBe(false)
    expect(t.conditionals()).toMatchObject({ talentEnhancedState: true, moonlightStacks: 0 })
  })

  it('Enhanced Skill: no Skill Point, 150% and 75% beside, 30 + 8 energy, 1 Syzygy less', () => {
    const t = setup({ enemies: 3 })
    t.transmigrate()
    const beside = t.battle.adjacentEnemies(t.battle.primary).length
    const from = t.dealt.length
    const energy = t.battle.party.get(me).energy
    const sp = t.battle.skillPoints
    t.use('skill')
    expect(t.log.at(-1)).toBe('jl:moon_on_glacial_river')
    expect(t.sum(from)).toBeCloseTo(1500 + 750 * beside)
    expect(t.battle.party.get(me).energy - energy).toBeCloseTo(38)
    expect(t.battle.skillPoints).toBe(sp)
    expect(t.q('syzygy')).toBe(2)
  })

  it('takes 5% of each teammate\'s Max HP before an attack, never below 1, and gains Moonlight for it', () => {
    const t = setup()
    t.transmigrate()
    t.battle.party.consumeHp('b', 9_900, 'b')
    const own = t.hp(me)
    t.use('skill')
    expect(t.hp('a')).toBeCloseTo(9_500)
    expect(t.hp('b')).toBe(1)
    expect(t.hp(me)).toBe(own)
    // b's own spending, then a and b for her attack.
    expect(t.q('moonlight')).toBe(3)
    expect(t.conditionals().moonlightStacks).toBe(3)
  })

  it('the Ultimate in the state takes HP too', () => {
    const t = setup()
    t.transmigrate()
    t.battle.party.setEnergy(me, 140)
    t.use('ultimate')
    expect(t.hp('a')).toBeCloseTo(9_500)
  })

  it('Moonlight: at most 5; an enemy attack counts once per ally, by the chance; a fully shielded hit does not', () => {
    const t = setup()
    t.transmigrate()
    t.attacked([['a', 100, 0.5]])
    expect(t.q('moonlight')).toBeCloseTo(0.5)
    t.attacked([['a', 100, 3], ['b', 100, 1], [me, 100, 1]], 'sweep')
    expect(t.q('moonlight')).toBeCloseTo(3.5)
    t.battle.party.setShield('a', 's', 1_000, 'a')
    t.attacked([['a', 100, 1]])
    expect(t.q('moonlight')).toBeCloseTo(3.5)
    t.losses(9)
    expect(t.q('moonlight')).toBe(5)
  })

  it('a teammate who takes part of another\'s hit and is then hit by the same attack counts once', () => {
    const t = setup()
    t.transmigrate()
    const bus = t.battle.timeline.bus
    const attack = 'sweep'
    bus.emit('enemyAttack', { enemy: t.enemy, attack })
    bus.emit('damageRedirected', { from: 'a', to: 'b' } as never)
    t.battle.party.takeDamage('b', 50, t.enemy)
    bus.emit('allyHit', { unit: 'a', enemy: t.enemy, attack, hits: 1, damage: 50 })
    expect(t.q('moonlight')).toBeCloseTo(1)
    t.battle.party.takeDamage('b', 50, t.enemy)
    bus.emit('allyHit', { unit: 'b', enemy: t.enemy, attack, hits: 1, damage: 50 })
    expect(t.q('moonlight')).toBeCloseTo(1)
  })

  it('no Moonlight outside the state', () => {
    const t = setup()
    t.losses(3)
    expect(t.q('moonlight')).toBe(0)
  })

  it('every 20 HP losses give 1 Syzygy, outside the state too', () => {
    const t = setup()
    t.losses(19)
    expect(t.q('syzygy')).toBe(0)
    t.losses(1)
    expect(t.q('syzygy')).toBe(1)
    t.losses(20)
    expect(t.q('syzygy')).toBe(2)
  })

  it('Frost Wraith: only a gain past the limit, spent by the next attack; not with B3 locked', () => {
    const t = setup()
    t.transmigrate()
    t.losses(20)
    expect([t.q('syzygy'), t.q('frost_wraith')]).toEqual([4, false])
    t.losses(20)
    expect([t.q('syzygy'), t.q('frost_wraith')]).toEqual([4, true])
    expect(t.conditionals().maxSyzygyDefPen).toBe(true)
    t.use('skill')
    expect(t.q('frost_wraith')).toBe(false)
    const locked = setup({ levels: (l) => void (l.majorTraces = [true, true, false]) })
    locked.transmigrate()
    locked.losses(40)
    expect(locked.q('frost_wraith')).toBe(false)
  })

  it('ends at the turn\'s end once Syzygy is 0, removing Moonlight; not before', () => {
    const t = setup()
    t.transmigrate()
    t.turnEnd()
    expect(t.q('transmigration')).toBe(true)
    t.use('skill')
    t.use('skill')
    t.use('skill')
    expect([t.q('transmigration'), t.q('syzygy')]).toEqual([true, 0])
    // A teammate's action answering hers does not end it: her Ultimate can still follow.
    t.battle.member('a').instance.actions.basic!.use()
    expect(t.q('transmigration')).toBe(true)
    t.turnEnd()
    expect([t.q('transmigration'), t.q('moonlight')]).toEqual([false, 0])
    expect(t.conditionals().talentEnhancedState).toBe(false)
  })

  it('an Ultimate right after the last Enhanced Skill keeps her in the state', () => {
    const t = setup()
    t.transmigrate()
    t.use('skill')
    t.use('skill')
    t.use('skill')
    t.battle.party.setEnergy(me, 140)
    t.use('ultimate')
    t.turnEnd()
    expect([t.q('transmigration'), t.q('syzygy')]).toEqual([true, 1])
  })

  it('cannot enter again while in the state', () => {
    const t = setup()
    t.transmigrate()
    t.turnStart()
    expect(t.log.filter((x) => x.endsWith('spectral_transmigration'))).toHaveLength(1)
  })

  it('a downed Jingliu loses the state', () => {
    const t = setup()
    t.transmigrate()
    t.battle.timeline.bus.emit('unitDowned', { unit: me, at: 0 })
    expect([t.q('transmigration'), t.q('syzygy'), t.q('moonlight')]).toEqual([false, 0, 0])
  })

  it('in a battle: two Skills, three Enhanced Skills at once, then out', () => {
    const t = setup({
      cycles: 5,
      policy: [{ unit: me, use: 'skill', when: [] }, { unit: me, use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }, { unit: 'b', use: 'basic', when: [] }],
    })
    const mine: { action: string, at: number, state: unknown }[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === me) mine.push({ action: a.action, at: a.at, state: t.q('transmigration') })
    })
    t.battle.run()
    expect(mine.slice(0, 7).map((x) => x.action)).toEqual([
      'skill', 'skill', 'spectral_transmigration', 'moon_on_glacial_river', 'moon_on_glacial_river', 'moon_on_glacial_river', 'skill',
    ])
    // Advanced 100%: the first Enhanced Skill at the same action value as the Skill that made her enter.
    expect(mine[3]!.at).toBeCloseTo(mine[1]!.at)
    expect(mine[6]!.state).toBe(false)
  })
})

describe('Jingliu: eidolons', () => {
  it('E1: CRIT DMG buff and an 80% hit on the primary target with the Ultimate and the Enhanced Skill', () => {
    const t = setup({ eidolon: 1 })
    t.transmigrate()
    expect(t.conditionals().e1Buffs).toBe(false)
    const from = t.dealt.length
    t.use('skill')
    expect(t.sum(from)).toBeCloseTo(1500 + 800)
    expect(t.conditionals().e1Buffs).toBe(true)
    expect(t.battle.timeline.modifiers.get(me, JINGLIU_E1_BUFF)?.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: false })
    const e0 = setup()
    e0.transmigrate()
    e0.use('skill')
    expect(e0.conditionals().e1Buffs).toBe(false)
  })

  it('E2: after an Ultimate, the next Enhanced Skill only', () => {
    const t = setup({ eidolon: 2 })
    t.transmigrate()
    expect(t.conditionals().e2SkillDmgBuff).toBe(false)
    t.battle.party.setEnergy(me, 140)
    t.use('ultimate')
    expect(t.conditionals().e2SkillDmgBuff).toBe(true)
    t.use('skill')
    expect(t.conditionals().e2SkillDmgBuff).toBe(false)
  })

  it('E6: entering gives 2 more Syzygy and the limit is 5', () => {
    const t = setup({ eidolon: 6 })
    t.transmigrate()
    expect([t.q('syzygy'), t.q('frost_wraith')]).toEqual([5, false])
    t.losses(20)
    expect([t.q('syzygy'), t.q('frost_wraith')]).toEqual([5, true])
    expect(t.conditionals().e6ResPen).toBe(true)
  })
})

describe('Jingliu: technique, levels and traces', () => {
  it('Technique: 15 energy, 1 Syzygy, every enemy Frozen for 1 turn; not with Control RES', () => {
    const t = setup({ techniques: true, enemies: 3 })
    t.instance.onBattleStart!({ techniques: true })
    expect([t.battle.party.get(me).energy, t.q('syzygy')]).toEqual([15, 1])
    for (const id of t.battle.enemies.ids) {
      expect(t.battle.enemies.isFrozen(id)).toBe(true)
      expect(t.battle.timeline.modifiers.get(id, FROZEN)?.duration).toMatchObject({ turns: 1, tick: 'turnEnd' })
    }
    const resists = setup({ controlRes: 0.5 })
    resists.instance.onBattleStart!({ techniques: true })
    expect(resists.battle.enemies.isFrozen(resists.enemy)).toBe(false)
  })

  it('a lower Talent level takes the difference off the CRIT Rate and Moonlight', () => {
    const t = setup({ levels: (l) => void (l.abilities.talent = 1) })
    t.transmigrate()
    t.losses(2)
    const buffs = t.state().injectedBuffs!
    expect(buffs.find((b) => b.stat === 'CRIT_RATE')!.value).toBeLessThan(0)
    expect(buffs.find((b) => b.stat === 'CRIT_DMG')!.value).toBeLessThan(0)
    const max = setup()
    max.transmigrate()
    expect(max.state().injectedBuffs).toEqual([])
  })

  it('B1 locked takes the Ultimate DMG boost off in the state only', () => {
    const t = setup({ levels: (l) => void (l.majorTraces = [false, true, true]) })
    expect(t.state().injectedBuffs).toEqual([])
    t.transmigrate()
    expect(t.state().injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.2, damageType: 'ULT' }))
  })
})
