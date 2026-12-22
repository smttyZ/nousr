import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { HitShape, MemberSetup } from '../battle/battle'
import { onSummonTurn } from '../battle/testing'
import { ACTION_GAUGE } from '../engine'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { E4_BUFF, FUA_SPLIT, Moze, mozeScalings, NIGHTFEATHER_CD, PREY, TECHNIQUE_BUFF, VENGEWISE } from './moze'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the scaling stat for both hits of every ability (hit 1 is the Additional DMG). */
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
  const table = loadLevelTable('1223', 0)!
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
  const moze: MemberSetup = {
    key: 'mz',
    kit: Moze,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 111 },
    kernel: { unit: { characterId: '1223', lightConeId: '21047', eidolon, superimposition: 1 }, build: noBuild },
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
    members: [moze, ally],
    policy: [{ unit: 'mz', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  const attacks: EngineEvents['attackResolved'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a))
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))

  const instance = battle.member('mz').instance
  const read = (name: string) => instance.quantities![name]!() as number
  const use = (name: string, target?: string) => instance.actions[name]!.use(target)
  const act = (name: string, n = 1) => { for (let i = 0; i < n; i++) battle.member('ally').instance.actions[name]!.use() }
  const ult = (target?: string) => {
    battle.party.setEnergy('mz', 120)
    use('ultimate', target)
  }
  const energy = () => battle.party.get('mz').energy
  const [left, mid, right] = battle.enemies.ids as [string, string, string]
  const hasPrey = (enemy: string) => battle.timeline.modifiers.has(enemy, `${PREY}:mz`)
  /** All the damage Moze has dealt, whatever action it was booked on. */
  const mine = () => dealt.filter((d) => d.attacker === 'mz').reduce((n, d) => n + d.damage, 0)
  const followUps = () => actions.filter((a) => a.actor === 'mz' && a.kind === 'followUp')
  const suspended = () => battle.timeline.isSuspended('mz')
  const gauge = () => {
    const av = battle.timeline.order().find((o) => o.unit === 'mz')!.av
    return av * 111
  }
  return { battle, instance, actions, attacks, dealt, read, use, act, ult, energy, left, mid, right, hasPrey, mine, followUps, suspended, gauge }
}

describe('Moze: the kit declaration', () => {
  it('is Hunt, Lightning, 120 energy, original version only', () => {
    expect([Moze.path, Moze.element, Moze.maxEnergy, Moze.abilityVersions]).toEqual(['Hunt', 'Lightning', 120, [0]])
  })

  it('takes its multiples by eidolon (E3: ult and talent; E5: basic and skill)', () => {
    expect(mozeScalings(0)).toEqual({ basic: 1, skill: 1.5, ult: 2.7, fua: 1.6, additional: 0.3 })
    expect(mozeScalings(2)).toEqual(mozeScalings(0))
    expect(mozeScalings(3)).toEqual({ basic: 1, skill: 1.5, ult: 2.916, fua: 1.76, additional: 0.33 })
    expect(mozeScalings(5)).toEqual({ basic: 1.1, skill: 1.65, ult: 2.916, fua: 1.76, additional: 0.33 })
  })

  it('splits the Follow-Up into six hits, 8% x5 and 60%', () => {
    expect([...FUA_SPLIT]).toEqual([0.08, 0.08, 0.08, 0.08, 0.08, 0.6])
    expect(FUA_SPLIT.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12)
  })
})

