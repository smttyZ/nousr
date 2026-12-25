import { describe, expect, it } from 'vitest'
import { Battle, CYRENE_KERNEL_ID } from '../battle/battle'
import type { BattleSetup, HitPart, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { Aglaea } from './aglaea'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const AG = 'ag'
const GM = 'ag.garmentmaker'
const COUNTDOWN = 'ag.supreme_countdown'
const HP = 3000

/** Every hit of every ability is 1,000 per 100%. The combat SPD is 100 plus whatever SPD was injected. */
function makeKernel(requests: DamageRequest[], hp = HP): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const injected = (request.injectedBuffs ?? []).filter((b) => b.stat === 'SPD').reduce((n, b) => n + b.value, 0)
      const stance = request.attacker.characterConditionals?.supremeStanceState === true
      const hit = { damage: 1000, scaling: 1 }
      return fakeResult(
        { BASIC: [hit, hit, hit], MEMO_SKILL: [hit], SKILL: [hit], BREAK: [hit] },
        { ...ZERO_STATS, HP: hp, SPD: 100 + injected, ATK: stance ? 5000 : 1000 },
      )
    },
  }
}

const Ally: Kit = {
  characterId: 'ally',
  path: 'Hunt',
  element: 'Wind',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
    onBattleStart: () => {
      if (self.kernel.unit.characterId === CYRENE_KERNEL_ID) battle.setCyreneEffect(AG, true, self.key)
    },
  }),
}

