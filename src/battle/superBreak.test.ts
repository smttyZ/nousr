import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageRequest } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import type { HitPart } from './battle'
import type { SuperBreakHit } from './superBreak'

const generic = loadEnemyProfile('generic-moc')
/** Damage of 30 toughness at 100% in the fake kernel: 3000 against a broken enemy, 2700 (x0.9) against one that is not. */
const UNIT = 3000

const plain = (path: Kit['path'] = 'Destruction'): Kit => ({
  characterId: path,
  path,
  element: 'Fire',
  maxEnergy: 0,
  create: () => ({ actions: {}, attackerState: () => ({}), teammateState: () => ({}) }),
})

function setup(options: { toughness?: number, wbe?: number, enemyCount?: number, grant?: boolean, weaknesses?: 'all' | ['Ice'] } = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: ['a', 'b'].map((key) => ({
      key,
      kit: plain(),
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e6, def: 1000, baseSpd: 100 },
      kernel: {
        unit: { characterId: key, lightConeId: 'none', eidolon: 0, superimposition: 1 },
        build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
      },
    })),
    policy: [],
    profile: { ...generic, toughness: options.toughness ?? 90 },
    enemyCount: options.enemyCount ?? 1,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: {
      actionDamage: (request) => {
        requests.push(request)
        const broken = request.enemy?.weaknessBroken === true
        return fakeResult(
          { BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 5000 }], ...(request.superBreak && { SUPER_BREAK: [{ damage: broken ? UNIT : UNIT * 0.9 }] }) },
          { ...ZERO_STATS, breakEfficiency: options.wbe ?? 0 },
        )
      },
    },
  })
  const seen: SuperBreakHit[] = []
  if (options.grant !== false) {
    battle.superBreak.grant('test', (hit) => {
      seen.push(hit)
      return 1
    })
  }
  const dealt: EngineEvents['damageDealt'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => d.ability === 'SUPER_BREAK' && dealt.push(d))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const attack = (...parts: HitPart[]) => battle.attack({ attacker: 'a', ability: 'BASIC', parts })
  const act = (...parts: HitPart[]) => battle.performAction('a', 'basic', 'basic', () => attack(...parts))
  const hit = (toughness: number, extra: Partial<HitPart> = {}): HitPart => ({ shape: 'single', scaling: 1, hit: 0, toughness, ...extra }) as HitPart
  return { battle, requests, dealt, attacks, actions, seen, attack, act, hit }
}