describe('Moze: Basic ATK and Skill', () => {
  it('Basic ATK: 100%, +20 energy, +1 SP, 30 toughness', () => {
    const t = setup({ skillPoints: 2 })
    const before = t.battle.enemies.toughness(t.mid)
    t.use('basic')
    expect(t.mine()).toBeCloseTo(1000, 9)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
  })

  it('Skill: Prey with 9 Charge, 150% and its own Additional DMG, 1 SP, +30 energy, 60 toughness; Moze leaves the order', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.left)
    t.use('skill', t.left)
    expect(t.mine()).toBeCloseTo(1500 + 300, 9)
    expect(t.hasPrey(t.left)).toBe(true)
    expect(t.read('charge')).toBe(9)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(before - t.battle.enemies.toughness(t.left)).toBeCloseTo(60, 9)
    expect(t.suspended()).toBe(true)
    // Untargetable, but not stopped from acting.
    expect(t.battle.party.get('mz').targetable).toBe(false)
    expect(t.battle.party.isDeparted('mz')).toBe(false)
  })

  it('Prey and Vengewise are two debuffs; a locked Vengewise leaves one', () => {
    const t = setup()
    t.use('skill')
    expect(t.battle.debuffCount(t.mid)).toBe(2)
    expect(t.battle.timeline.modifiers.has(t.mid, `${VENGEWISE}:mz`)).toBe(true)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = false }) })
    locked.use('skill')
    expect(locked.battle.debuffCount(locked.mid)).toBe(1)
  })

  it('cannot use the Skill without a Skill Point, on top of a Prey, or with no one else able to fight', () => {
    expect(setup({ skillPoints: 0 }).instance.actions.skill!.canUse()).toBe(false)
    const t = setup()
    expect(t.instance.actions.skill!.canUse()).toBe(true)
    t.use('skill')
    expect(t.instance.actions.skill!.canUse()).toBe(false)
    const solo = setup()
    solo.battle.party.takeDamage('ally', 1e9, 'enemy1')
    expect(solo.instance.actions.skill!.canUse()).toBe(false)
  })

  it('dispels the Prey and comes back when the last other character is downed', () => {
    const t = setup()
    t.use('skill')
    t.battle.party.takeDamage('ally', 1e9, 'enemy1')
    expect(t.hasPrey(t.mid)).toBe(false)
    expect(t.suspended()).toBe(false)
  })
})

describe('Moze: the Talent', () => {
  it('after an ally attacks the Prey: Additional DMG, 1 Charge, no action of Moze\'s', () => {
    const t = setup()
    t.use('skill')
    const before = [t.mine(), t.energy(), t.actions.length] as const
    t.act('basic')
    expect(t.mine() - before[0]).toBeCloseTo(300, 9)
    expect(t.read('charge')).toBe(8)
    expect(t.energy()).toBe(before[1])
    expect(t.actions.length).toBe(before[2] + 1)
    const bare = t.attacks.at(-1)!
    expect([bare.attacker, bare.ability, bare.parts.map((p) => p.additional)]).toEqual(['mz', 'BASIC', [true]])
  })

  it('every third Charge launches a Follow-Up: 160% and one Additional, +10 energy, 30 toughness, no Charge of its own', () => {
    const t = setup()
    t.use('skill')
    t.act('basic', 2)
    expect(t.followUps()).toHaveLength(0)
    const before = [t.mine(), t.energy(), t.battle.enemies.toughness(t.mid)] as const
    t.act('basic')
    expect(t.followUps()).toHaveLength(1)
    // The ally's trigger (300) and the Follow-Up (1600 + 300).
    expect(t.mine() - before[0]).toBeCloseTo(300 + 1600 + 300, 9)
    expect(t.energy() - before[1]).toBeCloseTo(10, 9)
    expect(before[2] - t.battle.enemies.toughness(t.mid)).toBeCloseTo(30, 9)
    expect(t.read('charge')).toBe(6)
  })

  it('at 0 Charge, after the third Follow-Up, the Prey goes and Moze returns, advanced 20%', () => {
    const t = setup()
    t.use('skill')
    t.act('basic', 8)
    expect(t.hasPrey(t.mid)).toBe(true)
    expect(t.followUps()).toHaveLength(2)
    t.act('basic')
    expect(t.followUps()).toHaveLength(3)
    // The last Follow-Up still had its Additional DMG.
    expect(t.followUps()[2]!.damage).toBeCloseTo(1600 + 300, 9)
    expect(t.hasPrey(t.mid)).toBe(false)
    expect(t.battle.debuffCount(t.mid)).toBe(0)
    expect(t.suspended()).toBe(false)
    expect(t.battle.party.get('mz').targetable).toBe(true)
    expect(t.gauge()).toBeCloseTo(0.8 * ACTION_GAUGE, 6)
    // A new Skill starts a new tally.
    t.use('skill')
    expect(t.read('charge')).toBe(9)
  })

  it('a locked Daggerhold gives no advance, at the start or on return', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[1] = false }) })
    expect(t.gauge()).toBeCloseTo(ACTION_GAUGE, 6)
    t.use('skill')
    t.act('basic', 9)
    expect(t.gauge()).toBeCloseTo(ACTION_GAUGE, 6)
  })

  it('Daggerhold: advanced 30% at the start of battle', () => {
    expect(setup().gauge()).toBeCloseTo(0.7 * ACTION_GAUGE, 6)
  })

  it('advances put on him while Departed do not carry over', () => {
    const t = setup()
    t.use('skill')
    t.battle.timeline.advance('mz', 0.5)
    t.act('basic', 9)
    expect(t.gauge()).toBeCloseTo(0.8 * ACTION_GAUGE, 6)
  })

  it('ignores other enemies, support actions, triggers and his own Basic ATK', () => {
    const t = setup()
    t.use('skill')
    t.act('left')
    t.act('buff')
    t.act('zone')
    t.use('basic')
    expect(t.read('charge')).toBe(9)
  })

  it('counts an untargetable summon\'s attack', () => {
    const t = setup()
    t.use('skill')
    onSummonTurn(t.battle, 'ally', () => t.act('basic'))
    expect(t.read('charge')).toBe(8)
  })

  it('a random hit that may miss the Prey is worth its chance of Additional DMG and Charge', () => {
    const t = setup()
    t.use('skill')
    const before = t.mine()
    t.act('bounce')
    expect(t.read('charge')).toBeCloseTo(9 - 1 / 3, 9)
    expect(t.mine() - before).toBeCloseTo(300 / 3, 9)
    // 9 bounces of a third each are exactly 3 Charge: the Follow-Up launches, whole.
    t.act('bounce', 8)
    expect(t.followUps()).toHaveLength(1)
    expect(t.followUps()[0]!.damage).toBeCloseTo(1900, 9)
    expect(t.read('charge')).toBeCloseTo(6, 9)
    // To the end: three Follow-Ups and the Prey gone.
    t.act('bounce', 18)
    expect(t.followUps()).toHaveLength(3)
    expect(t.hasPrey(t.mid)).toBe(false)
  })
})