interface Options {
  eidolon?: number
  techniques?: boolean
  enemies?: number
  cycles?: number
  cyrene?: boolean
  energy?: number
  skillPoints?: number
  policy?: Rule[]
  levels?: LevelView
  baseSpd?: number
  hp?: number
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  const aglaea: MemberSetup = {
    key: AG,
    kit: Aglaea,
    eidolon: o.eidolon ?? 0,
    affinitiveEidolon: false,
    ...(o.levels && { levels: o.levels }),
    stats: { maxHp: o.hp ?? HP, def: 1000, baseSpd: o.baseSpd ?? 100 },
    kernel: { unit: { characterId: '1402', lightConeId: 'x', eidolon: o.eidolon ?? 0, superimposition: 1 }, build: noBuild },
  }
  const members = [aglaea]
  if (o.cyrene) {
    members.push({
      key: 'cy', kit: Ally, eidolon: 0, affinitiveEidolon: false, stats: { maxHp: HP, def: 1000, baseSpd: 50 },
      kernel: { unit: { characterId: CYRENE_KERNEL_ID, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
    })
  }
  const battleSetup: BattleSetup = {
    members,
    policy: o.policy ?? members.map((m) => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: o.enemies ?? 3,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: { energy: (o.energy ?? 0) / 350, skillPoints: o.skillPoints ?? 3, techniques: o.techniques ?? false },
    kernel: makeKernel(requests, o.hp ?? HP),
  }
  const battle = new Battle(battleSetup)
  const parts: { ability: string, parts: readonly HitPart[] }[] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('attackResolved', (e) => parts.push({ ability: e.ability, parts: e.parts }))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  const use = (name: 'basic' | 'skill' | 'ultimate') => battle.member(AG).instance.actions[name]!.use()
  const q = (name: string) => battle.member(AG).instance.quantities![name]!()
  const can = (name: 'skill' | 'ultimate') => battle.member(AG).instance.actions[name]!.canUse()
  const energy = () => battle.party.get(AG).energy
  const gmTurn = () => (battle as any).memospriteMap.get(GM).takeTurn({})
  const countdownTurn = () => (battle as any).summonMap.get(COUNTDOWN).takeTurn({})
  const last = () => parts[parts.length - 1]!
  /** The newest request that priced an attack by Aglaea with the given conditional read. */
  const conditionals = () => requests[requests.length - 1]!.attacker.characterConditionals!
  const injected = (stat: string): InjectedBuff[] => (requests[requests.length - 1]!.injectedBuffs ?? []).filter((b) => b.stat === stat)
  const attackRequest = () => {
    battle.attack({ attacker: AG, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    return requests[requests.length - 1]!
  }
  return { battle, requests, parts, actions, use, q, can, energy, gmTurn, countdownTurn, last, conditionals, injected, attackRequest }
}

const mark = (battle: Battle) => battle.enemies.ids.map((id) => battle.timeline.modifiers.presence(id, 'aglaea.seam_stitch'))
/** Ultimate with a full bar. */
const ultimate = (t: ReturnType<typeof setup>) => {
  t.battle.party.setEnergy(AG, 350)
  t.use('ultimate')
}

describe('Aglaea: Skill and Garmentmaker', () => {
  it('summons Garmentmaker with 66% Max HP + 720, 35% of her SPD and aggro 125, and advances it to act at once', () => {
    const t = setup({ baseSpd: 120 })
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(20)
    expect(t.battle.party.get(GM).maxHp).toBeCloseTo(0.66 * HP + 720)
    expect(t.battle.timeline.spd(GM)).toBeCloseTo(42)
    expect((t.battle as any).memospriteMap.get(GM).baseAggro).toBe(5)
    expect(t.battle.timeline.gauge(GM)).toBe(0)
  })

  it('heals a Garmentmaker on the field by 50% of its Max HP instead', () => {
    const t = setup()
    t.use('skill')
    const max = t.battle.party.get(GM).maxHp
    t.battle.party.takeDamage(GM, max * 0.9, 'enemy1')
    const before = t.battle.party.get(GM).hp
    t.use('skill')
    expect(t.battle.party.get(GM).hp - before).toBeCloseTo(0.5 * max)
    expect(t.battle.memospritesOf(AG)).toEqual([GM])
  })

  it('needs a Skill Point, and cannot be used in Supreme Stance', () => {
    expect(setup({ skillPoints: 0 }).can('skill')).toBe(false)
    const t = setup()
    expect(t.can('skill')).toBe(true)
    ultimate(t)
    expect(t.can('skill')).toBe(false)
  })
})

describe('Aglaea: Basic ATK and Seam Stitch', () => {
  it('without Garmentmaker: 100% ATK, +1 SP, +20 energy, no mark and no Additional DMG', () => {
    const t = setup()
    t.use('basic')
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(20)
    expect(mark(t.battle)).toEqual([0, 0, 0])
    expect(t.last().parts).toHaveLength(1)
    expect(t.last().parts[0]).toMatchObject({ shape: 'single', scaling: 1, toughness: 30 })
  })

  it('with Garmentmaker marks the target only, and adds 30% ATK Additional DMG', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    expect(mark(t.battle)).toEqual([0, 1, 0])
    expect(t.last().parts[1]).toMatchObject({ scaling: 0.3, hit: 1, additional: true, target: t.battle.primary })
  })

  it('keeps one mark: a new one removes the old', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.modifiers.apply({ id: 'aglaea.seam_stitch', target: 'enemy1', source: AG })
    t.use('basic')
    expect(mark(t.battle)).toEqual([0, 1, 0])
  })

  it('keeps the mark and its Additional DMG after Garmentmaker leaves', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    t.battle.removeMemosprite(GM)
    t.use('basic')
    expect(mark(t.battle)).toEqual([0, 1, 0])
    expect(t.last().parts).toHaveLength(2)
  })
})

describe('Aglaea: Garmentmaker turn and SPD stacks', () => {
  it('attacks the marked enemy (110% / 66%), gives Aglaea 10 energy and gains a 55 SPD stack', () => {
    const t = setup({ baseSpd: 100 })
    t.use('skill')
    t.use('basic')
    const before = t.energy()
    t.gmTurn()
    expect(t.last().ability).toBe('MEMO_SKILL')
    expect(t.last().parts).toEqual([expect.objectContaining({ shape: 'blast', scaling: 1.1, adjacent: 0.66, target: 'enemy2', toughness: 30, adjacentToughness: 15 })])
    expect(t.energy() - before).toBe(10)
    expect(t.q('spd_stacks')).toBe(1)
    expect(t.battle.timeline.spd(GM)).toBeCloseTo(35 + 55)
    // Out of the stance the stacks are not Aglaea's.
    expect(t.battle.timeline.spd(AG)).toBe(100)
  })

  it('attacks the primary enemy and gains nothing when nothing is marked', () => {
    const t = setup()
    t.use('skill')
    t.gmTurn()
    expect(t.last().parts[0]).toMatchObject({ target: t.battle.primary })
    expect(t.q('spd_stacks')).toBe(0)
  })

  it('stops at 6 stacks, and at 7 at E4', () => {
    for (const [eidolon, cap] of [[0, 6], [4, 7]] as const) {
      const t = setup({ eidolon })
      t.use('skill')
      t.use('basic')
      for (let i = 0; i < 9; i++) t.gmTurn()
      expect(t.q('spd_stacks')).toBe(cap)
    }
  })

  it('E4: each of her attacks gives a stack, only while Garmentmaker is on the field', () => {
    const t = setup({ eidolon: 4 })
    t.use('basic')
    expect(t.q('spd_stacks')).toBe(0)
    t.use('skill')
    t.use('basic')
    expect(t.q('spd_stacks')).toBe(1)
    const e0 = setup()
    e0.use('skill')
    e0.use('basic')
    expect(e0.q('spd_stacks')).toBe(0)
  })

  it('leaving gives 20 energy and keeps 1 stack for the next summon (B2)', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    t.gmTurn()
    t.gmTurn()
    const before = t.energy()
    t.battle.removeMemosprite(GM)
    expect(t.energy() - before).toBe(20)
    expect(t.q('spd_stacks')).toBe(0)
    t.use('skill')
    expect(t.q('spd_stacks')).toBe(1)
  })

  it('with B2 locked keeps no stack', () => {
    const table = loadLevelTable('1402', 0)!
    const levels = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, false, true] }, 0)
    const t = setup({ levels })
    t.use('skill')
    t.use('basic')
    t.gmTurn()
    t.battle.removeMemosprite(GM)
    t.use('skill')
    expect(t.q('spd_stacks')).toBe(0)
  })
})

