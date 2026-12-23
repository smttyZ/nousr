import { describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { RutilantArena, ScholarLostInErudition } from '../../equipment/index'
import { OnlySilenceRemains } from '../../equipment/onlySilenceRemains'
import { DanHeng } from '../../kits/danHeng'
import type { Rule } from '../../scenario/types'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { DamageRequest } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Dan Heng through the real kernel, on his standard build and Only Silence Remains. */
const kernel = new FribbelsKernel()
const profile = loadEnemyProfile('generic-moc')
const build = resolveStandardBuild(loadStandardBuild('1002', 0)).build

const unit = (eidolon: number) => ({ characterId: kernel.characterId('1002', 0), lightConeId: '21003', eidolon, superimposition: 1 })

function battleOf(options: { eidolon?: number, enemies?: number, policy?: Rule[], cycles?: number, techniques?: boolean } = {}) {
  const eidolon = options.eidolon ?? 0
  const dh: MemberSetup = {
    key: 'dh',
    kit: DanHeng,
    eidolon,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 135 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: OnlySilenceRemains, sets: [{ module: ScholarLostInErudition, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [dh],
    policy: options.policy ?? [{ unit: 'dh', use: 'basic', when: [] }],
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 3,
    start: { energy: 0, skillPoints: 3, techniques: options.techniques ?? false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const use = (name: string) => battle.member('dh').instance.actions[name]!.use()
  const last = (ability: string) => dealt.filter((d) => d.ability === ability && d.enemy === battle.primary).at(-1)!.damage
  const slow = () => battle.applyDebuff({ id: 'test.slow', target: battle.primary, source: 'dh', spdPct: -0.1 })
  return { battle, dealt, actions, use, last, slow }
}

/** `setConditionals` is what the set modules say now (Scholar Lost in Erudition's state), as the battle sends it. */
function request(eidolon: number, conditionals: Record<string, boolean>, enemies = 1, setConditionals: DamageRequest['setConditionals'] = undefined): DamageRequest {
  return {
    attacker: {
      ...unit(eidolon),
      characterConditionals: { talentPenBuff: false, enemySlowed: false, spdBuff: false, e1EnemyHp50: eidolon >= 1, ...conditionals },
    },
    ...(setConditionals && { setConditionals }),
    teammates: [],
    build,
    enemy: { count: enemies, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false },
  }
}

/** The set conditionals the battle sends for this member now. */
function setsOf(t: ReturnType<typeof battleOf>): DamageRequest['setConditionals'] {
  const merged = {}
  for (const gear of t.battle.member('dh').equipmentInstances) Object.assign(merged, gear.attackerState?.(t.battle.primary)?.setConditionals)
  return Object.keys(merged).length > 0 ? merged : undefined
}

describe('single actions are Fribbels\' numbers', () => {
  it.each([0, 3, 5])('E%i: Basic ATK, Skill, and the Ultimate on an enemy that is not Slowed', (eidolon) => {
    for (const [name, ability] of [['basic', 'BASIC'], ['skill', 'SKILL'], ['ultimate', 'ULT']] as const) {
      const t = battleOf({ eidolon })
      if (name === 'ultimate') t.battle.party.setEnergy('dh', 100)
      const sets = setsOf(t)
      t.use(name)
      expect(t.last(ability), name).toBeCloseTo(kernel.actionDamage(request(eidolon, {}, 1, sets)).damage[ability]!, 6)
    }
  })

  it.each([0, 5])('E%i: against a Slowed target the Ultimate has the extra multiple and the Basic ATK +40%%', (eidolon) => {
    const t = battleOf({ eidolon })
    t.slow()
    t.battle.party.setEnergy('dh', 100)
    const sets = setsOf(t)
    t.use('ultimate')
    const slowed = kernel.actionDamage(request(eidolon, { enemySlowed: true }, 1, sets))
    expect(slowed.hits.ULT![0]!.scaling).toBeCloseTo(eidolon >= 5 ? 5.616 : 5.2, 10)
    expect(t.last('ULT')).toBeCloseTo(slowed.damage.ULT!, 6)
    const b = battleOf({ eidolon })
    b.slow()
    b.use('basic')
    expect(b.last('BASIC')).toBeCloseTo(kernel.actionDamage(request(eidolon, { enemySlowed: true }, 1, setsOf(battleOf({ eidolon })))).damage.BASIC!, 6)
  })

  it('a slow that is there with a chance prices the Ultimate in that share of the states', () => {
    const t = battleOf()
    t.battle.applyDebuff({ id: 'test.slow', target: t.battle.primary, source: 'dh', spdPct: -0.1, chance: 0.25 })
    t.battle.party.setEnergy('dh', 100)
    const sets = setsOf(t)
    t.use('ultimate')
    const price = (enemySlowed: boolean) => kernel.actionDamage(request(0, { enemySlowed }, 1, sets)).damage.ULT!
    expect(t.last('ULT')).toBeCloseTo(0.25 * price(true) + 0.75 * price(false), 6)
  })

  it('the Talent\'s RES PEN', () => {
    const t = battleOf()
    t.battle.timeline.modifiers.apply({ id: 'danheng.talent_pen:dh', target: 'dh', source: 'dh' })
    const sets = setsOf(t)
    t.use('basic')
    expect(t.last('BASIC')).toBeCloseTo(kernel.actionDamage(request(0, { talentPenBuff: true }, 1, sets)).damage.BASIC!, 6)
  })

  it('technique: ATK +40% raises the Basic ATK', () => {
    const run = (techniques: boolean) => {
      const t = battleOf({ techniques })
      for (const m of t.battle.members) m.instance.onBattleStart?.({ techniques })
      t.use('basic')
      return t.last('BASIC')
    }
    expect(run(true)).toBeGreaterThan(run(false) * 1.1)
  })
})

describe('Only Silence Remains is counted once, by the enemy count', () => {
  it('CRIT Rate +12% with 2 or fewer enemies, not with 3 or 5', () => {
    const cr = (enemies: number) => battleOf({ enemies }).battle.combatStats('dh').CR
    expect(cr(1) - cr(3)).toBeCloseTo(0.12, 4)
    expect(cr(2)).toBeCloseTo(cr(1), 6)
    expect(cr(5)).toBeCloseTo(cr(3), 6)
  })
})

describe('whole battles on the standard build, techniques on', () => {
  const policy: Rule[] = [
    { unit: 'dh', use: 'ultimate', when: [] },
    { unit: 'dh', use: 'skill', when: [{ what: 'team.skill_points', min: 1 }] },
    { unit: 'dh', use: 'basic', when: [] },
  ]
  it.each([1, 3, 5])('%i enemies', (enemies) => {
    const { battle, actions } = battleOf({ enemies, policy, cycles: 5, techniques: true })
    const result = battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(Number.isFinite(result.totalDamage)).toBe(true)
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['skill', 'ultimate', 'basic']))
  })
})