describe('Moze: Nightfeather', () => {
  it('+1 SP after a Follow-Up, not again until Moze starts another turn', () => {
    const t = setup({ skillPoints: 1 })
    t.use('skill')
    t.act('basic', 3)
    expect(t.battle.skillPoints).toBe(1)
    t.act('basic', 3)
    expect(t.battle.skillPoints).toBe(1)
    expect(t.battle.timeline.modifiers.get('mz', `${NIGHTFEATHER_CD}:mz`)).toMatchObject({ duration: { turns: 1, tick: 'turnStart' } })
    t.battle.timeline.modifiers.remove('mz', `${NIGHTFEATHER_CD}:mz`)
    t.act('basic', 3)
    expect(t.battle.skillPoints).toBe(2)
  })

  it('gives nothing when locked', () => {
    const t = setup({ skillPoints: 1, levels: levelView(0, (l) => { l.majorTraces[0] = false }) })
    t.use('skill')
    t.act('basic', 3)
    expect(t.battle.skillPoints).toBe(0)
  })
})

describe('Moze: Ultimate', () => {
  it('270%, 90 toughness, spends 120 and gives 5, then the Follow-Up, also without a Prey (no Additional)', () => {
    const t = setup()
    const before = t.battle.enemies.toughness(t.mid)
    t.ult()
    expect(t.mine()).toBeCloseTo(2700 + 1600, 9)
    expect(t.energy()).toBe(5 + 10)
    expect(before - t.battle.enemies.toughness(t.mid)).toBeCloseTo(120, 9)
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['ultimate', 'ultimate'], ['talent_follow_up', 'followUp']])
  })

  it('needs 120 energy', () => {
    const t = setup()
    t.battle.party.setEnergy('mz', 119)
    expect(t.instance.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('mz', 120)
    expect(t.instance.actions.ultimate!.canUse()).toBe(true)
  })

  it('on the Prey, while Departed: Additional on both, 1 Charge for the Ultimate only; aims at the Prey by itself', () => {
    const t = setup()
    t.use('skill', t.left)
    const before = t.mine()
    t.ult()
    expect(t.mine() - before).toBeCloseTo(2700 + 300 + 1600 + 300, 9)
    expect(t.read('charge')).toBe(8)
    expect(t.suspended()).toBe(true)
  })

  it('an Ultimate on another enemy while there is a Prey uses no Charge', () => {
    const t = setup()
    t.use('skill', t.left)
    const before = t.mine()
    t.ult(t.right)
    expect(t.mine() - before).toBeCloseTo(2700 + 1600, 9)
    expect(t.read('charge')).toBe(9)
  })

  it('completes a Follow-Up and ends the Prey when it uses the last Charge', () => {
    const t = setup()
    t.use('skill')
    t.act('basic', 8)
    t.ult()
    expect(t.followUps()).toHaveLength(4)
    expect(t.followUps().map((a) => a.damage).at(-1)).toBeCloseTo(1900, 9)
    expect(t.hasPrey(t.mid)).toBe(false)
    expect(t.suspended()).toBe(false)
  })
})

