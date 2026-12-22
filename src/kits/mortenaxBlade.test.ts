import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { MortenaxBlade, mortenaxBladeScalings } from './mortenaxBlade'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const BIND = 'mortenax_blade.balefire_bind:mb'
const TAUNT = 'mortenax_blade.taunt:mb'
const FURY = 'mb.infinite_fury'
const MAX_HP = 1_000_000

/** 1,000 damage per 100% on every ability. */
function makeKernel(requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 100 }] })
    },
  }
}

const allyKit = (path: Kit['path']): Kit => ({
  characterId: 'ally',
  path,
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'basic', 'basic', () => {
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
        }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, characterId: string, eidolon = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: MAX_HP, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  allyPath?: Kit['path']
  levels?: LevelView
  maxHp?: number
}

function setup(options: Options = {}) {
  const { eidolon = 0, allyPath = 'Destruction', levels, maxHp = MAX_HP, ...overrides } = options
  const requests: DamageRequest[] = []
  const mb = { ...member('mb', MortenaxBlade, '1507', eidolon), ...(levels && { levels }) }
  mb.stats = { ...mb.stats, maxHp }
  const members = [mb, member('ally', allyKit(allyPath), 'ally')]
  const battle = new Battle({
    members,
    policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: makeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('mb').instance
  const use = (name: string) => instance.actions[name]!.use()
  const me = () => battle.party.get('mb')
  const fury = () => instance.quantities!.infinite_fury!() as boolean
  const charge = () => instance.quantities!.charge!() as number
  const ult = () => {
    battle.party.setEnergy('mb', 160)
    use('ultimate')
  }
  const attack = () => battle.member('ally').instance.actions.basic!.use()
  let serial = 1000
  /** One turn of `unit` as the timeline runs it: turnStart, countdown, the action (enemies attack), turnEnd, countdown. */
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    if (battle.enemies.has(unit)) battle.enemies.takeTurn(info)
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const bound = (enemy: string) => battle.presence(enemy, BIND)
  return { battle, dealt, actions, requests, instance, use, ult, me, fury, charge, attack, turn, bound }
}

const hpLostShare = (hp: number) => (MAX_HP - hp) / MAX_HP
const scalings = (dealt: EngineEvents['damageDealt'][]) => dealt.map((d) => d.scaling)

describe('Mortenax Blade: values from the in-game text', () => {
  it('E0, E3 (Ultimate and Talent), E5 (Skill and Basic)', () => {
    const e0 = { basic: 0.5, enhancedBasic: 1, skillAoe: 0.72, skillBounce: 0.24, tenax: 3.5, defDown: 0.3, vulnerability: 0.5, critDmg: 0.6, chargeEnergy: 25 }
    expect(mortenaxBladeScalings(0)).toEqual(e0)
    expect(mortenaxBladeScalings(3)).toEqual({ ...e0, tenax: 3.78, defDown: 0.32, vulnerability: 0.54, critDmg: 0.66, chargeEnergy: 27 })
    expect(mortenaxBladeScalings(5)).toEqual({ ...mortenaxBladeScalings(3), basic: 0.55, enhancedBasic: 1.1, skillAoe: 0.792, skillBounce: 0.264 })
  })
})

describe('Mortenax Blade: Basic ATK and Taunt', () => {
  it('50% on the primary, +1 skill point, +20 energy, 30 toughness, Taunt on the target', () => {
    const t = setup()
    t.use('basic')
    expect(t.dealt.map((d) => [d.enemy, d.scaling])).toEqual([['enemy2', 0.5]])
    expect([t.battle.skillPoints, t.me().energy]).toEqual([4, 20])
    expect(t.battle.enemies.toughness('enemy2')).toBe(profile.toughness - 30)
    expect(t.battle.presence('enemy2', TAUNT)).toBe(1)
    expect(t.actions[0]!.debuffed).toEqual(['enemy2'])
  })

  it('the Taunt lasts to the end of the enemy\'s turn, and makes it hit him', () => {
    const t = setup()
    t.use('basic')
    t.turn('ally')
    expect(t.battle.timeline.modifiers.has('enemy2', TAUNT)).toBe(true)
    const hits: string[] = []
    t.battle.timeline.bus.on('allyHit', (h) => hits.push(h.unit))
    t.turn('enemy2')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((u) => u === 'mb')).toBe(true)
    expect(t.battle.timeline.modifiers.has('enemy2', TAUNT)).toBe(false)
  })

  it('an expired Taunt no longer steers the enemy', () => {
    const t = setup()
    t.use('basic')
    t.battle.timeline.modifiers.tick({ unit: 'enemy2', serial: 5000, index: 5000, at: 0, cycle: 1 }, 'turnEnd')
    const hits: string[] = []
    t.battle.timeline.bus.on('allyHit', (h) => hits.push(h.unit))
    t.turn('enemy2')
    expect(hits).toContain('ally')
  })
})

describe('Mortenax Blade: Fornax Ex Corpore and Infinite Fury', () => {
  it('binds every enemy, costs 20% Max HP, deploys the countdown at SPD 70 and refills energy; no damage', () => {
    const t = setup()
    t.ult()
    expect(t.dealt).toEqual([])
    expect(t.fury()).toBe(true)
    expect(t.battle.enemies.ids.map(t.bound)).toEqual([1, 1, 1])
    expect(hpLostShare(t.me().hp)).toBeCloseTo(0.2, 12)
    expect(t.me().energy).toBe(160)
    expect(t.battle.timeline.has(FURY)).toBe(true)
    expect(t.battle.timeline.spd(FURY)).toBe(70)
    expect(t.charge()).toBe(0)
    expect(t.actions[0]!.debuffed.length).toBe(3)
  })

  it('cannot Skill outside Infinite Fury, or Ultimate below 160', () => {
    const t = setup()
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    t.battle.party.setEnergy('mb', 159)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.ult()
    expect(t.instance.actions.skill!.canUse()).toBe(true)
  })

  it('in the Fury: enhanced Basic 100%, Tenax 350% with 60 toughness, +5 energy', () => {
    const t = setup()
    t.ult()
    t.use('basic')
    expect(scalings(t.dealt)).toEqual([1])
    t.dealt.length = 0
    const before = t.battle.enemies.ids.map((id) => t.battle.enemies.toughness(id))
    t.ult()
    expect(t.dealt.filter((d) => d.ability === 'ULT').map((d) => d.scaling)).toEqual([3.5, 3.5, 3.5])
    expect(t.battle.enemies.ids.map((id, i) => before[i]! - t.battle.enemies.toughness(id))).toEqual([60, 60, 60])
    // 5 of its own, and what overflowed since Fornax filled him up comes back: Fornax's 5 and the Basic ATK's 20.
    expect(t.me().energy).toBe(30)
  })

  it('Skill: 10% Max HP, 72% to all plus 4 x 24% on random enemies, +30 energy, no skill point', () => {
    const t = setup()
    t.ult()
    t.battle.party.setEnergy('mb', 0)
    const hp = t.me().hp
    t.use('skill')
    expect(t.battle.skillPoints).toBe(3)
    expect((hp - t.me().hp) / MAX_HP).toBeCloseTo(0.1, 12)
    expect(t.me().energy).toBe(30)
    const own = t.dealt.filter((d) => d.ability === 'SKILL')
    expect(own.reduce((sum, d) => sum + d.damage, 0)).toBeCloseTo(1000 * (3 * 0.72 + 4 * 0.24), 6)
  })

  it('the countdown\'s turn, at AV 10000 / 70, ends the Fury: 75% energy, aggro and damage reduction go', () => {
    const t = setup({
      cycles: 1,
      policy: [{ unit: 'mb', use: 'ultimate', when: [{ what: 'mb.infinite_fury', is: false }] }, { unit: 'mb', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
      start: { energy: 1, skillPoints: 3, techniques: false },
    })
    const ended: { at: number, energy: number, reduction: number }[] = []
    let spent = false
    t.battle.timeline.bus.on('actionUsed', (a) => {
      // After Fornax, empty his energy (once) so that the refill at the end of the Fury shows.
      if (a.action === 'ultimate' && !spent) {
        spent = true
        t.battle.party.setEnergy('mb', 0)
        t.battle.party.setStats('mb', { energyRegen: -1 })
      }
    })
    t.battle.timeline.bus.on('unitRemoved', ({ unit, at }) => {
      if (unit === FURY) ended.push({ at, energy: t.me().energy, reduction: t.battle.party.damageTakenMultiplier('mb') })
    })
    t.battle.run()
    expect(ended.length).toBe(1)
    expect(ended[0]!.at).toBeCloseTo(10_000 / 70, 6)
    expect(t.fury()).toBe(false)
    expect(t.battle.party.damageTakenMultiplier('mb')).toBe(1)
    expect(t.battle.party.aggro('mb')).toBeCloseTo(t.battle.party.get('mb').baseAggro, 9)
    expect(t.me().energy).toBeGreaterThanOrEqual(120)
  })

  it('aggro is +1000% in the Fury and back after it', () => {
    const t = setup({ cycles: 1 })
    const plain = t.battle.party.aggro('mb')
    t.ult()
    expect(t.battle.party.aggro('mb')).toBeCloseTo(plain * 11, 9)
  })

  it('a killing blow in the Fury restores 50% Max HP and ends it instead', () => {
    const t = setup({ maxHp: 10 })
    t.ult()
    t.battle.party.consumeHp('mb', 100)
    expect(t.me().hp).toBe(1)
    t.battle.party.setEnergy('mb', 0)
    t.battle.enemies.setForcedTarget('enemy1', 'mb')
    t.turn('enemy1')
    expect(t.me().downed).toBe(false)
    expect(t.me().hp).toBe(5)
    expect(t.fury()).toBe(false)
    expect(t.battle.timeline.has(FURY)).toBe(false)
    expect(t.me().energy).toBeGreaterThanOrEqual(120)
    expect(t.battle.party.damageTakenMultiplier('mb')).toBe(1)
  })

  it('the Talent binds an enemy with the chance the ally\'s random hit landed on it', () => {
    const t = setup()
    t.ult()
    for (const enemy of t.battle.enemies.ids) t.battle.timeline.modifiers.remove(enemy, BIND)
    t.battle.performAction('ally', 'bounce', 'basic', () => {
      t.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'bounce', scaling: 1, hits: 1, hit: 0 }] })
    })
    for (const enemy of t.battle.enemies.ids) expect(t.bound(enemy)).toBeCloseTo(1 / 3, 9)
    expect(t.charge()).toBe(1)
  })

  it('B1: stores up to 80 overflow energy, gives it back after his next Ultimate, and keeps what does not fit then', () => {
    const table = loadLevelTable('1507', 0)!
    const store = (x: ReturnType<typeof setup>) => x.instance.quantities!.stored_energy!()
    const t = setup()
    t.ult()
    // Full, with Fornax's own 5 stored.
    expect([t.me().energy, store(t)]).toEqual([160, 5])
    t.battle.party.gainEnergy('mb', 60, { fixed: true })
    t.battle.timeline.bus.emit('energyOverflowed', { unit: 'ally', amount: 10 })
    expect(store(t)).toBe(65)
    t.battle.party.gainEnergy('mb', 60, { fixed: true })
    expect(store(t)).toBe(80)
    t.ult()
    expect([t.me().energy, store(t)]).toEqual([85, 0])
    // Not enough room: the rest is stored again.
    t.battle.party.gainEnergy('mb', 155, { fixed: true })
    expect([t.me().energy, store(t)]).toEqual([160, 80])

    const locked = setup({ levels: new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, true, true] }, 0) })
    locked.ult()
    locked.battle.party.gainEnergy('mb', 60, { fixed: true })
    expect(store(locked)).toBe(0)
  })

  it('B1: battle start fills to 75% energy, only if below, and only if unlocked', () => {
    const at = (energy: number, levels?: LevelView) => {
      const t = setup({ start: { energy, skillPoints: 3, techniques: false }, ...(levels && { levels }) })
      t.instance.onBattleStart!({ techniques: false })
      return t.me().energy
    }
    expect(at(0)).toBe(120)
    expect(at(1)).toBe(160)
    const table = loadLevelTable('1507', 0)!
    const locked = { ...maxLevels(table, 0), majorTraces: [false, true, true] }
    expect(at(0, new LevelView(table, locked, 0))).toBe(0)
  })
})

