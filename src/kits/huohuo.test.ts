import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, KernelBuild } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import { ATK_DOWN, E1_SPD_BUFF, E6_DMG, fribbelsHealBase, Huohuo, huohuoScalings, ULT_ATK } from './huohuo'
import type { Kit } from './kit'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const HP = 10_000

/** A fake kernel that prices the two heals the way HuohuoB1.ts does: its base on 10,000 HP, E1's +20% while `skillBuff`. */
function recording() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const eidolon = request.attacker.eidolon
      const ohb = eidolon >= 1 && request.attacker.characterConditionals?.skillBuff === true ? 0.2 : 0
      const base = fribbelsHealBase(eidolon)
      const heal = (b: { pct: number, flat: number }) => [{ damage: (b.pct * HP + b.flat) * (1 + ohb), output: 'HEAL' as const }]
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, BREAK: hit, SKILL_HEAL: heal(base.SKILL_HEAL), TALENT_HEAL: heal(base.TALENT_HEAL) }, { ...ZERO_STATS, HP, OHB: ohb })
    },
  }
  return { kernel, requests }
}

const ally = (maxEnergy: number): Kit => ({
  characterId: 'ally',
  path: 'Harmony',
  element: 'Fire',
  maxEnergy,
  create: (battle, self) => ({
    actions: {
      basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) },
      ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, eidolon: number, levels?: LevelView, energyRegen = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: HP, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: kit.characterId === 'ally' ? key : kit.characterId, lightConeId: 'none', eidolon, superimposition: 1 }, build: noBuild },
  ...(levels && { levels }),
})

interface Options { eidolon?: number, levels?: LevelView, regen?: number }

