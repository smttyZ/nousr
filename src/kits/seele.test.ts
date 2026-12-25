import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import type { EngineEvents, UnitId } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { AMPLIFICATION, FLURRY, Seele, seeleScalings, SPEED } from './seele'

const profile = { ...loadEnemyProfile('generic-moc'), hp: 1_000_000, toughness: 1_000_000 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the multiple. */
function makeKernel(): DamageKernel {
  return {
    actionDamage() {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
    },
  }
}

/** A teammate whose actions hit what the test says. */
function ally(): Kit {
  return {
    characterId: '1308',
    path: 'Nihility',
    element: 'Lightning',
    maxEnergy: 0,
    create: (battle, self) => {
      const action = (name: string, kind: EngineEvents['actionUsed']['kind'], shape: 'single' | 'aoe' | 'none') => ({
        kind: 'basic' as const,
        canUse: () => true,
        use: (target?: string) => battle.performAction(self.key, name, kind, () => {
          if (shape === 'aoe') battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
          if (shape === 'single') battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, ...(target && { target }) }] })
        }),
      })
      return {
        actions: {
          basic: action('basic', 'basic', 'single'),
          aoe: action('aoe', 'skill', 'aoe'),
          zone: action('zone', 'trigger', 'single'),
          buff: action('buff', 'skill', 'none'),
        },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }
    },
  }
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1102', 1)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  levels?: LevelView
  techniques?: boolean
  enemies?: number
  skillPoints?: number
  hp?: number
  allySpd?: number
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const member = (key: string, kit: Kit, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: key === 'seele' ? eidolon : 0,
    affinitiveEidolon: false,
    ...(key === 'seele' && options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd },
    kernel: { unit: { characterId: key === 'seele' ? '1102b1' : '1308', lightConeId: '23001', eidolon, superimposition: 1 }, build: noBuild },
  })
  const requests: DamageRequest[] = []
  const inner = makeKernel()
  const battle = new Battle({
    members: [member('seele', Seele, 100), member('ally', ally(), options.allySpd ?? 100)],
    policy: [{ unit: 'seele', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile: { ...profile, ...(options.hp !== undefined && { hp: options.hp }) },
    enemyCount: options.enemies ?? 3,
    weaknesses: 'all',
    cycles: 30,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel: { actionDamage: (r) => { requests.push(r); return inner.actionDamage(r) } },
  })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const me = battle.member('seele').instance
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const act = (name = 'basic', target?: string) => battle.member('ally').instance.actions[name]!.use(target)
  const ult = (target?: string) => {
    battle.party.setEnergy('seele', 120)
    use('ultimate', target)
  }
  const state = (enemy: UnitId = battle.primary) => me.attackerState(enemy)
  const cond = (name: string, enemy?: UnitId) => state(enemy).characterConditionals![name]
  const injected = (stat: string) => (state().injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((n, b) => n + b.value, 0)
  const has = (id: string, unit: UnitId = 'seele') => battle.timeline.modifiers.has(unit, `${id}:seele`)
  const read = (name: string) => me.quantities![name]!()
  const by = (ability: string) => dealt.filter((d) => d.attacker === 'seele' && d.ability === ability)
  const autos = () => actions.filter((a) => a.action === 'talent_skill')
  const energy = () => battle.party.get('seele').energy
  const hurt = (enemy: UnitId, share: number) => battle.dealFlatDamage({ attacker: 'ally', enemy, amount: share * battle.enemyHp(enemy).max, kind: 'FLAT', label: 'TEST' })
  /** Runs the timeline up to and including the next turn of `unit`, doing `during` in it. */
  const turn = (unit: string, during: () => void = () => {}) => {
    let done = false
    for (let i = 0; !done && i < 100; i++) {
      battle.timeline.step((t) => {
        if (t.unit === unit) {
          done = true
          during()
        }
      })
    }
    expect(done).toBe(true)
  }
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  return { battle, me, use, act, ult, state, cond, injected, has, read, by, autos, energy, hurt, turn, actions, dealt, requests, left, mid, right }
}

describe('Basic ATK', () => {
  it('deals 100% (E5 110%), gives 20 energy and 1 SP, and removes 30 toughness', () => {
    const t = setup({ skillPoints: 2 })
    t.use('basic')
    expect(t.by('BASIC')[0]!.damage).toBeCloseTo(1000, 9)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    const e5 = setup({ eidolon: 5 })
    e5.use('basic')
    expect(e5.by('BASIC')[0]!.damage).toBeCloseTo(1100, 9)
    expect(seeleScalings(4).basic).toBe(1)
  })

  it('advances her next action 20% with Rippling Waves, not without the trace', () => {
    const gauge = (major3: boolean) => {
      const t = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = major3 }) })
      let after = 0
      t.turn('seele', () => {
        t.use('basic')
        after = t.battle.timeline.gauge('seele')
      })
      return after
    }
    expect(gauge(true)).toBeCloseTo(8000, 6)
    expect(gauge(false)).toBeCloseTo(10_000, 6)
  })
})