describe('Aglaea: Supreme Stance', () => {
  it('costs 350 energy, gives 5, summons Garmentmaker, and puts a 100 SPD countdown on the action order', () => {
    const t = setup()
    ultimate(t)
    expect(t.energy()).toBe(5)
    expect(t.q('supreme_stance')).toBe(true)
    expect(t.battle.memospritesOf(AG)).toEqual([GM])
    expect(t.battle.summonsOf(AG)).toEqual([COUNTDOWN])
    expect(t.battle.timeline.spd(COUNTDOWN)).toBe(100)
    expect(t.battle.timeline.av(COUNTDOWN)).toBe(100)
    expect(t.battle.timeline.gauge(AG)).toBe(0)
    expect(t.battle.timeline.gauge(GM)).toBe(0)
  })

  it('needs the full bar', () => {
    const t = setup({ energy: 349 })
    expect(t.can('ultimate')).toBe(false)
    t.battle.party.setEnergy(AG, 350)
    expect(t.can('ultimate')).toBe(true)
  })

  it('restores a damaged Garmentmaker to full, and resets the countdown when used again', () => {
    const t = setup()
    ultimate(t)
    t.battle.party.takeDamage(GM, 100, 'enemy1')
    t.battle.timeline.advance(COUNTDOWN, 0.5)
    ultimate(t)
    expect(t.battle.party.get(GM).hp).toBeCloseTo(t.battle.party.get(GM).maxHp)
    expect(t.battle.timeline.gauge(COUNTDOWN)).toBe(10000)
    expect(t.battle.summonsOf(AG)).toEqual([COUNTDOWN])
  })

  it('gives Aglaea SPD +15% per stack and takes it away when the countdown ends Garmentmaker and the stance', () => {
    const t = setup({ baseSpd: 100 })
    t.use('skill')
    t.use('basic')
    t.gmTurn()
    t.gmTurn()
    ultimate(t)
    expect(t.battle.timeline.spd(AG)).toBeCloseTo(130)
    const before = t.energy()
    t.countdownTurn()
    expect(t.battle.memospritesOf(AG)).toEqual([])
    expect(t.battle.summonsOf(AG)).toEqual([])
    expect(t.q('supreme_stance')).toBe(false)
    expect(t.battle.timeline.spd(AG)).toBe(100)
    expect(t.energy() - before).toBe(20)
  })

  it('ends when Garmentmaker is defeated', () => {
    const t = setup()
    ultimate(t)
    t.battle.party.takeDamage(GM, 1e9, 'enemy1')
    expect(t.q('supreme_stance')).toBe(false)
    expect(t.battle.summonsOf(AG)).toEqual([])
  })

  it('turns the Basic into a Joint ATK: 200% + 200% to the target, 90% + 90% adjacent, one Additional DMG, no SP', () => {
    const t = setup()
    ultimate(t)
    t.use('basic')
    expect(t.battle.skillPoints).toBe(3)
    expect(t.energy()).toBe(25)
    expect(t.actions.at(-1)).toMatchObject({ action: 'joint_attack', kind: 'basic' })
    const [own, maker, extra] = t.last().parts
    expect(own).toMatchObject({ shape: 'blast', scaling: 2, adjacent: 0.9, hit: 0, toughness: 60, adjacentToughness: 30 })
    expect(maker).toMatchObject({ shape: 'blast', scaling: 2, adjacent: 0.9, hit: 1 })
    expect(maker!.toughness).toBeUndefined()
    expect(extra).toMatchObject({ scaling: 0.3, hit: 2, additional: true })
    expect(t.q('spd_stacks')).toBe(1)
    expect(mark(t.battle)).toEqual([0, 1, 0])
  })

  it('after her own action, the Ultimate gives a second action at once', () => {
    const t = setup({ hp: 1e9, policy: [{ unit: AG, use: 'ultimate', when: [] }, { unit: AG, use: 'basic', when: [] }] })
    let filled = false
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === AG && a.kind === 'basic' && !filled) {
        filled = true
        t.battle.party.setEnergy(AG, 350)
      }
    })
    t.battle.run()
    const mine = t.actions.filter((a) => a.actor === AG)
    expect(mine.slice(0, 3).map((a) => [a.action, a.at])).toEqual([['basic', 100], ['ultimate', 100], ['joint_attack', 100]])
  })

  it('at battle start the Ultimate has her act at once', () => {
    const t = setup({ hp: 1e9, energy: 350, policy: [{ unit: AG, use: 'ultimate', when: [] }, { unit: AG, use: 'basic', when: [] }] })
    t.battle.run()
    expect(t.actions.find((a) => a.action === 'joint_attack')!.at).toBe(0)
  })
  it('an Ultimate on her turn before she acts does not give a second action', () => {
    // Skill first turn; energy set to 350 by a listener at the start of her turn, so the window before the action fires.
    const t = setup({ hp: 1e9, policy: [{ unit: AG, use: 'ultimate', when: [] }, { unit: AG, use: 'basic', when: [] }] })
    let filled = false
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === AG && !filled) {
        filled = true
        t.battle.party.setEnergy(AG, 350)
      }
    })
    t.battle.run()
    const mine = t.actions.filter((a) => a.actor === AG)
    expect(mine[0]!.kind).toBe('ultimate')
    expect(mine[1]!.at).toBeCloseTo(100)
    expect(mine[2] === undefined || mine[2].at > 100).toBe(true)
  })
})

