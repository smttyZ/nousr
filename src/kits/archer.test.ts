import { describe, expect, it, vi } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, HitShape, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import { Archer, archerScalings, E2_DEBUFF, GUARDIAN } from './archer'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

function makeKernel(): DamageKernel {
  return {
    actionDamage() {
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0 }] })
    },
  }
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
  aoe: { kind: 'skill', shape: { shape: 'aoe', scaling: 1 } },
  other: { kind: 'skill', shape: { shape: 'single', target: 'enemy1', scaling: 1 } },
  fua: { kind: 'followUp', shape: { shape: 'single', scaling: 1 } },
  buff: { kind: 'skill' },
  zone: { kind: 'trigger', shape: { shape: 'aoe', scaling: 1 } },
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1015', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

interface Options {
  eidolon?: number
  levels?: LevelView
  techniques?: boolean
  skillPoints?: number
  weaknesses?: BattleSetup['weaknesses']
  overrides?: Partial<BattleSetup>
}

function setup(options: Options = {}) {
  const eidolon = options.eidolon ?? 0
  const archer: MemberSetup = {
    key: 'ar',
    kit: Archer,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1015', lightConeId: '23046', eidolon, superimposition: 1 }, build: noBuild },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit(MOVES),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 90 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
  const battle = new Battle({
    members: [archer, ally],
    policy: [{ unit: 'ar', use: 'skill', when: [] }, { unit: 'ar', use: 'basic', when: [] }, { unit: 'ally', use: 'buff', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: options.weaknesses ?? 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: options.skillPoints ?? 3, techniques: false },
    kernel: makeKernel(),
    ...options.overrides,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })

  const actions: EngineEvents['actionUsed'][] = []
  const dealt: EngineEvents['damageDealt'][] = []
  /** Archer's state at each of his hits. */
  const states: { ability: string, stacks: unknown, cd: unknown, e2: unknown, injected: number[] }[] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  battle.timeline.bus.on('damageDealt', (d) => {
    dealt.push(d)
    if (d.attacker !== 'ar') return
    const state = battle.member('ar').instance.attackerState(d.enemy)
    const c = state.characterConditionals!
    states.push({ ability: d.ability, stacks: c.skillEnhances, cd: c.cdBuff, e2: c.e2QuantumResPen, injected: (state.injectedBuffs ?? []).map((b) => b.value) })
  })

  const me = battle.member('ar').instance
  const read = (name: string) => me.quantities![name]!()
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const act = (name: string) => battle.member('ally').instance.actions[name]!.use()
  const ult = (target?: string) => {
    battle.party.setEnergy('ar', 220)
    use('ultimate', target)
  }
  const energy = () => battle.party.get('ar').energy
  const named = (name: string) => actions.filter((a) => a.action === name)
  return { battle, actions, dealt, states, me, read, use, act, ult, energy, named }
}

/** Skill Points as the test wants them (the start value is capped by the limit). */
const fill = (battle: Battle, n: number) => {
  const have = battle.skillPoints
  if (have > n) battle.spendSkillPoints(have - n, 'ally')
  else battle.gainSkillPoints(n - have, 'ally')
}

describe('Archer: traces and start', () => {
  it('raises the Skill Point limit by 2 while on the field, and takes it back when downed', () => {
    const t = setup()
    expect(t.battle.maxSkillPoints).toBe(7)
    t.battle.timeline.bus.emit('unitDowned', { unit: 'ar', at: 0 })
    expect(t.battle.maxSkillPoints).toBe(5)
  })

  it('starts with 1 Charge, 2 with the Technique, and none extra with locked traces', () => {
    expect(setup().read('charge')).toBe(1)
    expect(setup({ techniques: true }).read('charge')).toBe(2)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces = [false, false, false] }) })
    expect(locked.read('charge')).toBe(0)
    expect(locked.battle.maxSkillPoints).toBe(5)
  })
})

