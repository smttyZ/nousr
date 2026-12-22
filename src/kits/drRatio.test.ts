import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { HitShape, MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { DrRatio, drRatioScalings, FOLLY, INFERENCE, TECHNIQUE_SLOW } from './drRatio'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the scaling stat for both hits of every ability (hit 1 is E2's Additional DMG). */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = [{ damage: 1000, scaling: 1 }, { damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
  },
}

type AllyMove = { kind: EngineEvents['actionUsed']['kind'], shape?: HitShape & { hit?: number } }
function allyKit(moves: Record<string, AllyMove>): Kit {
  return {
    characterId: '1308',
    path: 'Nihility',
    element: 'Lightning',
    maxEnergy: 0,
    create: (battle, self) => ({
      actions: Object.fromEntries(
        Object.entries(moves).map(([name, move]) => [name, {
          kind: 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, name, move.kind, () => {
              if (move.shape) battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ hit: 0, ...move.shape }] })
            }),
        }]),
      ),
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  }
}

const MOVES: Record<string, AllyMove> = {
  basic: { kind: 'basic', shape: { shape: 'single', scaling: 1 } },
  left: { kind: 'basic', shape: { shape: 'single', scaling: 1, target: 'enemy1' } },
  bounce: { kind: 'skill', shape: { shape: 'bounce', scaling: 1, hits: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1305', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  levels?: LevelView
  techniques?: boolean
  skillPoints?: number
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const dr: MemberSetup = {
    key: 'dr',
    kit: DrRatio,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1305', lightConeId: '23020', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(MOVES),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [dr, ally],
    policy: [{ unit: 'dr', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })

  const instance = battle.member('dr').instance
  const read = (name: string) => instance.quantities![name]!() as number
  const use = (name: string, target?: string) => instance.actions[name]!.use(target)
  const act = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = (target?: string) => {
    battle.party.setEnergy('dr', 140)
    use('ultimate', target)
  }
  const energy = () => battle.party.get('dr').energy
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  const debuff = (n: number, enemy = mid, chance?: number) => {
    for (let i = 0; i < n; i++) battle.applyDebuff({ id: `d${enemy}${i}${chance ?? ''}`, target: enemy, source: 'ally', ...(chance !== undefined && { chance }) })
  }
  const damage = (name: string) => actions.filter((a) => a.action === name).reduce((n, a) => n + a.damage, 0)
  const followUps = () => actions.filter((a) => a.actor === 'dr' && a.kind === 'followUp')
  const hasFolly = (enemy: string) => battle.timeline.modifiers.has(enemy, `${FOLLY}:dr`)
  return { battle, instance, actions, read, use, act, ult, energy, left, mid, right, debuff, damage, followUps, hasFolly }
}

describe('Dr. Ratio: the kit declaration', () => {
  it('is Hunt, Imaginary, 140 energy, original version only', () => {
    expect([DrRatio.path, DrRatio.element, DrRatio.maxEnergy, DrRatio.abilityVersions]).toEqual(['Hunt', 'Imaginary', 140, [0]])
  })

  it('takes its multiples by eidolon (E3: basic and ult; E5: skill and talent)', () => {
    expect(drRatioScalings(0)).toEqual({ basic: 1, skill: 1.5, ult: 2.4, talent: 2.7 })
    expect(drRatioScalings(2)).toEqual(drRatioScalings(0))
    expect(drRatioScalings(3)).toEqual({ basic: 1.1, skill: 1.5, ult: 2.592, talent: 2.7 })
    expect(drRatioScalings(5)).toEqual({ basic: 1.1, skill: 1.65, ult: 2.592, talent: 2.97 })
  })

  it('scales by the ability level', () => {
    const lower = levelView(0, (l) => { l.abilities.basic = 1; l.abilities.skill = 1; l.abilities.ult = 1; l.abilities.talent = 1 })
    const ratio = {
      basic: lower.ratio('basic', '130501', 0),
      skill: lower.ratio('skill', '130502', 0),
      ult: lower.ratio('ult', '130503', 0),
      talent: lower.ratio('talent', '130504', 0),
    }
    for (const value of Object.values(ratio)) expect(value).toBeLessThan(1)
    const t = setup({ levels: lower })
    t.use('basic')
    expect(t.damage('basic')).toBeCloseTo(1000 * ratio.basic, 9)
    t.use('skill')
    expect(t.damage('skill')).toBeCloseTo(1500 * ratio.skill, 9)
    // One debuff now (Inference), but the chance was read before it.
    expect(t.damage('talent_follow_up')).toBeCloseTo(0.4 * 2700 * ratio.talent, 9)
    t.ult()
    expect(t.damage('ultimate')).toBeCloseTo(2400 * ratio.ult, 9)
  })
})
describe('Dr. Ratio: Basic ATK and Skill', () => {
  it('Basic ATK: 100%, +20 energy, +1 SP, 30 toughness', () => {
    const t = setup({ skillPoints: 2 })
    const before = t.battle.enemies.toughness(t.mid)
    t.use('basic')
    expect(t.damage('basic')).toBeCloseTo(1000, 9)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
  })

  it('Skill: 150%, 1 SP, +30 energy (before the Follow-Up), and the chosen target', () => {
    const t = setup({ skillPoints: 3 })
    const before = t.battle.enemies.toughness(t.left)
    t.use('skill', t.left)
    expect(t.damage('skill')).toBeCloseTo(1500, 9)
    expect(t.battle.skillPoints).toBe(2)
    // 30 from the Skill and 5 x 40% from the Follow-Up.
    expect(t.energy()).toBeCloseTo(30 + 2, 9)
    // 60 from the Skill and 30 x 40% from the Follow-Up.
    expect(before - t.battle.enemies.toughness(t.left)).toBeCloseTo(60 + 12, 9)
  })

  it('cannot use the Skill without a Skill Point, and refuses an ally as target', () => {
    expect(setup({ skillPoints: 0 }).instance.actions.skill!.canUse()).toBe(false)
    expect(setup({ skillPoints: 1 }).instance.actions.skill!.canUse()).toBe(true)
    expect(() => setup().use('skill', 'ally')).toThrow(/target enemies/)
  })
})

describe('Dr. Ratio: the Talent after the Skill', () => {
  it.each([
    [0, 0.4],
    [1, 0.6],
    [2, 0.8],
    [3, 1],
    [5, 1],
  ])('with %i debuffs the chance is %f, read before the Skill\'s own Inference', (n, chance) => {
    const t = setup()
    t.debuff(n)
    // Deduction only changes the kernel's numbers (injected buffs and switches), which this fake ignores.
    t.use('skill')
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700 * chance, 9)
  })

  it('averages an uncertain debuff over its states, capped at 100% in each', () => {
    const t = setup()
    t.debuff(2)
    t.debuff(2, t.mid, 0.5)
    t.use('skill')
    // 2, 3 or 4 debuffs with 1/4, 1/2, 1/4: 0.8, 1, 1.
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700 * (0.25 * 0.8 + 0.75), 9)
  })

  it('comes after the Skill, as a Follow-Up ATK', () => {
    const t = setup()
    t.use('skill')
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['skill', 'skill'], ['talent_follow_up', 'followUp']])
  })

  it('a Basic ATK gives no Follow-Up', () => {
    const t = setup()
    t.use('basic')
    expect(t.followUps()).toHaveLength(0)
  })
})