describe('Skill', () => {
  it('spends 1 SP, gives 30 energy, deals 360% (E3 396%) and adds 25% SPD before the damage', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.cond('speedBoostStacks')))
    t.use('skill')
    expect(t.by('SKILL')[0]!.damage).toBeCloseTo(3600, 9)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    expect(seen[0]).toBe(1)
    expect(t.battle.timeline.spd('seele')).toBeCloseTo(125, 9)
    const e3 = setup({ eidolon: 3 })
    e3.use('skill')
    expect(e3.by('SKILL')[0]!.damage).toBeCloseTo(3960, 9)
    expect(setup({ skillPoints: 0 }).me.actions.skill!.canUse()).toBe(false)
  })

  it('the SPD buff lasts 3 turns after the one it is given in, counted at turn end', () => {
    const t = setup()
    t.turn('seele', () => t.use('skill'))
    t.turn('seele')
    t.turn('seele')
    let during = false
    t.turn('seele', () => { during = t.has(SPEED) })
    expect(during).toBe(true)
    expect(t.has(SPEED)).toBe(false)
    expect(t.battle.timeline.spd('seele')).toBeCloseTo(100, 9)
  })

  it('does not stack below E2, stacks to 2 from E2', () => {
    for (const [eidolon, stacks] of [[0, 1], [2, 2]] as const) {
      const t = setup({ eidolon })
      t.use('skill')
      t.use('skill')
      t.use('skill')
      expect(t.cond('speedBoostStacks')).toBe(stacks)
      expect(t.battle.timeline.spd('seele')).toBeCloseTo(100 + 25 * stacks, 9)
    }
  })

  it('refuses an ally as its target', () => {
    expect(() => setup().use('skill', 'ally')).toThrow('not an enemy')
  })
})

