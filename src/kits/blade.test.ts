import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { Blade, HELLSCAPE } from './blade'
import type { Kit } from './kit'

const generic = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const me = 'blade'

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

interface Options {
  eidolon?: number
  enemies?: number
  levels?: (l: MemberLevels) => void
  policy?: Rule[]
  cycles?: number
  energy?: number
}

function setup(o: Options = {}) {
  const eidolon = o.eidolon ?? 0
  let levels: LevelView | undefined
  if (o.levels) {
    const table = loadLevelTable('1205', 1)!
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
    members: [member(me, Blade, 100), member('a', ally, 90)],
    policy: o.policy ?? [],
    profile: generic,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: o.cycles ?? 2,
    start: { energy: o.energy ?? 0, skillPoints: 3, techniques: false },
    kernel: {
      actionDamage: (request: DamageRequest) => {
        const hit = [{ damage: 1000, scaling: 1 }]
        // The fake kernel's Max HP grows with E4's stacks, as Fribbels' does.
        const stacks = Number(/"e4MaxHpIncreaseStacks":(\d)/.exec(JSON.stringify(request))?.[1] ?? 0)
        return fakeResult({ BASIC: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] }, { ...ZERO_STATS, HP: 10_000 + 2_000 * stacks })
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
  const turn = { serial: 1, index: 1, at: 0, cycle: 1 }
  const turnEnd = () => bus.emit('turnEnd', { unit: me, ...turn })
  const unit = () => battle.party.get(me)
  /** One enemy attack that takes HP from Blade: damage and expected hits. */
  const attacked = (damage: number, hits = 1, attack = 'strike') => {
    bus.emit('enemyAttack', { enemy, attack })
    battle.party.takeDamage(me, damage, enemy)
    bus.emit('allyHit', { unit: me, enemy, attack, hits, damage })
  }
  const spend = (amount: number) => battle.party.consumeHp(me, amount, me)
  const sum = (from = 0, ability?: string) =>
    dealt.slice(from).filter((d) => ability === undefined || d.ability === ability).reduce((x, d) => x + d.damage, 0)
  const aggro = () => battle.party.aggro(me)
  return { battle, instance, use, q, state, turnEnd, unit, attacked, spend, dealt, log, sum, aggro, enemy }
}

describe('Blade: actions', () => {
  it('Basic ATK: 50% Max HP, +20 energy, +1 Skill Point; 55% from E5', () => {
    const t = setup()
    t.use('basic')
    expect(t.sum()).toBeCloseTo(500)
    expect(t.unit().energy).toBeCloseTo(20)
    expect(t.battle.skillPoints).toBe(4)
    const e5 = setup({ eidolon: 5 })
    e5.use('basic')
    expect(e5.sum()).toBeCloseTo(550)
  })

  it('Skill: 1 Skill Point, 30% Max HP, Hellscape with aggro +1000%, then the Forest of Swords on the same turn', () => {
    const t = setup({ enemies: 3 })
    const aggro = t.aggro()
    t.use('skill')
    const beside = t.battle.adjacentEnemies(t.battle.primary).length
    expect(t.log).toEqual(['blade:skill', 'blade:forest_of_swords'])
    // 30% for the Skill, 10% for the enhanced Basic ATK.
    expect(t.unit().hp).toBeCloseTo(6_000)
    expect(t.sum()).toBeCloseTo(1300 + 520 * beside)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.unit().energy).toBeCloseTo(30)
    expect(t.q('charge')).toBe(2)
    expect(t.q('hellscape')).toBe(true)
    expect(t.aggro()).toBeCloseTo(aggro * 11)
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    expect(t.state().characterConditionals).toMatchObject({ enhancedStateActive: true, hpPercentLostTotal: 0 })
  })

  it('spending HP stops at 1 HP', () => {
    const t = setup()
    t.spend(9_000)
    t.use('skill')
    expect(t.unit().hp).toBe(1)
  })

  it('Hellscape counts the turn it is cast on: three Forest of Swords for one Skill', () => {
    const t = setup({
      cycles: 5,
      policy: [{ unit: me, use: 'skill', when: [] }, { unit: me, use: 'basic', when: [] }, { unit: 'a', use: 'basic', when: [] }],
    })
    t.battle.run()
    const mine = t.log.filter((x) => x.startsWith('blade:') && !x.endsWith('talent_fua'))
    expect(mine.slice(0, 6)).toEqual([
      'blade:skill', 'blade:forest_of_swords', 'blade:forest_of_swords', 'blade:forest_of_swords', 'blade:skill', 'blade:forest_of_swords',
    ])
  })

  it('Hellscape is counted down at the turn\'s end and takes the aggro with it', () => {
    const t = setup()
    const aggro = t.aggro()
    t.use('skill')
    expect(t.battle.timeline.modifiers.get(me, HELLSCAPE)?.duration).toMatchObject({ turns: 3, tick: 'turnEnd', countApplicationTurn: true })
    t.battle.timeline.modifiers.remove(me, HELLSCAPE)
    expect(t.aggro()).toBeCloseTo(aggro)
    expect(t.q('hellscape')).toBe(false)
  })

  it('Ultimate: HP to 50% (counted as lost), 150% + 120% of the tally, 60% + 60% beside, half the tally kept', () => {
    const t = setup({ enemies: 3 })
    t.spend(2_000)
    t.unit()
    t.battle.party.setEnergy(me, 130)
    t.use('ultimate')
    const beside = t.battle.adjacentEnemies(t.battle.primary).length
    // Tally 2000 spent + 3000 down to 50% = 5000 of 10000.
    expect(t.unit().hp).toBeCloseTo(5_000)
    expect(t.sum(0, 'ULT')).toBeCloseTo(1500 + 1200 * 0.5 + (600 + 600 * 0.5) * beside)
    expect(t.q('tally_share')).toBeCloseTo(0.25)
    expect(t.q('charge')).toBe(2)
    expect(t.unit().energy).toBeCloseTo(5)
  })

  it('Ultimate below 50% raises HP to 50% without a loss; B1 locked clears the tally; E3 scalings', () => {
    const t = setup({ levels: (l) => void (l.majorTraces = [false, true, true]) })
    t.spend(8_000)
    t.battle.party.setEnergy(me, 130)
    t.use('ultimate')
    expect(t.unit().hp).toBeCloseTo(5_000)
    expect(t.sum(0, 'ULT')).toBeCloseTo(1500 + 1200 * 0.8)
    expect(t.q('tally_share')).toBe(0)
    const e3 = setup({ eidolon: 3 })
    e3.battle.party.setEnergy(me, 130)
    e3.use('ultimate')
    // Tally 50%, and E1's 150% of it.
    expect(e3.sum(0, 'ULT')).toBeCloseTo(1620 + 1296 * 0.5 + 750)
  })

  it('the tally is capped at 90% of Max HP', () => {
    const t = setup()
    for (let i = 0; i < 3; i++) {
      t.attacked(4_000)
      t.battle.party.gainHp(me, 10_000)
    }
    expect(t.q('tally_share')).toBeCloseTo(0.9)
  })
})

describe('Blade: Talent', () => {
  it('1 Charge per attack that takes HP, by the chance, hits of one attack counted once; a shielded hit none', () => {
    const t = setup()
    t.attacked(100, 0.25)
    expect(t.q('charge')).toBeCloseTo(0.25)
    t.attacked(100, 3, 'sweep')
    expect(t.q('charge')).toBeCloseTo(1.25)
    t.battle.party.setShield(me, 's', 1_000, me)
    t.attacked(100)
    expect(t.q('charge')).toBeCloseTo(1.25)
    // HP an ally makes him spend counts.
    t.battle.party.consumeHp(me, 100, 'a')
    expect(t.q('charge')).toBeCloseTo(2.25)
  })

  it('5 Charge: the Follow-Up ATK at once, 130% on all, 25% healed, 10 + 15 energy, Charge to 0', () => {
    const t = setup({ enemies: 3 })
    for (let i = 0; i < 4; i++) t.attacked(1_000)
    expect(t.log).toEqual([])
    t.attacked(1_000)
    expect(t.log).toEqual(['blade:talent_fua'])
    expect(t.q('charge')).toBe(0)
    expect(t.sum(0, 'FUA')).toBeCloseTo(1300 * 3)
    expect(t.unit().energy).toBeCloseTo(25)
    // 5000 + 2500 healed, and 20% more (B2).
    expect(t.unit().hp).toBeCloseTo(8_000)
  })

  it('a fifth Charge from his own action waits for the action to end', () => {
    const t = setup()
    for (let i = 0; i < 4; i++) t.attacked(100)
    t.use('skill')
    expect(t.log).toEqual(['blade:skill', 'blade:talent_fua', 'blade:forest_of_swords'])
    expect(t.q('charge')).toBe(1)
  })

  it('B3 locked: no extra energy, and Fribbels\' +20% is taken off', () => {
    const t = setup({ levels: (l) => void (l.majorTraces = [true, true, false]) })
    for (let i = 0; i < 5; i++) t.attacked(100)
    expect(t.unit().energy).toBeCloseTo(10)
    expect(t.state().injectedBuffs).toContainEqual(expect.objectContaining({ stat: 'DMG_PERCENT', value: -0.2, damageType: 'FUA' }))
  })

  it('B2: healing +20%, and 25% of the healed amount, overheal included, goes to the tally', () => {
    const t = setup()
    t.spend(2_000)
    t.battle.party.heal(me, 1_000, 'a')
    expect(t.unit().hp).toBeCloseTo(9_200)
    expect(t.q('tally_share')).toBeCloseTo((2_000 + 300) / 10_000)
    t.battle.party.heal(me, 2_000, 'a')
    expect(t.q('tally_share')).toBeCloseTo((2_000 + 300 + 600) / 10_000)
    const locked = setup({ levels: (l) => void (l.majorTraces = [true, false, true]) })
    locked.spend(2_000)
    locked.battle.party.heal(me, 1_000, 'a')
    expect(locked.unit().hp).toBeCloseTo(9_000)
    expect(locked.q('tally_share')).toBeCloseTo(0.2)
  })

  it('a downed Blade loses Charge, tally and Hellscape', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.bus.emit('unitDowned', { unit: me, at: 0 })
    expect([t.q('charge'), t.q('tally_share'), t.q('hellscape')]).toEqual([0, 0, false])
  })

  it('Technique: 20% Max HP spent, counted for tally and Charge', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: true })
    expect(t.unit().hp).toBeCloseTo(8_000)
    expect([t.q('charge'), t.q('tally_share')]).toEqual([1, 0.2])
    const off = setup()
    off.instance.onBattleStart!({ techniques: false })
    expect(off.unit().hp).toBe(10_000)
  })
})