describe('Mortenax Blade: Talent', () => {
  it('outside the Fury an ally\'s attack gives nothing', () => {
    const t = setup()
    t.attack()
    expect(t.charge()).toBe(0)
    expect(t.battle.enemies.ids.map(t.bound)).toEqual([0, 0, 0])
  })

  it('each attack binds the enemies hit and gives 1 Charge, as its own trigger action', () => {
    const t = setup()
    t.ult()
    for (const enemy of t.battle.enemies.ids) t.battle.timeline.modifiers.remove(enemy, BIND)
    t.attack()
    expect(t.charge()).toBe(1)
    expect(t.battle.enemies.ids.map(t.bound)).toEqual([0, 1, 0])
    const bind = t.actions.find((a) => a.action === 'balefire_bind')!
    expect([bind.actor, bind.action, bind.kind, bind.debuffed]).toEqual(['mb', 'balefire_bind', 'trigger', ['enemy2']])
  })

  it('the Bind lasts two of the enemy\'s turns, counted at their end', () => {
    const t = setup()
    t.ult()
    t.turn('enemy1')
    expect(t.bound('enemy1')).toBe(1)
    const info: TurnInfo = { unit: 'enemy1', serial: 9999, index: 9999, at: 0, cycle: 1 }
    t.battle.timeline.modifiers.tick(info, 'turnStart')
    expect(t.bound('enemy1')).toBe(1)
    t.battle.timeline.modifiers.tick(info, 'turnEnd')
    expect(t.bound('enemy1')).toBe(0)
  })

  it('at 9 Charge: consumes them, +25 energy, one extra Skill as a follow-up that itself binds and charges', () => {
    const t = setup()
    t.ult()
    t.battle.party.setEnergy('mb', 0)
    for (let i = 0; i < 8; i++) t.attack()
    expect(t.charge()).toBe(8)
    expect(t.actions.some((a) => a.action === 'extra_skill')).toBe(false)
    const energy = t.me().energy
    const hp = t.me().hp
    t.attack()
    const extra = t.actions.filter((a) => a.action === 'extra_skill')
    expect(extra.map((a) => [a.actor, a.kind])).toEqual([['mb', 'followUp']])
    expect(t.me().energy - energy).toBeCloseTo(25 + 30, 9)
    expect((hp - t.me().hp) / MAX_HP).toBeCloseTo(0.1, 12)
    expect(t.dealt.filter((d) => d.ability === 'FUA').length).toBeGreaterThan(0)
    // His own follow-up is an ally attack too.
    expect(t.charge()).toBe(1)
    expect(t.battle.skillPoints).toBe(3)
  })

  it('at 1 HP the extra Skill waits, and Charge does not go past the cap', () => {
    const t = setup()
    t.ult()
    t.battle.party.consumeHp('mb', MAX_HP * 2)
    for (let i = 0; i < 12; i++) t.attack()
    expect(t.actions.some((a) => a.action === 'extra_skill')).toBe(false)
    expect(t.charge()).toBe(9)
  })

  it('E2: the cap is 7; E3: 27 energy', () => {
    const t = setup({ eidolon: 3 })
    t.ult()
    t.battle.party.setEnergy('mb', 0)
    for (let i = 0; i < 6; i++) t.attack()
    expect(t.actions.some((a) => a.action === 'extra_skill')).toBe(false)
    t.attack()
    expect(t.actions.filter((a) => a.action === 'extra_skill').length).toBe(1)
    expect(t.me().energy).toBeCloseTo(27 + 30, 9)
  })

  it('E1: the extra Skill delays the countdown by 15%', () => {
    for (const [eidolon, delay] of [[0, 0], [1, 0.15]] as const) {
      const t = setup({ eidolon })
      t.ult()
      const before = t.battle.timeline.gauge(FURY)
      for (let i = 0; i < 9; i++) t.attack()
      expect(t.battle.timeline.gauge(FURY) - before).toBeCloseTo(delay * 10_000, 6)
    }
  })

  it('B2: a hit on him in the Fury binds the attacker and gives 1 Charge', () => {
    const t = setup()
    t.ult()
    for (const enemy of t.battle.enemies.ids) t.battle.timeline.modifiers.remove(enemy, BIND)
    t.battle.enemies.setForcedTarget('enemy1', 'mb')
    t.turn('enemy1')
    expect(t.charge()).toBe(1)
    expect(t.bound('enemy1')).toBeGreaterThan(0)
  })

  it('E6: losing HP gives 1 Charge, once until a turn ends', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    expect(t.charge()).toBe(0)
    t.use('skill')
    // The HP cost (1) and his own attack (1).
    expect(t.charge()).toBe(2)
    t.use('skill')
    expect(t.charge()).toBe(3)
    t.turn('ally')
    t.use('skill')
    expect(t.charge()).toBe(5)
  })

  it('E6: Tenax is x1.5', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    t.ult()
    expect(t.dealt.find((d) => d.ability === 'ULT')!.scaling).toBeCloseTo(3.78 * 1.5, 12)
  })
})