describe('Aglaea: kernel state', () => {
  it('gives Fribbels the stance, the stacks, the mark and the eidolon switches', () => {
    const t = setup({ eidolon: 6 })
    t.use('skill')
    t.use('basic')
    expect(t.conditionals()).toMatchObject({
      supremeStanceState: false, seamStitch: true, e1Vulnerability: true, e6Buffs: true, cyreneSpecialEffect: false, memoSpdStacks: 0,
    })
    ultimate(t)
    t.use('basic')
    expect(t.conditionals()).toMatchObject({ supremeStanceState: true, memoSpdStacks: 1 })
  })

  it('E1 vulnerability only against the marked enemy', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    t.use('basic')
    const state = (enemy: string) => t.battle.member(AG).instance.attackerState(enemy).characterConditionals!.e1Vulnerability
    expect(state('enemy2')).toBe(true)
    expect(state('enemy1')).toBe(false)
    const teammate = (enemy: string) => t.battle.member(AG).instance.teammateState(t.battle.member(AG), enemy).characterConditionals
    expect(teammate('enemy2')).toEqual({ seamStitch: true, e1Vulnerability: true })
    expect(teammate('enemy1')).toEqual({ seamStitch: false, e1Vulnerability: false })
    expect(setup().battle.member(AG).instance.attackerState('enemy1').characterConditionals!.e6Buffs).toBe(false)
  })

  it('injects the difference between the timeline SPD and the kernel SPD', () => {
    const t = setup({ baseSpd: 130 })
    t.use('basic')
    expect(t.injected('SPD')).toEqual([expect.objectContaining({ value: 30, target: 'self' })])
  })

  it('with B1 locked takes the stance ATK away again', () => {
    const table = loadLevelTable('1402', 0)!
    const levels = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [false, true, true] }, 0)
    const t = setup({ levels })
    ultimate(t)
    t.use('basic')
    expect(t.injected('ATK')).toEqual([expect.objectContaining({ value: -4000, target: 'selfAndMemosprite' })])
    const full = setup()
    ultimate(full)
    full.use('basic')
    expect(full.injected('ATK')).toEqual([])
  })

  it('scales multiples and the stacks for levels below the maximum', () => {
    const table = loadLevelTable('1402', 0)!
    const max = maxLevels(table, 0)
    const levels = new LevelView(table, { ...max, abilities: { ...max.abilities, basic: 5, memo_talent: 5, talent: 9, ult: 9, memo_skill: 5 } }, 0)
    const t = setup({ levels })
    t.use('skill')
    t.use('basic')
    expect(t.last().parts[0]!.shape === 'single' && t.last().parts[0]!.scaling).toBeCloseTo(0.9)
    t.gmTurn()
    const perStack = table.abilities.memo_talent!.skills['1140203']!.levels[4]![0]!
    expect(t.battle.timeline.spd(GM)).toBeCloseTo(35 + perStack)
    expect(t.battle.party.get(GM).maxHp).toBeCloseTo(table.abilities.talent!.skills['140204']!.levels[8]![4]! * HP + table.abilities.talent!.skills['140204']!.levels[8]![5]!)
    t.use('basic')
    expect(t.requests.at(-1)!.injectedBuffs).toEqual(expect.arrayContaining([expect.objectContaining({ stat: 'SPD', target: 'selfAndMemosprite', value: perStack - 55 })]))
  })

  it('E3 and E5 raise the multiples', () => {
    const t = setup({ eidolon: 5 })
    t.use('skill')
    t.use('basic')
    expect(t.last().parts.map((p) => 'scaling' in p && p.scaling)).toEqual([1.1, 0.336])
    t.gmTurn()
    expect(t.last().parts[0]).toMatchObject({ scaling: 1.21, adjacent: 0.726 })
    // E4 gave one for the Basic, the attack on the marked enemy another: 57.2 each at E3.
    expect(t.battle.timeline.spd(GM)).toBeCloseTo(35 + 2 * 57.2)
    expect(t.battle.party.get(GM).maxHp).toBeCloseTo(0.704 * HP + 828)
    ultimate(t)
    expect(t.battle.timeline.spd(AG)).toBeCloseTo(100 * (1 + 2 * 0.16))
    t.use('basic')
    expect(t.last().parts[0]).toMatchObject({ scaling: 2.2, adjacent: 0.99 })
  })
})

