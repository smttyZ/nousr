import { describe, expect, it } from 'vitest'
import { Battle, FROZEN } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import { EXTRA_ABILITY, type DamageKernel, type DamageRequest } from '../kernel/types'
import { FULL_BUILD, LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { E2_SLOW, Gepard, gepardScalings, SHIELD_KEY } from './gepard'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
/** His DEF as the fake kernel reports it. */
const DEF = 2000
/** The Ultimate's shield at that DEF: 45% x 2000 + 600. */
const ULT = 1500

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const kernel: DamageKernel = {
  actionDamage(request: DamageRequest) {
    const s = gepardScalings(request.attacker.eidolon)
    const hit = (scaling: number) => [{ damage: 1000 * scaling, scaling }]
    return fakeResult(
      { BASIC: hit(s.basic), SKILL: hit(s.skill), [EXTRA_ABILITY]: (request.extraHits ?? []).flatMap(() => hit(1)) },
      { ATK: 1000, DEF, HP: 3000, SPD: 0, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0 },
    )
  },
}

const member = (key: string, kit: Kit, characterId: string, eidolon = 0, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 100_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

function setup(options: { eidolon?: number, levels?: LevelView } & Partial<BattleSetup> = {}) {
  const { eidolon = 0, levels, ...rest } = options
  const battle = new Battle({
    members: [member('gep', Gepard, '1104', eidolon, levels ? { levels } : {}), member('ally', Ally, 'ally')],
    policy: [{ unit: 'gep', use: 'skill', when: [] }, { unit: 'gep', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel,
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  const instance = battle.member('gep').instance
  const act = instance.actions
  const read = (name: string) => Number(instance.quantities![name]!())
  const shield = (key: string) => battle.party.shieldOf(key, SHIELD_KEY)
  let serial = 1000
  const turn = (unit: string) => ({ unit, serial: ++serial, index: 1, at: 0, cycle: 1 })
  const endTurn = (unit: string) => battle.timeline.modifiers.tick(turn(unit), 'turnEnd')
  const enemyTurn = () => {
    const t = turn('enemy1')
    battle.timeline.bus.emit('turnStart', t)
    battle.enemies.takeTurn(t)
    battle.timeline.modifiers.tick(t, 'turnEnd')
  }
  const ult = () => {
    battle.party.setEnergy('gep', 100)
    act.ultimate!.use()
  }
  const kill = () => battle.party.takeDamage('gep', 1e9, 'enemy1')
  return { battle, instance, act, read, shield, dealt, endTurn, enemyTurn, ult, kill }
}

const levelsWithout = (major: 1 | 2): LevelView => {
  const table = loadLevelTable('1104', 0)!
  const levels = maxLevels(table, 0)
  const majorTraces = [...levels.majorTraces] as typeof levels.majorTraces
  majorTraces[major - 1] = false
  return new LevelView(table, { ...levels, majorTraces }, 0)
}

describe('Gepard: numbers from the kit text', () => {
  it('by eidolon: E3 raises Ultimate and Talent, E5 Skill and Basic ATK', () => {
    expect(gepardScalings(0)).toEqual({ basic: 1, skill: 2, frozen: 0.6, ultShield: { defShare: 0.45, flat: 600 }, talentRestore: 0.5 })
    expect(gepardScalings(3)).toMatchObject({ basic: 1, skill: 2, ultShield: { defShare: 0.48, flat: 667.5 }, talentRestore: 0.55 })
    expect(gepardScalings(5)).toMatchObject({ basic: 1.1, skill: 2.2, frozen: 0.66 })
    expect(FULL_BUILD.major(1)).toBe(true)
    expect(Gepard.abilityVersions).toEqual([0])
  })

  it('Basic ATK and Skill: energy, Skill Points, toughness and damage', () => {
    const t = setup()
    t.act.basic!.use()
    expect([t.battle.party.get('gep').energy, t.battle.skillPoints]).toEqual([20, 5])
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - 30)
    t.act.skill!.use()
    expect([t.battle.party.get('gep').energy, t.battle.skillPoints]).toEqual([50, 4])
    expect(t.battle.enemies.toughness('enemy1')).toBeCloseTo(480 - 90)
    expect(t.dealt.map((d) => [d.ability, d.damage])).toEqual([['BASIC', 1000], ['SKILL', 2000]])
  })
})

describe('Gepard: Freeze', () => {
  it('the Skill freezes; the enemy takes 60% ATK at the start of its turn, once, and does not act', () => {
    const t = setup()
    t.act.skill!.use()
    expect([t.battle.enemies.isFrozen('enemy1'), t.battle.timeline.modifiers.has('enemy1', FROZEN)]).toEqual([true, true])
    t.dealt.length = 0
    const hp = t.battle.party.get('ally').hp
    t.enemyTurn()
    expect(t.dealt.map((d) => d.damage)).toEqual([600])
    expect(t.battle.party.get('ally').hp).toBe(hp)
    expect(t.battle.timeline.modifiers.has('enemy1', FROZEN)).toBe(false)
    t.dealt.length = 0
    t.enemyTurn()
    expect(t.dealt).toEqual([])
    expect(t.battle.party.get('ally').hp).toBeLessThan(hp)
  })

  it('an enemy with Control RES is not frozen', () => {
    const t = setup({ profile: { ...profile, controlRes: 0.2 } })
    t.act.skill!.use()
    expect([t.battle.enemies.isFrozen('enemy1'), t.battle.timeline.modifiers.has('enemy1', FROZEN)]).toEqual([false, false])
  })

  it('E2: -20% SPD from the moment it unfreezes, for one turn (a real battle)', () => {
    for (const [eidolon, expected] of [[2, [false, false, true, false]], [0, [false, false, false, false]]] as const) {
      const t = setup({ eidolon })
      const slowed: boolean[] = []
      const spd: number[] = []
      t.battle.timeline.bus.on('turnStart', ({ unit }) => {
        if (unit !== 'enemy1') return
        slowed.push(t.battle.timeline.modifiers.has('enemy1', `${E2_SLOW}:gep`))
        spd.push(t.battle.timeline.spd('enemy1'))
      })
      t.battle.run()
      expect(slowed.slice(0, 4), `E${eidolon}`).toEqual(expected)
      expect(spd[2]).toBeCloseTo(eidolon >= 2 ? 158.4 * 0.8 : 158.4)
    }
  })

  it('E2: a Freeze that is not from his Skill slows nothing', () => {
    const t = setup({ eidolon: 2 })
    t.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'ally', duration: { turns: 1, tick: 'turnEnd' } })
    t.battle.enemies.freeze('enemy1')
    t.enemyTurn()
    expect(t.battle.timeline.modifiers.has('enemy1', `${E2_SLOW}:gep`)).toBe(false)
  })
})

describe('Gepard: shields', () => {
  it('the Ultimate shields all allies for 3 of their turns: 45% DEF + 600, +5 energy', () => {
    const t = setup()
    t.ult()
    expect([t.shield('gep'), t.shield('ally'), t.battle.party.get('gep').energy]).toEqual([ULT, ULT, 5])
    t.endTurn('ally')
    t.endTurn('ally')
    expect(t.shield('ally')).toBe(ULT)
    t.endTurn('ally')
    expect([t.shield('ally'), t.shield('gep')]).toEqual([0, ULT])
  })

  it('E3: 48% DEF + 667.5; a second Ultimate replaces the shield, it does not add', () => {
    const t = setup({ eidolon: 3 })
    t.ult()
    t.battle.party.takeDamage('ally', 1000, 'enemy1')
    t.ult()
    expect(t.shield('ally')).toBeCloseTo(1627.5)
  })

  it('Technique: 24% DEF + 150 for 2 turns, only when Techniques are used', () => {
    const t = setup()
    t.instance.onBattleStart!({ techniques: false })
    expect(t.shield('ally')).toBe(0)
    t.instance.onBattleStart!({ techniques: true })
    expect(t.shield('ally')).toBeCloseTo(630)
    t.endTurn('ally')
    expect(t.shield('ally')).toBeCloseTo(630)
    t.endTurn('ally')
    expect(t.shield('ally')).toBe(0)
  })
})

describe('Gepard: Talent, traces and eidolons', () => {
  it('once per battle a killing blow leaves him at 50% of Max HP, energy full (B2)', () => {
    const t = setup()
    t.kill()
    expect([t.battle.party.get('gep').hp, t.battle.party.get('gep').downed, t.battle.party.get('gep').energy, t.read('talent_used')])
      .toEqual([50_000, false, 100, 1])
    t.kill()
    expect(t.battle.party.get('gep').downed).toBe(true)
  })

  it('does not save an ally', () => {
    const t = setup()
    t.battle.party.takeDamage('ally', 1e9, 'enemy1')
    expect([t.battle.party.get('ally').downed, t.read('talent_used')]).toEqual([true, 0])
  })

  it('E3: 55%; B2 locked: no energy', () => {
    const t = setup({ eidolon: 3 })
    t.kill()
    expect(t.battle.party.get('gep').hp).toBeCloseTo(55_000)
    const locked = setup({ levels: levelsWithout(2) })
    locked.kill()
    expect(locked.battle.party.get('gep').energy).toBe(0)
  })

  it('E6: restores 50% more and acts immediately; below E6 his gauge is untouched', () => {
    const t = setup({ eidolon: 6 })
    t.kill()
    expect(t.battle.party.get('gep').hp).toBe(100_000)
    expect(t.battle.timeline.gauge('gep')).toBe(0)
    const e5 = setup({ eidolon: 5 })
    e5.kill()
    expect(e5.battle.timeline.gauge('gep')).toBeGreaterThan(0)
  })

  it('B1: aggro +300%; locked: none', () => {
    // Preservation 6.
    expect(setup().battle.party.aggro('gep')).toBeCloseTo(24)
    expect(setup({ levels: levelsWithout(1) }).battle.party.aggro('gep')).toBeCloseTo(6)
  })

  it('E4: Fribbels\' team Effect RES switch, from E4, for him and teammates', () => {
    for (const [eidolon, on] of [[3, false], [4, true]] as const) {
      const t = setup({ eidolon })
      expect(t.instance.attackerState('enemy1').characterConditionals).toEqual({ e4TeamResBuff: on })
      expect(t.instance.teammateState(t.battle.member('ally'), 'enemy1').characterConditionals).toEqual({ e4TeamResBuff: on })
    }
  })
})