describe('Moze: Eidolons, Technique, levels', () => {
  it('E1: 20 energy at the start of battle, +2 per Additional DMG', () => {
    const t = setup({ eidolon: 1 })
    expect(t.energy()).toBe(20)
    t.use('skill')
    expect(t.energy()).toBe(20 + 30 + 2)
    t.act('basic')
    expect(t.energy()).toBe(54)
    t.act('basic', 2)
    // Two more triggers, and the Follow-Up's Additional and its 10.
    expect(t.energy()).toBe(54 + 4 + 2 + 10)
    expect(setup().energy()).toBe(0)
  })

  it('tells the kernel the mark, and E2\'s CRIT DMG only from E2', () => {
    for (const eidolon of [1, 2]) {
      const t = setup({ eidolon })
      expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ preyMark: false })
      t.use('skill')
      expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ preyMark: true, e2CdBoost: eidolon >= 2 })
      const mate = t.instance.teammateState(t.battle.member('ally'), t.mid).characterConditionals
      expect(mate).toEqual({ preyMark: true, e2CdBoost: eidolon >= 2 })
      expect(t.instance.teammateState(t.battle.member('ally'), t.left).characterConditionals).toMatchObject({ preyMark: false })
    }
  })

  it('a locked Vengewise takes the +25% off the Prey for Moze and allies', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = false }) })
    expect(t.instance.attackerState(t.mid).injectedBuffs).toEqual([])
    t.use('skill')
    const buff = { stat: 'VULNERABILITY', value: -0.25, target: 'team', damageType: 'FUA' }
    expect(t.instance.attackerState(t.mid).injectedBuffs).toMatchObject([buff])
    expect(t.instance.teammateState(t.battle.member('ally'), t.mid).injectedBuffs).toMatchObject([buff])
    const full = setup()
    full.use('skill')
    expect(full.instance.attackerState(full.mid).injectedBuffs).toEqual([])
  })

  it('E4: +30% DMG (Fribbels) from the Ultimate on, 2 turns, only from E4', () => {
    for (const eidolon of [3, 4]) {
      const t = setup({ eidolon })
      expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ e4DmgBuff: false })
      t.ult()
      const on = eidolon >= 4
      expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ e4DmgBuff: on })
      expect(t.battle.timeline.modifiers.get('mz', `${E4_BUFF}:mz`)?.duration).toEqual(on ? expect.objectContaining({ turns: 2, tick: 'turnEnd' }) : undefined)
    }
  })

  it('E6: the Follow-Up\'s multiplier +25%', () => {
    const t = setup({ eidolon: 6 })
    t.ult()
    expect(t.followUps()[0]!.damage).toBeCloseTo(2010, 9)
    expect(t.instance.attackerState(t.mid).characterConditionals).toMatchObject({ e6MultiplierIncrease: true })
  })

  it('Technique: +30% DMG for 2 turns, only when techniques are on', () => {
    const t = setup({ techniques: true })
    expect(t.instance.attackerState(t.mid).injectedBuffs).toMatchObject([{ stat: 'DMG_PERCENT', value: 0.3, target: 'self' }])
    expect(t.battle.timeline.modifiers.get('mz', `${TECHNIQUE_BUFF}:mz`)).toMatchObject({ duration: { turns: 2, tick: 'turnEnd' } })
    expect(setup().instance.attackerState('enemy2').injectedBuffs).toEqual([])
  })

  it('scales by the ability level', () => {
    const lower = levelView(0, (l) => { l.abilities.basic = 1; l.abilities.skill = 1; l.abilities.ult = 1; l.abilities.talent = 1 })
    const ratio = (ability: 'basic' | 'skill' | 'ult' | 'talent', skill: string, i = 0) => lower.ratio(ability, skill, i)
    const t = setup({ levels: lower })
    t.use('basic')
    expect(t.mine()).toBeCloseTo(1000 * ratio('basic', '122301'), 9)
    let before = t.mine()
    t.use('skill')
    const additional = 300 * ratio('talent', '122304')
    expect(ratio('talent', '122304')).toBeLessThan(1)
    expect(t.mine() - before).toBeCloseTo(1500 * ratio('skill', '122302') + additional, 9)
    before = t.mine()
    t.ult()
    expect(t.mine() - before).toBeCloseTo(2700 * ratio('ult', '122303') + 1600 * ratio('talent', '122304', 2) + 2 * additional, 9)
  })
})