describe('Archer: Circuit Connection', () => {
  it('one `skill` uses the Skill while 2 Skill Points last, each a Skill action of its own', () => {
    const t = setup({ skillPoints: 7 })
    t.use('skill')
    expect(t.named('skill').length).toBe(3)
    expect(t.battle.skillPoints).toBe(1)
    expect(t.energy()).toBe(90)
    expect(t.dealt.map((d) => d.ability)).toEqual(['SKILL', 'SKILL', 'SKILL'])
  })

  it('exits after 5 uses even with Skill Points left', () => {
    const t = setup()
    t.battle.raiseMaxSkillPoints('test', 9)
    fill(t.battle, 16)
    t.use('skill')
    expect(t.named('skill').length).toBe(5)
    expect(t.battle.skillPoints).toBe(6)
  })

  it('the stacks go on after each use, to 2 (3 at E6), and go when he exits', () => {
    for (const [eidolon, expected] of [[0, [0, 1, 2, 2, 2]], [6, [0, 1, 2, 3, 3]]] as const) {
      const t = setup({ eidolon })
      t.battle.raiseMaxSkillPoints('test', 9)
      fill(t.battle, 14)
      t.use('skill')
      expect(t.states.map((s) => s.stacks)).toEqual(expected)
      expect(t.me.attackerState('enemy2').characterConditionals!.skillEnhances).toBe(0)
      t.states.length = 0
      t.use('skill')
      expect(t.states[0]!.stacks).toBe(0)
    }
  })

  it('cannot be used with less than 2 Skill Points', () => {
    const t = setup({ skillPoints: 1 })
    expect(t.me.actions.skill!.canUse()).toBe(false)
    fill(t.battle, 2)
    expect(t.me.actions.skill!.canUse()).toBe(true)
  })

  it('E1: 2 Skill Points at the third use in a turn, in time to go on, once', () => {
    const t = setup({ eidolon: 1, skillPoints: 6 })
    t.use('skill')
    // 6 -> 4 -> 2 -> 0, +2 -> 0: a fourth use.
    expect(t.named('skill').length).toBe(4)
    expect(t.battle.skillPoints).toBe(0)
    const e0 = setup({ skillPoints: 6 })
    e0.use('skill')
    expect(e0.named('skill').length).toBe(3)
  })

  it('a follow-up after an ally\'s reaction inside the chain keeps it going', () => {
    const t = setup({ skillPoints: 3 })
    let once = true
    t.battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'ar' && a.action === 'skill' && once) {
        once = false
        t.act('fua')
      }
    })
    t.use('skill')
    // 3 -> 1, the Follow-Up gives 1 -> 2, a second use -> 0.
    expect(t.named('skill').length).toBe(2)
  })

  it('a copy of the Skill (repeatAction) is one more use, free, and not one of the 5', () => {
    const t = setup()
    t.battle.raiseMaxSkillPoints('test', 9)
    let copied = false
    t.battle.timeline.bus.on('actionStarted', (a) => {
      if (a.actor === 'ar' && a.action === 'skill' && !copied) {
        copied = true
        t.battle.repeatAction('ar')
      }
    })
    t.battle.timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === 'ar') fill(t.battle, 16)
    })
    t.battle.timeline.run({ cycles: 1, takeTurn: (turn) => { if (turn.unit === 'ar') (t.battle as unknown as { takeTurn(x: unknown): void }).takeTurn(turn) } })
    expect(t.named('skill').length).toBe(6)
    expect(t.states.map((s) => s.stacks).slice(0, 6)).toEqual([0, 1, 2, 2, 2, 2])
  })

  it('the Skill and Ultimate take an enemy target and refuse an ally', () => {
    const t = setup({ skillPoints: 2 })
    t.use('skill', 'enemy1')
    expect(t.dealt[0]!.enemy).toBe('enemy1')
    expect(() => t.use('skill', 'ally')).toThrow(/not an enemy/)
  })
})

describe('Archer: Talent', () => {
  it('after an ally attacks: 1 Charge for a Follow-Up, +1 Skill Point, +5 energy', () => {
    const t = setup()
    t.act('basic')
    expect(t.named('talent_follow_up').length).toBe(1)
    expect(t.read('charge')).toBe(0)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.energy()).toBe(5)
    t.act('basic')
    expect(t.named('talent_follow_up').length).toBe(1)
  })

  it('one Follow-Up per ally attack, on a follow-up too; not for a buff or a trigger or his own attacks', () => {
    const t = setup({ techniques: true })
    t.act('buff')
    t.act('zone')
    t.use('basic')
    expect(t.named('talent_follow_up').length).toBe(0)
    t.act('aoe')
    expect(t.named('talent_follow_up').length).toBe(1)
    t.act('fua')
    expect(t.named('talent_follow_up').length).toBe(2)
  })

  it('hits the primary enemy when the attack did, else the enemy attacked', () => {
    const t = setup({ techniques: true })
    t.act('aoe')
    expect(t.dealt.at(-1)!.enemy).toBe(t.battle.primary)
    t.act('other')
    expect(t.dealt.at(-1)!.enemy).toBe('enemy1')
  })

  it('nothing while he is downed', () => {
    const t = setup()
    Object.assign(t.battle.party.get('ar'), { downed: true })
    t.act('basic')
    expect(t.named('talent_follow_up').length).toBe(0)
    expect(t.read('charge')).toBe(1)
  })
})