describe('Ultimate and Amplification', () => {
  it('costs 120, gives 5 back, deals 720% (E5 792%) already Amplified', () => {
    const t = setup()
    const seen: unknown[] = []
    t.battle.timeline.bus.on('damageDealt', () => seen.push(t.cond('buffedState')))
    t.ult()
    expect(t.by('ULT')[0]!.damage).toBeCloseTo(7200, 9)
    expect(t.energy()).toBe(5)
    expect(seen).toEqual([true])
    const e5 = setup({ eidolon: 5 })
    e5.ult()
    expect(e5.by('ULT')[0]!.damage).toBeCloseTo(7920, 9)
  })

  it('needs 120 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('seele', 119)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('seele', 120)
    expect(t.me.actions.ultimate!.canUse()).toBe(true)
  })

  it('lasts 3 turns, counted at her turn end', () => {
    const t = setup()
    t.turn('seele', () => t.ult())
    t.turn('seele')
    t.turn('seele')
    let during = false
    t.turn('seele', () => { during = t.has(AMPLIFICATION) })
    expect(during).toBe(true)
    expect(t.cond('buffedState')).toBe(false)
  })

  it('outside her turn, covers her next 3 turns', () => {
    const t = setup()
    t.ult()
    t.turn('seele')
    t.turn('seele')
    expect(t.has(AMPLIFICATION)).toBe(true)
    t.turn('seele')
    expect(t.has(AMPLIFICATION)).toBe(false)
  })

  it('the Technique starts the battle Amplified', () => {
    expect(setup({ techniques: true }).cond('buffedState')).toBe(true)
    expect(setup({ techniques: false }).cond('buffedState')).toBe(false)
  })

  it('scales its DMG bonus with the Talent level and cancels the RES PEN of a locked trace, only while Amplified', () => {
    const t = setup({ levels: levelView(0, (l) => { l.abilities.talent = 6; l.majorTraces[1] = false }) })
    expect(t.state().injectedBuffs).toBeUndefined()
    t.ult()
    expect(t.injected('DMG_PERCENT')).toBeCloseTo(0.6 - 0.8, 9)
    expect(t.injected('RES_PEN')).toBeCloseTo(-0.25, 9)
    const full = setup()
    full.ult()
    expect(full.state().injectedBuffs).toBeUndefined()
  })

  it('never counts a defeat for Nightshade', () => {
    expect(setup().cond('dmgBoostStacks')).toBe(0)
  })

  it('scales multiples with ability levels', () => {
    const t = setup({ levels: levelView(0, (l) => { l.abilities.basic = 1; l.abilities.skill = 1; l.abilities.ult = 1 }) })
    t.use('basic')
    t.use('skill')
    t.ult()
    expect(t.by('BASIC')[0]!.damage).toBeCloseTo(500, 9)
    expect(t.by('SKILL')[0]!.damage).toBeCloseTo(1800, 9)
    expect(t.by('ULT')[0]!.damage).toBeCloseTo(3600, 9)
  })
})

describe('Talent: the automatic Skill', () => {
  it('fires when an ally attacks an enemy at 50% HP or below, not above', () => {
    const t = setup()
    t.hurt(t.mid, 0.4)
    t.act()
    expect(t.autos()).toHaveLength(0)
    t.hurt(t.mid, 0.11)
    t.act()
    expect(t.autos()).toHaveLength(1)
    expect(t.autos()[0]!.kind).toBe('skill')
    expect(t.autos()[0]!.enemiesHit).toEqual([t.mid])
  })

  it('counts exactly 50% (after the attack)', () => {
    const t = setup()
    t.hurt(t.mid, 0.499)
    t.act()
    expect(t.autos()).toHaveLength(1)
  })

  it('takes no SP, gives no energy, gives the SPD buff', () => {
    const t = setup({ skillPoints: 0 })
    t.hurt(t.mid, 0.6)
    t.act()
    expect(t.battle.skillPoints).toBe(0)
    expect(t.energy()).toBe(0)
    expect(t.has(SPEED)).toBe(true)
    expect(t.by('SKILL')[0]!.damage).toBeCloseTo(3600, 9)
  })

  it('only once until the start of her turn', () => {
    // The ally is fast, so its turn comes before hers.
    const t = setup({ allySpd: 300 })
    t.hurt(t.mid, 0.6)
    t.act()
    t.act()
    expect(t.autos()).toHaveLength(1)
    t.turn('ally', () => t.act())
    expect(t.autos()).toHaveLength(1)
    t.turn('seele')
    t.act()
    expect(t.autos()).toHaveLength(2)
  })

  it('also fires after her own attack', () => {
    const t = setup()
    t.hurt(t.mid, 0.6)
    t.use('basic')
    expect(t.autos()).toHaveLength(1)
  })

  it('takes the attacked enemy with the lowest HP, not an unattacked one', () => {
    const t = setup()
    t.hurt(t.left, 0.9)
    t.hurt(t.mid, 0.6)
    t.hurt(t.right, 0.7)
    t.act('basic', t.mid)
    expect(t.autos()[0]!.enemiesHit).toEqual([t.mid])
    const all = setup()
    all.hurt(all.left, 0.6)
    all.hurt(all.right, 0.9)
    all.act('aoe')
    expect(all.autos()[0]!.enemiesHit).toEqual([all.right])
    const tie = setup()
    for (const enemy of [tie.left, tie.mid, tie.right]) tie.hurt(enemy, 0.6)
    tie.act('aoe')
    expect(tie.autos()[0]!.enemiesHit).toEqual([tie.battle.primary])
  })

  it('does not answer a trigger or an action that attacks nothing', () => {
    const t = setup()
    t.hurt(t.mid, 0.6)
    t.act('zone')
    t.act('buff')
    expect(t.autos()).toHaveLength(0)
  })

  it('does not answer a battle-event summon', () => {
    const t = setup()
    t.hurt(t.mid, 0.6)
    onSummonTurn(t.battle, 'ally', () => t.act())
    expect(t.autos()).toHaveLength(0)
  })

  it('does not fire while she is downed', () => {
    const t = setup()
    t.hurt(t.mid, 0.6)
    t.battle.party.takeDamage('seele', 2_000_000, 'enemy1')
    t.act()
    expect(t.autos()).toHaveLength(0)
  })
})

