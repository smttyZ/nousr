import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'
import { Natasha, natashaScalings, WEAKEN } from './natasha'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const HP = 10_000
const ATK = 2000
/** B2's 10%, and 5% more on Ultimate heals only (a light cone). */
const SKILL_OHB = 0.1
const ULT_OHB = 0.15

/** Prices the heals as Natasha.ts does, on the HP the test sets. */
function recording() {
  const live = { HP }
  const kernel: DamageKernel = {
    actionDamage(request) {
      const s = natashaScalings(request.attacker.eidolon)
      const heal = (b: { pct: number, flat: number }, ohb: number) => [{ damage: (b.pct * live.HP + b.flat) * (1 + ohb), output: 'HEAL' as const }]
      // E6's hit adds its two multiples together.
      const scaling = request.attacker.eidolon >= 6 ? s.basic + 0.4 : s.basic
      const hit = [{ damage: 1000, scaling }]
      return fakeResult({ BASIC: hit, BREAK: hit, SKILL_HEAL: heal(s.skill, SKILL_OHB), ULT_HEAL: heal(s.ult, ULT_OHB) }, { ...ZERO_STATS, HP: live.HP, ATK, OHB: SKILL_OHB })
    },
  }
  return { kernel, live }
}

const ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy: 100,
  create: () => ({ actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } }, attackerState: () => ({}), teammateState: () => ({}) }),
}

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: HP, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