/** Line: hh, a (100 energy), b (200), c (no energy). */
function setup({ eidolon = 0, levels, regen = 0 }: Options = {}) {
  const { kernel, requests } = recording()
  const battle = new Battle({
    members: [member('hh', Huohuo, eidolon, levels, regen), member('a', ally(100), 0, undefined, 0.5), member('b', ally(200), 0), member('c', ally(0), 0)],
    policy: ['hh', 'a', 'b', 'c'].map((unit) => ({ unit, use: 'basic', when: [] })),
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 5,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  const hh = battle.member('hh')
  const { party, timeline } = battle
  const use = (action: 'basic' | 'skill' | 'ultimate', target?: string) => hh.instance.actions[action]!.use(target)
  const skill = (target = 'a') => {
    battle.gainSkillPoints(1)
    use('skill', target)
  }
  const ult = () => {
    party.setEnergy('hh', 140)
    use('ultimate')
  }
  let serial = 1000
  const turn = (unit: string, extra?: true) => timeline.bus.emit('turnStart', { unit, serial: serial++, index: 1, at: 0, cycle: 1, ...(extra && { extra }) })
  const setHp = (unit: string, hp: number) => {
    party.heal(unit, HP, 'x')
    party.takeDamage(unit, HP - hp, 'enemy1')
  }
  const hp = (unit: string) => party.get(unit).hp
  const energy = (unit: string) => party.get(unit).energy
  const divine = () => hh.instance.quantities!.divine!() as number
  const mine = () => healed.filter((h) => h.source === 'hh').map((h) => [h.unit, h.amount + h.overheal] as const)
  return { battle, hh, requests, healed, mine, use, skill, ult, turn, setHp, hp, energy, divine, party, timeline }
}

const levelView = (change: (l: ReturnType<typeof maxLevels>) => void, eidolon = 0) => {
  const table = loadLevelTable('1217', 1)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

describe('scalings', () => {
  it('follow the eidolon as the text does: E3 Ultimate and Talent, E5 Skill and Basic', () => {
    expect(huohuoScalings(0)).toEqual({ basic: 0.5, skill: { pct: 0.24, flat: 640 }, adjacent: { pct: 0.192, flat: 512 }, talent: { pct: 0.045, flat: 120 }, ultEnergy: 0.2 })
    expect(huohuoScalings(3)).toEqual({ ...huohuoScalings(0), talent: { pct: 0.048, flat: 133.5 }, ultEnergy: 0.21 })
    expect(huohuoScalings(5)).toEqual({ basic: 0.55, skill: { pct: 0.256, flat: 712 }, adjacent: { pct: 0.2048, flat: 569.6 }, talent: { pct: 0.048, flat: 133.5 }, ultEnergy: 0.21 })
    expect(fribbelsHealBase(3).SKILL_HEAL).toEqual({ pct: 0.224, flat: 623 })
    expect(fribbelsHealBase(3).TALENT_HEAL).toEqual({ pct: 0.045, flat: 120 })
    expect(fribbelsHealBase(5).TALENT_HEAL).toEqual({ pct: 0.048, flat: 133.5 })
  })
})

describe('Basic ATK', () => {
  it('50% Max HP (55% at E5), 30 toughness in four hits, 20 energy, +1 SP', () => {
    for (const [eidolon, scaling] of [[0, 0.5], [5, 0.55]] as const) {
      const t = setup({ eidolon })
      const attacks: EngineEvents['attackResolved'][] = []
      t.timeline.bus.on('attackResolved', (a) => attacks.push(a))
      t.use('basic')
      expect(attacks[0]!.parts[0]).toMatchObject({ scaling, toughness: 30, toughnessHits: [0.2, 0.2, 0.2, 0.4] })
      expect(t.energy('hh')).toBeCloseTo(20, 9)
      expect(t.battle.skillPoints).toBe(4)
    }
  })
})

describe('Skill', () => {
  it('heals the target and its neighbours by the text\'s amounts, 1 SP, 30 energy', () => {
    const t = setup()
    for (const u of ['hh', 'a', 'b', 'c']) t.setHp(u, 6000)
    t.use('skill', 'a')
    expect(t.mine()).toEqual([['a', 3040], ['hh', 2432], ['b', 2432]])
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy('hh')).toBeCloseTo(30, 9)
  })

  it('at the end of the line there is one neighbour', () => {
    const t = setup()
    t.use('skill', 'c')
    expect(t.mine().map(([u]) => u)).toEqual(['c', 'b'])
  })

  it('needs a standing target', () => {
    const t = setup()
    expect(() => t.use('skill')).toThrow(/target/)
    t.party.takeDamage('a', HP, 'enemy1')
    expect(() => t.use('skill', 'a')).toThrow(/target/)
  })

  it('gives Divine Provision after its own heal: the first Skill has no E1 Outgoing Healing, the next has', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill', 'a')
    expect(t.mine()[0]![1]).toBeCloseTo(3040, 6)
    t.healed.length = 0
    t.use('skill', 'a')
    expect(t.mine()[0]![1]).toBeCloseTo(3040 * 1.2, 6)
  })

  it('a lower Skill level scales the heals', () => {
    const t = setup({ levels: levelView((l) => { l.abilities.skill = 1 }) })
    t.use('skill', 'a')
    expect(t.mine()[0]![1]).toBeCloseTo(0.16 * HP + 160, 6)
    expect(t.mine()[1]![1]).toBeCloseTo(0.128 * HP + 128, 6)
  })
})

describe('Divine Provision', () => {
  it('lasts 3 of her turns, healing at the start of each before it counts down', () => {
    const t = setup()
    t.skill()
    expect(t.divine()).toBe(3)
    for (const left of [2, 1, 0]) {
      t.healed.length = 0
      t.turn('hh')
      expect(t.mine().length).toBeGreaterThan(0)
      expect(t.divine()).toBe(left)
    }
    t.healed.length = 0
    t.turn('hh')
    expect(t.mine()).toEqual([])
  })

  it('a teammate\'s turn heals it and the lowest ally, and does not count down', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    t.setHp('a', 9000)
    t.setHp('b', 7000)
    t.turn('a')
    expect(t.mine()).toEqual([['a', 570], ['b', 570]])
    expect(t.divine()).toBe(3)
  })

  it('heals the turn\'s ally twice when it is also the lowest', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    t.setHp('a', 7000)
    t.turn('a')
    expect(t.mine()).toEqual([['a', 570], ['a', 570]])
  })

  it('then heals every ally at 50% or less, again for those already healed', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    t.setHp('a', 1000)
    t.setHp('c', 5000)
    t.setHp('b', 5001)
    t.turn('a')
    // a (turn), a (lowest, 1,570), then a at 2,140 and c at exactly 50%.
    expect(t.mine().map(([u]) => u)).toEqual(['a', 'a', 'a', 'c'])
  })

  it('B3: 1 energy for every heal, scaled by Energy Regeneration Rate', () => {
    const t = setup({ regen: 0.2 })
    t.skill()
    const before = t.energy('hh')
    t.setHp('a', 1000)
    t.setHp('c', 5000)
    t.turn('a')
    expect(t.energy('hh') - before).toBeCloseTo(4 * 1.2, 9)
    const locked = setup({ levels: levelView((l) => { l.majorTraces[2] = false }) })
    locked.skill()
    const start = locked.energy('hh')
    locked.turn('a')
    expect(locked.energy('hh')).toBe(start)
  })

  it('answers an extra turn too', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    t.turn('a', true)
    expect(t.mine().length).toBe(2)
  })

  it('heals a teammate that uses its Ultimate, before it resolves', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    let healedByThen = 0
    t.timeline.bus.on('actionStarted', () => { healedByThen = t.mine().length }, { priority: -10 })
    t.battle.member('b').instance.actions.ultimate!.use()
    expect(t.mine().map(([u]) => u)).toEqual(['b', 'hh'])
    expect(healedByThen).toBe(2)
    expect(t.divine()).toBe(3)
  })

  it('a teammate\'s Basic ATK is not answered', () => {
    const t = setup()
    t.skill()
    t.healed.length = 0
    t.battle.member('b').instance.actions.basic!.use()
    expect(t.mine()).toEqual([])
  })

  it('her own Ultimate is answered after its energy is spent, so B3\'s energy is kept, and it refreshes the duration', () => {
    const t = setup()
    t.skill()
    t.turn('hh')
    expect(t.divine()).toBe(2)
    t.healed.length = 0
    t.ult()
    expect(t.mine().length).toBe(2)
    expect(t.energy('hh')).toBeCloseTo(2 + 5, 9)
    expect(t.divine()).toBe(3)
  })

  it('an Ultimate without it heals nobody first, then gives it', () => {
    const t = setup()
    t.ult()
    expect(t.mine()).toEqual([])
    expect(t.divine()).toBe(3)
    expect(t.energy('hh')).toBeCloseTo(5, 9)
  })

  it('a downed Huohuo loses it, and its SPD', () => {
    const t = setup({ eidolon: 1 })
    t.skill()
    t.party.takeDamage('hh', HP * 2, 'enemy1')
    // E2 is not held at E1.
    expect(t.divine()).toBe(0)
    expect(t.timeline.modifiers.has('a', E1_SPD_BUFF)).toBe(false)
  })
})