describe('Super Break DMG', () => {
  it('counts nothing before the break, nor the hit that breaks; then price x toughness / 30', () => {
    const t = setup({ toughness: 60 })
    t.act(t.hit(30))
    t.act(t.hit(45))
    expect(t.battle.enemies.isBroken('enemy1')).toBe(true)
    expect(t.dealt).toEqual([])
    t.act(t.hit(45))
    expect(t.dealt.map((d) => [d.attacker, d.enemy, d.damage])).toEqual([['a', 'enemy1', UNIT * 1.5]])
    expect(t.actions.at(-1)!.damage).toBe(1000 + UNIT * 1.5)
  })

  it('counts the later hits of the attack that breaks', () => {
    const t = setup({ toughness: 50 })
    // 20 + 40 breaks on the second hit; the last 40 counts.
    t.act(t.hit(100, { toughnessHits: [0.2, 0.4, 0.4] }))
    expect(t.dealt.map((d) => d.damage)).toEqual([expect.closeTo((UNIT * 40) / 30, 9)])
    expect(t.attacks[0]!.brokenToughness).toEqual({ enemy1: expect.closeTo(40, 9) })
    // Two that count add up.
    t.act(t.hit(90, { toughnessHits: [0.5, 0.5] }))
    expect(t.attacks[1]!.brokenToughness).toEqual({ enemy1: expect.closeTo(90, 9) })
  })

  it('splits a bounce over its hits by itself, and takes the parts in order', () => {
    const t = setup({ toughness: 45 })
    t.act({ shape: 'bounce', scaling: 1, hits: 4, hit: 0, toughness: 15 })
    expect(t.dealt.map((d) => d.damage)).toEqual([expect.closeTo(UNIT * 0.5, 9)])
    const u = setup({ toughness: 45 })
    u.act(u.hit(45), u.hit(30))
    expect(u.dealt.map((d) => d.damage)).toEqual([UNIT])
  })

  it('is one instance per enemy after the whole action, however many attack calls it made', () => {
    const t = setup({ toughness: 30, enemyCount: 3 })
    t.battle.performAction('a', 'x', 'ultimate', () => {
      t.attack({ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 })
      t.attack({ shape: 'aoe', scaling: 1, hit: 0, toughness: 30 })
      t.attack(t.hit(15, { target: 'enemy1' } as never))
      expect(t.dealt).toEqual([])
    })
    expect(t.dealt.map((d) => [d.enemy, d.damage])).toEqual([['enemy1', UNIT * 1.5], ['enemy2', UNIT], ['enemy3', UNIT]])
  })

  it('has Weakness Break Efficiency in the toughness', () => {
    const t = setup({ toughness: 30, wbe: 0.5 })
    t.act(t.hit(30), t.hit(30))
    expect(t.dealt.map((d) => d.damage)).toEqual([UNIT * 1.5])
  })

  it('needs toughness to come off: not from an enemy without the weakness, unless the part ignores that', () => {
    const t = setup({ toughness: 30, weaknesses: ['Ice'] })
    t.act(t.hit(30, { ignoresWeakness: true }))
    t.act(t.hit(30))
    expect(t.dealt).toEqual([])
    t.act(t.hit(30, { ignoresWeakness: true }))
    expect(t.dealt).toHaveLength(1)
  })

  it('counts an unbroken enemy while a rule says so, at the unbroken price', () => {
    const t = setup({ toughness: 1000 })
    let zone = false
    const asked: SuperBreakHit[] = []
    t.battle.superBreak.countUnbroken('zone', (hit) => {
      asked.push(hit)
      return zone
    })
    t.act(t.hit(30))
    expect(t.dealt).toEqual([])
    zone = true
    t.act(t.hit(30))
    expect(t.dealt.map((d) => d.damage)).toEqual([UNIT * 0.9])
    t.battle.addMemosprite({ id: 'a.pet', owner: 'a', name: 'pet', maxHp: 1, baseAggro: 1, takeTurn: () => {} })
    t.battle.performAction('a.pet', 'x', 'skill', () => t.attack(t.hit(30)))
    expect(asked.at(-1)).toEqual({ attacker: 'a', actor: 'a.pet', enemy: 'enemy1' })
  })

  it('deals one instance per grant, at its own percentage, and tells each who acted', () => {
    const t = setup({ toughness: 30 })
    t.battle.superBreak.grant('half', ({ attacker }) => (attacker === 'a' ? 0.5 : 0))
    t.battle.addMemosprite({ id: 'a.pet', owner: 'a', name: 'pet', maxHp: 1, baseAggro: 1, takeTurn: () => {} })
    t.act(t.hit(30))
    t.battle.performAction('a.pet', 'x', 'skill', () => t.attack(t.hit(30)))
    expect(t.dealt.map((d) => d.damage)).toEqual([UNIT, UNIT * 0.5])
    expect(t.seen.at(-1)).toEqual({ attacker: 'a', actor: 'a.pet', enemy: 'enemy1' })
  })

  it('works for an attack outside any action', () => {
    const t = setup({ toughness: 30 })
    t.attack(t.hit(30))
    expect(t.attack(t.hit(30))).toBe(1000 + UNIT)
  })

  it('lets a kit deal its own instance', () => {
    const t = setup()
    expect(t.battle.superBreak.deal({ attacker: 'b', enemy: 'enemy1' }, 0.6, 15)).toBeCloseTo(UNIT * 0.9 * 0.3, 9)
    expect(t.battle.superBreak.deal({ attacker: 'b', enemy: 'enemy1' }, 0, 15)).toBe(0)
    expect(t.dealt).toHaveLength(1)
  })

  it('asks the kernel for the price only in a battle that can deal it', () => {
    const without = setup({ grant: false, toughness: 30 })
    without.act(without.hit(30))
    without.act(without.hit(30))
    expect(without.dealt).toEqual([])
    expect(without.requests.some((r) => 'superBreak' in r)).toBe(false)
    expect(() => without.battle.superBreak.deal({ attacker: 'a', enemy: 'enemy1' }, 1, 30)).toThrow('has no price')
  })

  it('refuses a split that does not add up, a negative percentage and a repeated id', () => {
    const t = setup({ toughness: 30 })
    expect(() => t.act(t.hit(30, { toughnessHits: [0.5, 0.4] }))).toThrow('do not add up to 1')
    expect(() => t.act(t.hit(30, { toughnessHits: [1.5, -0.5] }))).toThrow('do not add up to 1')
    expect(() => t.battle.superBreak.grant('test', () => 0)).toThrow('already defined')
    t.battle.superBreak.countUnbroken('zone', () => false)
    expect(() => t.battle.superBreak.countUnbroken('zone', () => false)).toThrow('already defined')
    t.battle.superBreak.grant('bad', () => -1)
    t.act(t.hit(30))
    expect(() => t.act(t.hit(30))).toThrow('must not be negative')
  })
})