function setup({ eidolon = 0, levels }: { eidolon?: number, levels?: LevelView } = {}) {
  const { kernel, live } = recording()
  const battle = new Battle({
    members: [member('nat', Natasha, eidolon, levels), member('a', ally, 0), member('b', ally, 0)],
    policy: ['nat', 'a', 'b'].map((unit) => ({ unit, use: 'basic', when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const nat = battle.member('nat')
  const { party, timeline } = battle
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => nat.instance.actions[action]!.use(target)
  const ult = () => {
    party.setEnergy('nat', 90)
    use('ultimate')
  }
  let serial = 1000
  const turn = (unit: string) => timeline.bus.emit('turnStart', { unit, serial: serial++, index: 1, at: 0, cycle: 1 })
  const setHp = (unit: string, hp: number) => {
    party.heal(unit, HP, 'x')
    party.takeDamage(unit, HP - hp, 'enemy1')
  }
  const attacked = (unit: string, hits = 1) => timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack: profile.attacks[0]!.id, hits, damage: 0 })
  const hp = (unit: string) => party.get(unit).hp
  const energy = () => party.get('nat').energy
  const mine = () => healed.filter((h) => h.source === 'nat').map((h) => [h.unit, h.amount + h.overheal] as const)
  return { battle, nat, live, healed, mine, use, ult, turn, setHp, attacked, hp, energy, party, timeline }
}

const levelView = (change: (l: ReturnType<typeof maxLevels>) => void) => {
  const table = loadLevelTable('1105', 0)!
  const levels = maxLevels(table, 0)
  change(levels)
  return new LevelView(table, levels, 0)
}

/** Lv10 Skill at E0 on 10,000 Max HP. */
const SKILL = 0.105 * HP + 280
const TICK = 0.072 * HP + 192
const ULT = 0.138 * HP + 368

describe('scalings', () => {
  it('follow the eidolon: E3 Skill and Basic, E5 Ultimate and Talent', () => {
    expect(natashaScalings(0)).toEqual({ basic: 1, skill: { pct: 0.105, flat: 280 }, hot: { pct: 0.072, flat: 192 }, ult: { pct: 0.138, flat: 368 }, talent: 0.5 })
    expect(natashaScalings(3)).toEqual({ ...natashaScalings(0), basic: 1.1, skill: { pct: 0.112, flat: 311.5 }, hot: { pct: 0.0768, flat: 213.6 } })
    expect(natashaScalings(5)).toEqual({ ...natashaScalings(3), ult: { pct: 0.1472, flat: 409.4 }, talent: 0.55 })
  })
})

describe('Basic ATK', () => {
  const attack = (eidolon: number, levels?: LevelView) => {
    const t = setup({ eidolon, ...(levels && { levels }) })
    const attacks: EngineEvents['attackResolved'][] = []
    t.timeline.bus.on('attackResolved', (a) => attacks.push(a))
    t.use('basic')
    return { t, part: attacks[0]!.parts[0]! }
  }

  it('100% ATK, 30 toughness, 20 energy, +1 SP', () => {
    const { t, part } = attack(0)
    expect(part).toMatchObject({ scaling: 1, toughness: 30 })
    expect(t.energy()).toBeCloseTo(20, 9)
    expect(t.battle.skillPoints).toBe(4)
  })

  it('E6 keeps the kernel\'s ATK and HP mix, at full level and below', () => {
    expect((attack(6).part as { scaling: number }).scaling).toBeCloseTo(1.5, 9)
    const table = loadLevelTable('1105', 0)!
    const levels = maxLevels(table, 6)
    levels.abilities.basic = 1
    const { part } = attack(6, new LevelView(table, levels, 6))
    // The kernel's hit: 1.5 for 1.1 x 2,000 + 0.4 x 10,000. Wanted: 0.5 x 2,000 + 0.4 x 10,000.
    expect((part as { scaling: number }).scaling).toBeCloseTo((1.5 * 5000) / 6200, 9)
  })
})

describe('Skill', () => {
  it('heals once, then 3 times at the start of the target\'s turns (B3), 1 SP, 30 energy', () => {
    const t = setup()
    t.use('skill', 'a')
    expect(t.mine()).toEqual([['a', expect.closeTo(SKILL * 1.1, 6)]])
    expect([t.battle.skillPoints, t.energy()]).toEqual([2, 30])
    t.healed.length = 0
    t.turn('b')
    expect(t.mine()).toEqual([])
    for (let i = 0; i < 4; i++) t.turn('a')
    expect(t.mine()).toEqual(Array(3).fill(['a', expect.closeTo(TICK * 1.1, 6)]))
  })

  it('2 ticks without B3', () => {
    const t = setup({ levels: levelView((l) => { l.majorTraces[2] = false }) })
    t.use('skill', 'a')
    t.healed.length = 0
    for (let i = 0; i < 4; i++) t.turn('a')
    expect(t.mine().length).toBe(2)
  })

  it('a recast replaces the heal over time', () => {
    const t = setup()
    t.use('skill', 'a')
    t.turn('a')
    t.use('skill', 'a')
    t.healed.length = 0
    for (let i = 0; i < 6; i++) t.turn('a')
    expect(t.mine().length).toBe(3)
  })

  it('the ticks keep the Max HP of the cast', () => {
    const t = setup()
    t.use('skill', 'a')
    t.live.HP = 20_000
    // A new cache key: the kernel is asked again.
    t.timeline.modifiers.apply({ id: 'x', target: 'nat', source: 'nat' })
    t.healed.length = 0
    t.turn('a')
    expect(t.mine()[0]![1]).toBeCloseTo(TICK * 1.1, 6)
  })

  it('Talent: +50% at 30% HP or less, read per heal, ticks included', () => {
    const t = setup()
    t.setHp('a', 3000)
    t.use('skill', 'a')
    expect(t.mine()[0]![1]).toBeCloseTo(SKILL * 1.6, 6)
    t.healed.length = 0
    t.setHp('a', 3001)
    t.turn('a')
    t.setHp('a', 1000)
    t.turn('a')
    expect(t.mine().map(([, n]) => n)).toEqual([expect.closeTo(TICK * 1.1, 6), expect.closeTo(TICK * 1.6, 6)])
  })

  it('B2 locked takes Fribbels\' 10% off', () => {
    const t = setup({ levels: levelView((l) => { l.majorTraces[1] = false }) })
    t.use('skill', 'a')
    expect(t.mine()[0]![1]).toBeCloseTo(SKILL, 6)
  })

  it('a lower level scales the heal and the ticks', () => {
    const t = setup({ levels: levelView((l) => { l.abilities.skill = 1 }) })
    t.use('skill', 'a')
    t.turn('a')
    expect(t.mine().map(([, n]) => n)).toEqual([expect.closeTo((0.07 * HP + 70) * 1.1, 6), expect.closeTo((0.048 * HP + 48) * 1.1, 6)])
  })

  it('needs a standing target; a downed ally keeps no heal over time', () => {
    const t = setup()
    expect(() => t.use('skill')).toThrow(/target/)
    t.use('skill', 'a')
    t.party.takeDamage('a', HP * 2, 'enemy1')
    t.healed.length = 0
    t.turn('a')
    expect(t.mine()).toEqual([])
    expect(() => t.use('skill', 'a')).toThrow(/target/)
  })
})

describe('Ultimate', () => {
  it('heals everyone with the Ultimate\'s own Outgoing Healing, costs 90, +5', () => {
    const t = setup()
    t.ult()
    expect(t.mine()).toEqual(['nat', 'a', 'b'].map((u) => [u, expect.closeTo(ULT * 1.15, 6)]))
    expect(t.energy()).toBeCloseTo(5, 9)
  })

  it('Talent applies per target', () => {
    const t = setup()
    t.setHp('a', 2000)
    t.ult()
    expect(t.mine()[1]![1]).toBeCloseTo(ULT * 1.65, 6)
    expect(t.mine()[2]![1]).toBeCloseTo(ULT * 1.15, 6)
  })

  it('E2: an ally at 30% or less before the heal gets one tick, at the Skill heal\'s Outgoing Healing', () => {
    const t = setup({ eidolon: 2 })
    t.setHp('a', 3000)
    t.ult()
    t.healed.length = 0
    t.turn('a')
    t.turn('a')
    t.turn('b')
    // a is above 30% after the Ultimate, so the Talent is off for the tick.
    expect(t.mine()).toEqual([['a', expect.closeTo((0.06 * HP + 160) * 1.1, 6)]])
    const e1 = setup({ eidolon: 1 })
    e1.setHp('a', 3000)
    e1.ult()
    e1.healed.length = 0
    e1.turn('a')
    expect(e1.mine()).toEqual([])
  })
})

describe('when attacked', () => {
  it('E1: at 30% HP or less she heals herself, once a battle', () => {
    const t = setup({ eidolon: 1 })
    t.setHp('nat', 3001)
    t.attacked('nat')
    expect(t.mine()).toEqual([])
    t.setHp('nat', 3000)
    t.attacked('a')
    expect(t.mine()).toEqual([])
    t.attacked('nat')
    expect(t.mine()).toEqual([['nat', expect.closeTo((0.15 * HP + 400) * 1.6, 6)]])
    t.setHp('nat', 1000)
    t.attacked('nat')
    expect(t.mine().length).toBe(1)
  })

  it('E4: 5 energy at the chance the attack hit her', () => {
    const t = setup({ eidolon: 4 })
    t.attacked('nat', 0.25)
    expect(t.energy()).toBeCloseTo(1.25, 9)
    t.attacked('a')
    expect(t.energy()).toBeCloseTo(1.25, 9)
    const e3 = setup({ eidolon: 3 })
    e3.attacked('nat')
    expect(e3.energy()).toBe(0)
    const e0 = setup()
    e0.setHp('nat', 1000)
    e0.attacked('nat')
    expect(e0.mine()).toEqual([])
  })
})

describe('Technique', () => {
  it('Weakens every enemy for 1 of its turns', () => {
    const t = setup()
    t.nat.instance.onBattleStart!({ techniques: true })
    for (const enemy of t.battle.enemies.ids) {
      expect(t.timeline.modifiers.get(enemy, WEAKEN)).toMatchObject({ debuff: true, duration: expect.objectContaining({ turns: 1, tick: 'turnEnd' }) })
    }
    const off = setup()
    off.nat.instance.onBattleStart!({ techniques: false })
    expect(off.timeline.modifiers.has('enemy1', WEAKEN)).toBe(false)
  })
})