describe('Dr. Ratio: traces', () => {
  it('Summation: a stack per debuff on the target before the Skill lands, kept, max 6', () => {
    const t = setup()
    t.debuff(2)
    t.use('skill')
    expect(t.read('summation')).toBe(2)
    // The first Skill left Inference on the target: 3 debuffs now.
    t.use('skill')
    expect(t.read('summation')).toBe(5)
    t.use('skill')
    expect(t.read('summation')).toBe(6)
    expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ summationStacks: 6 })
  })

  it('Summation averages an uncertain count with the cap applied per state', () => {
    const t = setup()
    t.debuff(5)
    t.debuff(2, t.mid, 0.5)
    t.use('skill')
    expect(t.read('summation')).toBeCloseTo(0.25 * 5 + 0.75 * 6, 9)
  })

  it('a locked Summation gives no stacks', () => {
    const t = setup({ eidolon: 1, levels: levelView(1, (l) => { l.majorTraces[0] = false }) })
    t.debuff(3)
    t.use('skill')
    expect(t.read('summation')).toBe(0)
  })

  it('Inference: one -Effect RES debuff on the target for 2 turns, counted at turn end, and none when locked', () => {
    const t = setup()
    t.use('skill')
    const inference = t.battle.timeline.modifiers.get(t.mid, `${INFERENCE}:dr`)
    expect(inference).toMatchObject({ debuff: true, duration: { turns: 2, tick: 'turnEnd' } })
    expect(t.battle.debuffCount(t.mid)).toBe(1)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces[1] = false }) })
    locked.use('skill')
    expect(locked.battle.debuffCount(locked.mid)).toBe(0)
  })

  it('tells the kernel the target\'s debuff count, up to the slider\'s 5', () => {
    const t = setup()
    t.debuff(2)
    expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ enemyDebuffStacks: 2 })
    expect(t.instance.attackerState(t.left).characterConditionals).toMatchObject({ enemyDebuffStacks: 0 })
    t.debuff(8)
    expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ enemyDebuffStacks: 5 })
  })

  it.each([[2, undefined], [3, -0.3], [5, -0.5], [7, -0.5]])('a locked Deduction cancels Fribbels\' bonus at %i debuffs', (n, value) => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = false }) })
    t.debuff(n)
    const buffs = t.instance.attackerState(t.mid).injectedBuffs!
    if (value === undefined) expect(buffs).toEqual([])
    else {
      expect(buffs).toHaveLength(1)
      expect(buffs[0]).toMatchObject({ stat: 'DMG_PERCENT', target: 'self' })
      expect(buffs[0]!.value).toBeCloseTo(value, 12)
    }
    const unlocked = setup()
    unlocked.debuff(n)
    expect(unlocked.instance.attackerState(unlocked.mid).injectedBuffs).toEqual([])
  })
})