describe('Archer: Ultimate', () => {
  it('spends 220 energy, gives 5, gains 2 Charge up to 4, in 15 hits', () => {
    const t = setup()
    const attack = vi.spyOn(t.battle, 'attack')
    t.ult()
    // Hit counters see 14 hits of 4% and one of 44%.
    const parts = attack.mock.calls[0]![0].parts
    expect(parts.map((p) => p.shape === 'single' && p.scaling)).toEqual([...Array(14).fill(expect.closeTo(0.4)), expect.closeTo(4.4)])
    expect(t.energy()).toBe(5)
    expect(t.read('charge')).toBe(3)
    t.ult()
    expect(t.read('charge')).toBe(4)
    t.battle.party.setEnergy('ar', 219)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
  })

  it('E2: Quantum RES down on the target from before the Ultimate\'s own hit, for 2 of its turns, for allies too', () => {
    const t = setup({ eidolon: 2 })
    t.ult()
    expect(t.states.every((s) => s.e2 === true)).toBe(true)
    const ally = t.battle.member('ally')
    const primary = t.battle.primary
    expect(t.me.teammateState(ally, primary).characterConditionals!.e2QuantumResPen).toBe(true)
    expect(t.me.teammateState(ally, 'enemy1').characterConditionals!.e2QuantumResPen).toBe(false)
    const id = `${E2_DEBUFF}:ar`
    const turnOf = (n: number) => ({ unit: primary, serial: n }) as never
    t.battle.timeline.modifiers.tick(turnOf(101), 'turnStart')
    t.battle.timeline.modifiers.tick(turnOf(101), 'turnEnd')
    expect(t.battle.timeline.modifiers.has(primary, id)).toBe(true)
    t.battle.timeline.modifiers.tick(turnOf(102), 'turnStart')
    expect(t.battle.timeline.modifiers.has(primary, id)).toBe(true)
    t.battle.timeline.modifiers.tick(turnOf(102), 'turnEnd')
    expect(t.battle.timeline.modifiers.has(primary, id)).toBe(false)
  })

  it('no debuff below E2', () => {
    const t = setup({ eidolon: 1 })
    t.ult()
    expect(t.battle.timeline.modifiers.has(t.battle.primary, `${E2_DEBUFF}:ar`)).toBe(false)
  })

  it('E2\'s Weakness lets his hits remove toughness from an enemy not weak to Quantum', () => {
    const without = setup({ eidolon: 1, weaknesses: ['Fire'] })
    const with_ = setup({ eidolon: 2, weaknesses: ['Fire'] })
    for (const t of [without, with_]) t.ult()
    const bar = (t: ReturnType<typeof setup>) => t.battle.enemies.toughness(t.battle.primary)
    expect(bar(with_)).toBeLessThan(bar(without))
  })
})

describe('Archer: Guardian', () => {
  const has = (t: ReturnType<typeof setup>) => t.battle.timeline.modifiers.has('ar', `${GUARDIAN}:ar`)

  it('CRIT DMG after a Skill Point gain that leaves 4 or more, at the limit too', () => {
    const t = setup({ skillPoints: 2 })
    t.battle.gainSkillPoints(1, 'ally')
    expect(has(t)).toBe(false)
    t.battle.gainSkillPoints(1, 'ally')
    expect(has(t)).toBe(true)
    t.battle.timeline.modifiers.remove('ar', `${GUARDIAN}:ar`)
    fill(t.battle, 7)
    t.battle.timeline.modifiers.remove('ar', `${GUARDIAN}:ar`)
    t.battle.gainSkillPoints(1, 'ally')
    expect(has(t)).toBe(true)
  })

  it('not for spending, and not with the trace locked', () => {
    const t = setup({ skillPoints: 7 })
    t.battle.spendSkillPoints(1, 'ally')
    expect(has(t)).toBe(false)
    const locked = setup({ levels: levelView(0, (l) => { l.majorTraces = [true, true, false] }) })
    locked.battle.gainSkillPoints(2, 'ally')
    expect(has(locked)).toBe(false)
  })

  it('lasts 1 of Archer\'s turns, counted at its end', () => {
    const t = setup({ skillPoints: 3 })
    t.battle.gainSkillPoints(1, 'ally')
    const turn = { unit: 'ar', serial: 101 } as never
    t.battle.timeline.modifiers.tick(turn, 'turnStart')
    expect(has(t)).toBe(true)
    expect(t.me.attackerState(t.battle.primary).characterConditionals!.cdBuff).toBe(true)
    t.battle.timeline.modifiers.tick(turn, 'turnEnd')
    expect(has(t)).toBe(false)
  })
})

describe('Archer: E6', () => {
  it('1 Skill Point at the start of his turn only, from E6', () => {
    for (const [eidolon, gain] of [[5, 0], [6, 1]] as const) {
      const t = setup({ eidolon, skillPoints: 1 })
      t.battle.timeline.bus.emit('turnStart', { unit: 'ally' } as never)
      expect(t.battle.skillPoints).toBe(1)
      t.battle.timeline.bus.emit('turnStart', { unit: 'ar' } as never)
      expect(t.battle.skillPoints).toBe(1 + gain)
    }
  })
})

describe('Archer: levels and eidolons', () => {
  it('multiples by eidolon', () => {
    expect(archerScalings(0)).toEqual({ basic: 1, skill: 3.6, skillStack: 1, ult: 10, talent: 2 })
    expect(archerScalings(3)).toMatchObject({ basic: 1.1, skill: 3.96, skillStack: 1.08, ult: 10, talent: 2 })
    expect(archerScalings(5)).toMatchObject({ ult: 10.8, talent: 2.2 })
  })

  it('a Skill level below the maximum takes its share off each stack', () => {
    const t = setup({ skillPoints: 7, levels: levelView(0, (l) => { l.abilities.skill = 6 }) })
    t.use('skill')
    // Level 6 gives 80% a stack where level 10 gives 100%.
    expect(t.states.map((s) => s.injected)).toEqual([[], [expect.closeTo(-0.2)], [expect.closeTo(-0.4)]])
  })
})