describe('Ultimate', () => {
  it('gives teammates a fixed share of their Max Energy and ATK for 2 turns, not herself', () => {
    const t = setup()
    t.ult()
    // a has 50% Energy Regeneration Rate: the amount is fixed all the same.
    expect(t.energy('a')).toBeCloseTo(20, 9)
    expect(t.energy('b')).toBeCloseTo(40, 9)
    expect(t.energy('c')).toBe(0)
    expect(t.timeline.modifiers.has('hh', ULT_ATK)).toBe(false)
    for (const u of ['a', 'b', 'c']) {
      expect(t.timeline.modifiers.get(u, ULT_ATK)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd', clock: u })
    }
    expect(t.hh.instance.attackerState('enemy1').characterConditionals!.ultBuff).toBe(false)
    expect(t.hh.instance.teammateState(t.battle.member('a'), 'enemy1').characterConditionals!.ultBuff).toBe(true)
  })

  it('is 21% energy from E3', () => {
    const t = setup({ eidolon: 3 })
    t.ult()
    expect(t.energy('b')).toBeCloseTo(42, 9)
  })

  it('a lower level: less energy and the ATK difference injected', () => {
    const t = setup({ levels: levelView((l) => { l.abilities.ult = 1 }) })
    t.ult()
    expect(t.energy('b')).toBeCloseTo(0.15 * 200, 9)
    const state = t.hh.instance.teammateState(t.battle.member('b'), 'enemy1')
    expect(state.injectedBuffs).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: expect.closeTo(0.24 - 0.4, 9), target: 'team' })])
  })

  it('B2 locked takes Fribbels\' extra 24% off a teammate with 160 or more Max Energy only', () => {
    const t = setup({ levels: levelView((l) => { l.majorTraces[1] = false }) })
    t.ult()
    expect(t.hh.instance.teammateState(t.battle.member('b'), 'enemy1').injectedBuffs).toEqual([expect.objectContaining({ stat: 'ATK_PERCENT', value: -0.24 })])
    expect(t.hh.instance.teammateState(t.battle.member('a'), 'enemy1').injectedBuffs).toEqual([])
  })
})