describe('E1', () => {
  it('switches on per enemy at 80% HP or below, from E1', () => {
    const t = setup({ eidolon: 1 })
    t.hurt(t.mid, 0.19)
    t.hurt(t.left, 0.2)
    expect(t.cond('e1EnemyHp80CrBoost', t.mid)).toBe(false)
    expect(t.cond('e1EnemyHp80CrBoost', t.left)).toBe(true)
    const e0 = setup()
    e0.hurt(e0.left, 0.5)
    expect(e0.cond('e1EnemyHp80CrBoost', e0.left)).toBe(false)
  })
})

describe('E6: Butterfly Flurry', () => {
  it('adds True DMG of 30% of the Ultimate to later attacks on the target, by anyone, and leaves Fribbels off', () => {
    const t = setup({ eidolon: 6 })
    t.ult(t.mid)
    expect(t.cond('e6UltTargetDebuff')).toBe(false)
    expect(t.by('E6_TRUE_DMG')).toHaveLength(0)
    expect(t.has(FLURRY, t.mid)).toBe(true)
    expect(t.battle.debuffCount(t.mid)).toBeGreaterThan(0)
    t.act('basic', t.mid)
    expect(t.by('E6_TRUE_DMG').map((d) => d.damage)).toEqual([expect.closeTo(0.3 * 7920, 6)])
    t.act('basic', t.left)
    expect(t.by('E6_TRUE_DMG')).toHaveLength(1)
    t.use('basic', t.mid)
    expect(t.by('E6_TRUE_DMG')).toHaveLength(2)
  })

  it('an Ultimate on a flagged enemy first deals the old value', () => {
    const t = setup({ eidolon: 6 })
    t.ult(t.mid)
    t.ult(t.mid)
    expect(t.by('E6_TRUE_DMG')).toHaveLength(1)
  })

  it('lasts 3 of the enemy\'s turns', () => {
    const t = setup({ eidolon: 6 })
    t.ult(t.mid)
    t.turn(t.mid)
    t.turn(t.mid)
    expect(t.has(FLURRY, t.mid)).toBe(true)
    t.turn(t.mid)
    expect(t.has(FLURRY, t.mid)).toBe(false)
    t.act('basic', t.mid)
    expect(t.by('E6_TRUE_DMG')).toHaveLength(0)
  })

  it('goes when she is downed, and is not there below E6', () => {
    const t = setup({ eidolon: 6 })
    t.ult(t.mid)
    t.battle.party.takeDamage('seele', 2_000_000, 'enemy1')
    expect(t.has(FLURRY, t.mid)).toBe(false)
    const e5 = setup({ eidolon: 5 })
    e5.ult(e5.mid)
    expect(e5.has(FLURRY, e5.mid)).toBe(false)
  })
})