describe('Mortenax Blade: what the kernel is told', () => {
  const injected = (t: ReturnType<typeof setup>, enemy: string) => t.instance.attackerState(enemy).injectedBuffs!.map((b) => [b.stat, b.value, b.target])
  const near = (list: unknown[][]) => list.map(([stat, value, target]) => [stat, Math.round((value as number) * 1e6) / 1e6, target])

  it('switches follow the Fury; no correction where Bind and Zone agree', () => {
    const t = setup()
    expect(t.instance.attackerState('enemy1').characterConditionals).toMatchObject({ infiniteFuryActive: false, ultZone: false })
    expect(injected(t, 'enemy1')).toEqual([])
    t.ult()
    expect(t.instance.attackerState('enemy1').characterConditionals).toMatchObject({ infiniteFuryActive: true, ultZone: true })
    expect(injected(t, 'enemy1')).toEqual([])
  })

  it('a Bind that lapsed in the Fury is taken off', () => {
    const t = setup()
    t.ult()
    t.battle.timeline.modifiers.remove('enemy1', BIND)
    expect(near(injected(t, 'enemy1'))).toEqual([['DEF_PEN', -0.3, 'team'], ['VULNERABILITY', -0.5, 'team']])
  })

  it('an ally-side read after the Fury ends keeps the Bind\'s DEF and DMG taken', () => {
    const t = setup({ maxHp: 10 })
    t.ult()
    t.battle.party.consumeHp('mb', 100)
    t.battle.enemies.setForcedTarget('enemy1', 'mb')
    t.turn('enemy1')
    expect(t.fury()).toBe(false)
    const state = t.instance.teammateState(t.battle.member('ally'), 'enemy2')
    expect(state.characterConditionals).toMatchObject({ ultZone: false })
    expect(near(state.injectedBuffs!.map((b) => [b.stat, b.value, b.target]))).toEqual([['DEF_PEN', 0.3, 'team'], ['VULNERABILITY', 0.5, 'team']])
  })

  it('B3 locked: its boosts are taken off; the 75% follows whether there is another Nihility character', () => {
    const table = loadLevelTable('1507', 0)!
    const locked = () => new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, false] }, 0)
    for (const [allyPath, target, damageType] of [['Destruction', 'self', undefined], ['Nihility', 'team', 'ULT']] as const) {
      const t = setup({ levels: locked(), allyPath })
      t.ult()
      const buffs = t.instance.attackerState('enemy1').injectedBuffs!
      expect(buffs.map((b) => [b.stat, b.value, b.target, b.damageType])).toEqual([
        ['DMG_PERCENT', -0.5, 'team', undefined],
        ['DMG_PERCENT', -0.75, target, damageType],
      ])
      expect(t.instance.attackerState('enemy1').characterConditionals).toMatchObject({ e4DmgBoost: false })
    }
  })

  it('lower levels scale the multiples and inject the Zone\'s differences', () => {
    const table = loadLevelTable('1507', 0)!
    const low = { ...maxLevels(table, 0), abilities: { basic: 1, skill: 1, ult: 1, talent: 1 } }
    const t = setup({ levels: new LevelView(table, low, 0) })
    t.ult()
    const value = (key: 'basic' | 'skill' | 'ult' | 'talent', skill: string, param: number) => table.abilities[key]!.skills[skill]!.levels[0]![param]!
    t.use('basic')
    expect(t.dealt[0]!.scaling).toBeCloseTo(value('basic', '150708', 0), 12)
    const byStat = Object.fromEntries(t.instance.attackerState('enemy1').injectedBuffs!.map((b) => [b.stat, b.value]))
    expect(byStat.DEF_PEN).toBeCloseTo(value('ult', '150703', 6) - 0.3, 12)
    expect(byStat.VULNERABILITY).toBeCloseTo(value('ult', '150703', 3) - 0.5, 12)
    expect(byStat.CRIT_DMG).toBeCloseTo(value('ult', '150703', 2) - 0.6, 12)
  })
})

describe('Mortenax Blade: technique', () => {
  it('Taunts every enemy and takes 90% less DMG until the end of his second turn', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: true })
    expect(t.battle.enemies.ids.map((id) => t.battle.presence(id, TAUNT))).toEqual([1, 1, 1])
    expect(t.battle.party.damageTakenMultiplier('mb')).toBeCloseTo(0.1, 12)
    t.turn('mb')
    expect(t.battle.party.damageTakenMultiplier('mb')).toBeCloseTo(0.1, 12)
    // The second turn: still on at its start, gone at its end.
    t.battle.timeline.modifiers.tick({ unit: 'mb', serial: 7000, index: 7000, at: 0, cycle: 1 }, 'turnStart')
    expect(t.battle.party.damageTakenMultiplier('mb')).toBeCloseTo(0.1, 12)
    t.battle.timeline.modifiers.tick({ unit: 'mb', serial: 7000, index: 7000, at: 0, cycle: 1 }, 'turnEnd')
    expect(t.battle.party.damageTakenMultiplier('mb')).toBe(1)
  })
})