describe('traces, eidolons and Technique', () => {
  it('B1: 30 energy and 2 turns of Divine Provision at the start, E1 not lengthening it', () => {
    for (const eidolon of [0, 1]) {
      const t = setup({ eidolon })
      t.hh.instance.onBattleStart!({ techniques: false })
      expect(t.energy('hh')).toBeCloseTo(30, 9)
      expect(t.divine()).toBe(2)
    }
    const locked = setup({ levels: levelView((l) => { l.majorTraces[0] = false }) })
    locked.hh.instance.onBattleStart!({ techniques: false })
    expect([locked.energy('hh'), locked.divine()]).toEqual([0, 0])
  })

  it('E1: 4 turns, and every ally SPD +12% while she holds it', () => {
    const t = setup({ eidolon: 1 })
    t.skill()
    expect(t.divine()).toBe(4)
    for (const u of ['hh', 'a', 'b', 'c']) expect(t.timeline.spd(u)).toBeCloseTo(112, 9)
    expect(t.hh.instance.teammateState(t.battle.member('a'), 'enemy1').characterConditionals!.skillBuff).toBe(true)
    for (let i = 0; i < 4; i++) t.turn('hh')
    expect(t.timeline.spd('a')).toBeCloseTo(100, 9)
    expect(t.hh.instance.attackerState('enemy1').characterConditionals!.skillBuff).toBe(false)
  })

  it('E0: no SPD', () => {
    const t = setup()
    t.skill()
    expect(t.timeline.spd('a')).toBe(100)
  })

  it('E2: holds a killed character at 50% and takes a turn off, twice', () => {
    const t = setup({ eidolon: 2 })
    t.skill()
    t.party.takeDamage('a', HP * 2, 'enemy1')
    expect(t.hp('a')).toBe(HP / 2)
    expect(t.party.get('a').downed).toBe(false)
    expect(t.divine()).toBe(3)
    t.party.takeDamage('hh', HP * 2, 'enemy1')
    expect(t.hp('hh')).toBe(HP / 2)
    expect(t.divine()).toBe(2)
    t.party.takeDamage('b', HP * 2, 'enemy1')
    expect(t.party.get('b').downed).toBe(true)
  })

  it('E2: nothing without Divine Provision', () => {
    const t = setup({ eidolon: 2 })
    t.party.takeDamage('a', HP * 2, 'enemy1')
    expect(t.party.get('a').downed).toBe(true)
  })

  it('E2: the last turn is used up by the save', () => {
    const t = setup({ eidolon: 2 })
    t.skill()
    for (let i = 0; i < 3; i++) t.turn('hh')
    expect(t.divine()).toBe(1)
    t.party.takeDamage('a', HP * 2, 'enemy1')
    expect(t.divine()).toBe(0)
    expect(t.timeline.modifiers.has('b', E1_SPD_BUFF)).toBe(false)
  })

  it('E4: up to +80% Outgoing Healing, linear in missing HP, on top of E1\'s', () => {
    const t = setup({ eidolon: 4 })
    t.setHp('b', 2000)
    t.use('skill', 'b')
    // At E4 the Skill is Lv10 and E1 is not yet up for this heal: 3,040 x (1 + 0.8 x 0.8).
    expect(t.mine()[0]![1]).toBeCloseTo(3040 * 1.64, 6)
    t.healed.length = 0
    t.setHp('b', 5000)
    t.turn('b')
    expect(t.mine()[0]![1]).toBeCloseTo((0.048 * HP + 133.5) * (1.2 + 0.4), 6)
    const e3 = setup({ eidolon: 3 })
    e3.setHp('b', 2000)
    e3.use('skill', 'b')
    expect(e3.mine()[0]![1]).toBeCloseTo(3040, 6)
  })

  it('E6: whoever she heals has the DMG buff for 2 turns, and only from E6', () => {
    const t = setup({ eidolon: 6 })
    t.use('skill', 'a')
    expect(t.timeline.modifiers.get('a', E6_DMG)!.duration).toMatchObject({ turns: 2, tick: 'turnEnd' })
    expect(t.timeline.modifiers.has('c', E6_DMG)).toBe(false)
    expect(t.hh.instance.teammateState(t.battle.member('a'), 'enemy1').characterConditionals!.e6DmgBuff).toBe(true)
    expect(t.hh.instance.teammateState(t.battle.member('c'), 'enemy1').characterConditionals!.e6DmgBuff).toBe(false)
    expect(t.hh.instance.attackerState('enemy1').characterConditionals!.e6DmgBuff).toBe(true)
    const e5 = setup({ eidolon: 5 })
    e5.use('skill', 'a')
    expect(e5.timeline.modifiers.has('a', E6_DMG)).toBe(false)
  })

  it('Technique: ATK down on every enemy for 2 of its turns', () => {
    const t = setup()
    t.hh.instance.onBattleStart!({ techniques: true })
    for (const enemy of t.battle.enemies.ids) {
      expect(t.timeline.modifiers.get(enemy, ATK_DOWN)).toMatchObject({ debuff: true, duration: expect.objectContaining({ turns: 2, tick: 'turnEnd' }) })
    }
    const off = setup()
    off.hh.instance.onBattleStart!({ techniques: false })
    expect(off.timeline.modifiers.has('enemy1', ATK_DOWN)).toBe(false)
  })
})

describe('a stepped battle', () => {
  it('heals on every ally turn while Divine Provision lasts', () => {
    const t = setup()
    t.hh.instance.onBattleStart!({ techniques: false })
    let turns = 0
    while (turns < 4) {
      t.timeline.step((turn) => {
        if (turn.unit !== 'enemy1' && turn.unit !== 'enemy2' && turn.unit !== 'enemy3') turns++
      })
    }
    expect(t.mine().length).toBe(8)
    expect(t.divine()).toBe(1)
  })
})