describe('Dr. Ratio: Ultimate and Wiseman\'s Folly', () => {
  it('240%, 90 toughness, spends the energy and gives 5; the Folly is on the target and is not a debuff', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.mid)
    t.ult()
    expect(t.damage('ultimate')).toBeCloseTo(2400, 9)
    expect(t.energy()).toBe(5)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(90, 9)
    expect(t.hasFolly(t.mid)).toBe(true)
    expect(t.battle.debuffCount(t.mid)).toBe(0)
    expect(t.read('folly')).toBe(2)
  })

  it('needs 140 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('dr', 139)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('dr', 140)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })

  it('launches a Follow-Up after each of the next 2 teammate attacks on the target, then ends', () => {
    const t = setup()
    t.ult()
    t.act('basic')
    expect(t.followUps()).toHaveLength(1)
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700, 9)
    expect(t.read('folly')).toBe(1)
    t.act('basic')
    expect(t.followUps()).toHaveLength(2)
    expect(t.hasFolly(t.mid)).toBe(false)
    expect(t.read('folly')).toBe(0)
    t.act('basic')
    expect(t.followUps()).toHaveLength(2)
  })

  it('E6: 3 Follow-Ups', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    for (let i = 0; i < 5; i++) t.act('basic')
    expect(t.followUps()).toHaveLength(3)
  })

  it('ignores attacks on other enemies, support actions, triggers and his own attacks', () => {
    const t = setup()
    t.ult()
    t.act('left')
    t.act('buff')
    t.act('zone')
    t.use('basic')
    expect(t.followUps()).toHaveLength(0)
    expect(t.read('folly')).toBe(2)
  })

  it('an untargetable summon\'s attack does not count', () => {
    const t = setup()
    t.ult()
    let launched = -1
    onSummonTurn(t.battle, 'ally', () => {
      t.act('basic')
      launched = t.followUps().length
    })
    expect(launched).toBe(0)
  })

  it('a random hit that may miss uses that share of a charge', () => {
    const t = setup()
    t.ult()
    t.act('bounce')
    expect(t.read('folly')).toBeCloseTo(2 - 1 / 3, 9)
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700 / 3, 9)
    expect(t.energy()).toBeCloseTo(5 + 5 / 3, 9)
  })

  it('a new Ultimate moves the Folly and resets the count', () => {
    const t = setup()
    t.ult()
    t.act('basic')
    t.ult(t.left)
    expect([t.hasFolly(t.left), t.hasFolly(t.mid)]).toEqual([true, false])
    expect(t.read('folly')).toBe(2)
  })

  it('ends if Dr. Ratio is downed', () => {
    const t = setup()
    t.ult()
    t.battle.timeline.bus.emit('unitDowned', { unit: 'dr' } as EngineEvents['unitDowned'])
    expect(t.hasFolly(t.mid)).toBe(false)
  })
})

describe('Dr. Ratio: Eidolons and Technique', () => {
  it('E1: 4 Summation stacks at the start, max 10, and none with the trace locked', () => {
    const t = setup({ eidolon: 1 })
    expect(t.read('summation')).toBe(4)
    t.debuff(9)
    t.use('skill')
    expect(t.read('summation')).toBe(10)
    expect(setup().read('summation')).toBe(0)
  })

  it.each([[0, 0], [2, 2], [4, 4], [6, 4]])('E2: with %i debuffs the Follow-Up deals %i Additional instances of 20%%', (n, instances) => {
    const t = setup({ eidolon: 2 })
    t.debuff(n)
    t.ult()
    t.act('basic')
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700 + 200 * instances, 9)
  })

  it('no Additional DMG below E2', () => {
    const t = setup({ eidolon: 1 })
    t.debuff(4)
    t.ult()
    t.act('basic')
    expect(t.damage('talent_follow_up')).toBeCloseTo(2700, 9)
  })

  it('E4: +15 energy per Follow-Up, scaled by its chance', () => {
    const t = setup({ eidolon: 4 })
    t.use('skill')
    expect(t.energy()).toBeCloseTo(30 + 0.4 * (5 + 15), 9)
  })

  it('Technique: every enemy gets -15% SPD for 2 turns, a debuff; nothing without it', () => {
    const t = setup({ techniques: true })
    for (const enemy of t.battle.enemies.ids) {
      expect(t.battle.timeline.modifiers.get(enemy, `${TECHNIQUE_SLOW}:dr`)).toMatchObject({ debuff: true, spdPct: -0.15, duration: { turns: 2, tick: 'turnEnd' } })
    }
    expect(setup().battle.debuffCount('enemy2')).toBe(0)
  })
})