describe('Blade: eidolons and levels', () => {
  it('E1: the Forest of Swords adds 150% of the tally on the target only', () => {
    const t = setup({ eidolon: 1, enemies: 3 })
    t.spend(1_000)
    t.use('skill')
    const beside = t.battle.adjacentEnemies(t.battle.primary).length
    // Tally 1000 + 3000 + 1000 = 50%.
    expect(t.sum()).toBeCloseTo(1300 + 750 + 520 * beside)
    const e0 = setup()
    e0.spend(1_000)
    e0.use('skill')
    expect(e0.sum()).toBeCloseTo(1300)
  })

  it('E4: falling to 50% HP raises Max HP by 20% of it, twice at most', () => {
    const t = setup({ eidolon: 4 })
    t.spend(4_999)
    expect(t.q('max_hp_stacks')).toBe(0)
    t.spend(1)
    expect(t.q('max_hp_stacks')).toBe(1)
    expect(t.unit().maxHp).toBeCloseTo(12_000)
    expect(t.unit().hp).toBeCloseTo(7_000)
    t.spend(1_000)
    expect(t.q('max_hp_stacks')).toBe(2)
    expect(t.unit().maxHp).toBeCloseTo(14_000)
    t.battle.party.gainHp(me, 14_000)
    t.battle.party.heal(me, 1, 'a')
    t.spend(8_000)
    expect(t.q('max_hp_stacks')).toBe(2)
    expect(t.state().characterConditionals!.e4MaxHpIncreaseStacks).toBe(2)
    const e3 = setup({ eidolon: 3 })
    e3.spend(6_000)
    expect(e3.q('max_hp_stacks')).toBe(0)
  })

  it('E4: staying below 50% does not stack again', () => {
    const t = setup({ eidolon: 4 })
    t.spend(8_000)
    t.spend(100)
    expect(t.q('max_hp_stacks')).toBe(1)
  })

  it('E6: 4 Charge and the Follow-Up ATK 50% Max HP stronger', () => {
    const t = setup({ eidolon: 6 })
    for (let i = 0; i < 4; i++) t.attacked(100)
    expect(t.log).toContain('blade:talent_fua')
    expect(t.sum(0, 'FUA')).toBeCloseTo(1430 + 500)
  })

  it('a lower Skill level takes the difference off Hellscape\'s DMG boost, only in Hellscape', () => {
    const t = setup({ levels: (l) => void (l.abilities.skill = 1) })
    expect(t.state().injectedBuffs).toEqual([])
    t.use('skill')
    expect(t.state().injectedBuffs!.find((b) => b.stat === 'DMG_PERCENT')!.value).toBeLessThan(0)
    const max = setup()
    max.use('skill')
    expect(max.state().injectedBuffs).toEqual([])
  })

  it('lower Basic ATK, Ultimate and Talent levels lower their multipliers', () => {
    const run = (levels?: (l: MemberLevels) => void) => {
      const t = setup(levels ? { levels } : {})
      t.use('skill')
      const basic = t.sum(0, 'BASIC')
      for (let i = 0; i < 3; i++) t.attacked(100)
      t.battle.party.setEnergy(me, 130)
      t.use('ultimate')
      return [basic, t.sum(0, 'FUA'), t.sum(0, 'ULT')]
    }
    const max = run()
    const low = run((l) => void (l.abilities = { ...l.abilities, basic: 1, ult: 1, talent: 1 }))
    expect(max[0]).toBeCloseTo(1300)
    for (let i = 0; i < 3; i++) expect(low[i]).toBeLessThan(max[i]!)
  })
})