describe('Aglaea: E1 and E2', () => {
  it('E1: 20 energy once per attack that hit the marked enemy', () => {
    const t = setup({ eidolon: 1 })
    t.use('skill')
    let before = t.energy()
    t.gmTurn()
    expect(t.energy() - before).toBe(10)
    t.use('basic')
    before = t.energy()
    t.gmTurn()
    expect(t.energy() - before).toBe(30)
    ultimate(t)
    before = t.energy()
    t.use('basic')
    expect(t.energy() - before).toBe(40)
  })

  it('E2: a stack for each action of hers or Garmentmaker, up to 3, gone when another unit acts', () => {
    const t = setup({ eidolon: 2, cyrene: true })
    t.use('skill')
    expect(t.q('e2_stacks')).toBe(1)
    t.gmTurn()
    t.use('basic')
    t.use('basic')
    expect(t.q('e2_stacks')).toBe(3)
    expect(t.conditionals().e2DefShredStacks).toBe(3)
    expect(t.injected('DEF_PEN')).toEqual([])
    t.battle.member('cy').instance.actions.basic!.use()
    expect(t.q('e2_stacks')).toBe(0)
    const request = t.attackRequest()
    expect(request.attacker.characterConditionals!.e2DefShredStacks).toBe(1)
    expect(request.injectedBuffs).toEqual(expect.arrayContaining([expect.objectContaining({ stat: 'DEF_PEN', value: -0.14 })]))
  })

  it('E2: gone at an enemy attack, and never counted below E2', () => {
    const t = setup({ eidolon: 2 })
    t.use('basic')
    t.battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack: 'x' })
    expect(t.q('e2_stacks')).toBe(0)
    const low = setup({ eidolon: 1 })
    low.use('basic')
    expect(low.q('e2_stacks')).toBe(0)
    expect(low.injected('DEF_PEN')).toEqual([])
  })
})

describe('Aglaea: battle start', () => {
  it('B3 tops energy up to 175, never lowers it, and is off when locked', () => {
    const at = (energy: number, locked = false) => {
      const table = loadLevelTable('1402', 0)!
      const levels = new LevelView(table, { ...maxLevels(table, 0), majorTraces: [true, true, !locked] }, 0)
      const t = setup({ energy, levels })
      t.battle.member(AG).instance.onBattleStart!({ techniques: false })
      return t.energy()
    }
    expect(at(0)).toBe(175)
    expect(at(200)).toBe(200)
    expect(at(0, true)).toBe(0)
  })

  it('Technique: summons Garmentmaker, gives 30 energy and marks one enemy at random', () => {
    const t = setup({ enemies: 5, energy: 160, techniques: true })
    t.battle.member(AG).instance.onBattleStart!({ techniques: true })
    expect(t.battle.memospritesOf(AG)).toEqual([GM])
    expect(t.energy()).toBe(190)
    expect(mark(t.battle)).toEqual([0.2, 0.2, 0.2, 0.2, 0.2])
  })

  it('the Snare on a random mark spreads over the choices, and its stack still counts', () => {
    const t = setup({ enemies: 5, techniques: true })
    t.battle.member(AG).instance.onBattleStart!({ techniques: true })
    let damage = 0
    t.battle.timeline.bus.on('damageDealt', (e) => (damage += e.damage))
    t.gmTurn()
    // Each choice with 1/5: 1,100 to the target, 660 to each neighbour (1 at the ends, 2 inside): 1100 + 660 * 8 / 5.
    expect(damage).toBeCloseTo(1100 + (660 * 8) / 5)
    expect(t.q('spd_stacks')).toBe(1)
  })
})

describe('Aglaea: Cyrene', () => {
  it('fills the stacks, gives 70 energy after her next attack once, and holds the buff until the stance ends', () => {
    const t = setup({ cyrene: true })
    t.battle.member('cy').instance.onBattleStart!({ techniques: false })
    t.use('skill')
    expect(t.q('spd_stacks')).toBe(6)
    let before = t.energy()
    t.use('basic')
    expect(t.energy() - before).toBe(90)
    before = t.energy()
    t.use('basic')
    expect(t.energy() - before).toBe(20)
    expect(t.conditionals().cyreneSpecialEffect).toBe(true)
    ultimate(t)
    t.use('basic')
    expect(t.conditionals().cyreneSpecialEffect).toBe(true)
    t.countdownTurn()
    t.use('basic')
    expect(t.conditionals().cyreneSpecialEffect).toBe(false)
  })

  it('is off without Cyrene', () => {
    const t = setup()
    t.use('basic')
    expect(t.conditionals().cyreneSpecialEffect).toBe(false)
  })
})

describe('Aglaea: whole battles', () => {
  it('runs through summons, stances and countdowns', () => {
    const t = setup({
      hp: 1e9, cycles: 5, techniques: true, eidolon: 6, enemies: 5,
      policy: [{ unit: AG, use: 'ultimate', when: [] }, { unit: AG, use: 'skill', when: [] }, { unit: AG, use: 'basic', when: [] }],
    })
    const result = t.battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(result.actions.some((a) => a.action === 'joint_attack')).toBe(true)
  })
})
