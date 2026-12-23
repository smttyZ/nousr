import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents, UnitId } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { E2_GUARD, RIPOSTE_MAX, Sushang, sushangScalings, TALENT_SPEED, ULT_BUFF } from './sushang'

const profile = { ...loadEnemyProfile('generic-moc'), hp: 1e12, toughness: 1000 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% of the multiple. */
const kernel: DamageKernel = {
  actionDamage() {
    const hit = { damage: 1000, scaling: 1 }
    return fakeResult({ BASIC: [hit], SKILL: [hit, hit], ULT: [hit], FUA: [hit], BREAK: [{ damage: 0 }] })
  },
}

/** A teammate that breaks an enemy's toughness. */
const breaker: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: (target) =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 5000, ...(target && { target }) }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

const levelView = (eidolon: number, change: (l: MemberLevels) => void) => {
  const table = loadLevelTable('1206', 0)!
  const levels = maxLevels(table, eidolon)
  change(levels)
  return new LevelView(table, levels, eidolon)
}

function setup(options: { eidolon?: number, levels?: LevelView, skillPoints?: number } = {}) {
  const eidolon = options.eidolon ?? 0
  const member = (key: string, kit: Kit, baseSpd: number): MemberSetup => ({
    key,
    kit,
    eidolon: key === 'su' ? eidolon : 0,
    affinitiveEidolon: false,
    ...(key === 'su' && options.levels && { levels: options.levels }),
    stats: { maxHp: 1000, def: 1000, baseSpd },
    kernel: { unit: { characterId: key === 'su' ? '1206' : '1308', lightConeId: '21010', eidolon, superimposition: 1 }, build: noBuild },
  })
  const battle = new Battle({
    members: [member('su', Sushang, 100), member('ally', breaker, 50)],
    policy: [{ unit: 'su', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 3,
    weaknesses: 'all',
    cycles: 30,
    start: { energy: 0, skillPoints: options.skillPoints ?? 5, techniques: false },
    kernel,
  })
  for (const m of battle.members) m.instance.onBattleStart?.({ techniques: false })
  const me = battle.member('su').instance
  const state = () => me.attackerState(battle.primary)
  const cond = (name: string) => state().characterConditionals![name]
  const dealt: (EngineEvents['damageDealt'] & { stacks: unknown })[] = []
  battle.timeline.bus.on('damageDealt', (d) => {
    if (d.attacker === 'su') dealt.push({ ...d, stacks: cond('skillTriggerStacks') })
  })
  const use = (name: string, target?: string) => me.actions[name]!.use(target)
  const ult = () => {
    battle.party.setEnergy('su', 120)
    use('ultimate')
  }
  const breakEnemy = (enemy: UnitId = battle.primary) => battle.member('ally').instance.actions.basic!.use(enemy)
  const injected = (stat: string) => (state().injectedBuffs ?? []).filter((b) => b.stat === stat).reduce((n, b) => n + b.value, 0)
  const has = (id: string) => battle.timeline.modifiers.has('su', `${id}:su`)
  const read = (name: string) => me.quantities![name]!()
  const energy = () => battle.party.get('su').energy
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
  const damages = () => dealt.map((d) => d.damage)
  const [left, mid] = battle.enemies.ids as [string, string]
  return { battle, me, use, ult, cond, injected, has, read, energy, turn, breakEnemy, dealt, damages, left, mid }
}

const close = (values: number[]) => values.map((v) => expect.closeTo(v, 6))

describe('Basic ATK and Skill', () => {
  it('Basic: 100% (E5 110%), +20 energy, +1 SP', () => {
    const t = setup({ skillPoints: 2 })
    t.use('basic')
    expect(t.damages()).toEqual(close([1000]))
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(3)
    const e5 = setup({ eidolon: 5 })
    e5.use('basic')
    expect(e5.damages()).toEqual(close([1100]))
  })

  it('Skill: 210% and a 33% Sword Stance, -1 SP, +30 energy', () => {
    const t = setup()
    t.use('skill')
    expect(t.damages()).toEqual(close([2100, 330]))
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(4)
    const e5 = setup({ eidolon: 5 })
    e5.use('skill')
    expect(e5.damages()).toEqual(close([2310, 363]))
    expect(sushangScalings(4).skill).toBe(2.1)
    expect(setup({ skillPoints: 0 }).me.actions.skill!.canUse()).toBe(false)
  })

  it('Sword Stance is certain against a Broken enemy, the Skill that breaks included', () => {
    const t = setup()
    t.breakEnemy()
    t.use('skill')
    expect(t.damages().slice(-1)).toEqual(close([1000]))
    const breaking = setup()
    breaking.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 960 }] })
    expect(breaking.battle.enemies.isBroken(breaking.battle.primary)).toBe(false)
    breaking.use('skill')
    expect(breaking.damages()).toContainEqual(expect.closeTo(1000, 6))
  })

  it('under the Ultimate: two checks at 50% before the normal one', () => {
    const t = setup()
    t.ult()
    t.use('skill')
    expect(t.damages().slice(1)).toEqual(close([2100, 165, 165, 330]))
  })
})

describe('Riposte', () => {
  it('each check counts the stacks expected from the checks before it, and only Sword Stance is told', () => {
    const t = setup()
    t.ult()
    t.use('skill')
    t.use('basic')
    expect(t.dealt.map((d) => d.stacks)).toEqual([0, 0, 0, close([0.33])[0], close([0.66])[0], 0])
    expect(t.read('riposte_stacks')).toBeCloseTo(0.99, 9)
  })

  it('stops at 10', () => {
    const t = setup({ skillPoints: 5 })
    t.breakEnemy()
    t.ult()
    for (let i = 0; i < 4; i++) {
      t.battle.gainSkillPoints(1)
      t.use('skill')
    }
    expect(t.read('riposte_stacks')).toBe(RIPOSTE_MAX)
    expect(t.dealt.at(-1)!.stacks).toBe(RIPOSTE_MAX)
  })

  it('gives nothing without the trace', () => {
    const t = setup({ levels: levelView(0, (l) => { l.majorTraces[1] = false }) })
    t.use('skill')
    t.use('skill')
    expect(t.dealt.map((d) => d.stacks)).toEqual([0, 0, 0, 0])
  })
})

describe('Ultimate', () => {
  it('320% (E3 345.6%), 120 energy, 5 back, ATK buff', () => {
    const t = setup()
    t.battle.party.setEnergy('su', 119)
    expect(t.me.actions.ultimate!.canUse()).toBe(false)
    t.ult()
    expect(t.damages()).toEqual(close([3200]))
    expect(t.energy()).toBe(5)
    expect(t.cond('ultBuffedState')).toBe(true)
    const e3 = setup({ eidolon: 3 })
    e3.ult()
    expect(e3.damages()).toEqual(close([3456]))
  })

  it('advances her 100% outside her turn and after her action, not before it', () => {
    const outside = setup()
    outside.ult()
    expect(outside.battle.timeline.gauge('su')).toBe(0)

    const before = setup()
    let gauge = -1
    before.turn('su', () => {
      before.ult()
      gauge = before.battle.timeline.gauge('su')
    })
    expect(gauge).toBe(10_000)

    const after = setup()
    after.turn('su', () => {
      after.use('basic')
      after.ult()
      gauge = after.battle.timeline.gauge('su')
    })
    expect(gauge).toBe(0)
  })

  it('lasts 2 turns, the one it is used in included, counted at turn end', () => {
    const t = setup()
    t.turn('su', () => t.ult())
    expect(t.has(ULT_BUFF)).toBe(true)
    let during = false
    t.turn('su', () => { during = t.has(ULT_BUFF) })
    expect(during).toBe(true)
    expect(t.has(ULT_BUFF)).toBe(false)
  })

  it('scales its ATK bonus with the level', () => {
    const t = setup({ levels: levelView(0, (l) => { l.abilities.ult = 6 }) })
    expect(t.injected('ATK_PERCENT')).toBe(0)
    t.ult()
    expect(t.injected('ATK_PERCENT')).toBeLessThan(0)
    const full = setup()
    full.ult()
    expect(full.injected('ATK_PERCENT')).toBe(0)
  })
})

describe('Talent', () => {
  it('any break gives SPD +20% for 2 turns, counted at turn end', () => {
    const t = setup()
    t.breakEnemy(t.left)
    expect(t.cond('talentSpdBuffStacks')).toBe(1)
    expect(t.battle.timeline.spd('su')).toBeCloseTo(120, 9)
    t.turn('su')
    expect(t.has(TALENT_SPEED)).toBe(true)
    let during = false
    t.turn('su', () => { during = t.has(TALENT_SPEED) })
    expect(during).toBe(true)
    expect(t.has(TALENT_SPEED)).toBe(false)
  })

  it('a break in her own turn does not count that turn', () => {
    const t = setup()
    t.turn('su', () => t.breakEnemy())
    t.turn('su')
    expect(t.has(TALENT_SPEED)).toBe(true)
    t.turn('su')
    expect(t.has(TALENT_SPEED)).toBe(false)
  })

  it('does not stack below E6; E6 stacks to 2 and starts with 1; E3 gives 21%', () => {
    const t = setup()
    t.breakEnemy(t.left)
    t.breakEnemy(t.mid)
    expect(t.cond('talentSpdBuffStacks')).toBe(1)
    const e3 = setup({ eidolon: 3 })
    e3.breakEnemy()
    expect(e3.battle.timeline.spd('su')).toBeCloseTo(121, 9)
    const e6 = setup({ eidolon: 6 })
    expect(e6.cond('talentSpdBuffStacks')).toBe(1)
    e6.breakEnemy(e6.left)
    e6.breakEnemy(e6.mid)
    expect(e6.cond('talentSpdBuffStacks')).toBe(2)
    expect(e6.battle.timeline.spd('su')).toBeCloseTo(142, 9)
  })
})

describe('traces', () => {
  it('Vanquisher advances 15% after Basic ATK and Skill only with a Broken enemy and the trace', () => {
    const gaugeAfter = (action: string, broken: boolean, major3 = true) => {
      const t = setup({ levels: levelView(0, (l) => { l.majorTraces[2] = major3 }) })
      let gauge = 0
      t.turn('su', () => {
        if (broken) t.breakEnemy()
        t.use(action)
        gauge = t.battle.timeline.gauge('su')
      })
      return gauge
    }
    for (const action of ['basic', 'skill']) {
      expect(gaugeAfter(action, true)).toBeCloseTo(8500, 6)
      expect(gaugeAfter(action, false)).toBeCloseTo(10_000, 6)
      expect(gaugeAfter(action, true, false)).toBeCloseTo(10_000, 6)
    }
  })

  it('Guileless halves her aggro at 50% HP or below, and not above', () => {
    const t = setup()
    const full = t.battle.party.aggro('su')
    t.battle.party.takeDamage('su', 490, 'enemy1')
    expect(t.battle.party.aggro('su')).toBeCloseTo(full, 9)
    t.battle.party.takeDamage('su', 10, 'enemy1')
    expect(t.battle.party.aggro('su')).toBeCloseTo(full * 0.5, 9)
    t.battle.party.heal('su', 100, 'su')
    expect(t.battle.party.aggro('su')).toBeCloseTo(full, 9)
    const off = setup({ levels: levelView(0, (l) => { l.majorTraces[0] = false }) })
    off.battle.party.takeDamage('su', 600, 'enemy1')
    expect(off.battle.party.aggro('su')).toBeCloseTo(full, 9)
  })
})

describe('eidolons', () => {
  it('E1 gives back the SP only if the target was Broken before the Skill', () => {
    const t = setup({ eidolon: 1, skillPoints: 3 })
    t.breakEnemy()
    t.use('skill')
    expect(t.battle.skillPoints).toBe(3)
    const breaking = setup({ eidolon: 1, skillPoints: 3 })
    breaking.battle.attack({ attacker: 'ally', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0, toughness: 960 }] })
    breaking.use('skill')
    expect(breaking.battle.enemies.isBroken(breaking.battle.primary)).toBe(true)
    expect(breaking.battle.skillPoints).toBe(2)
    const e0 = setup({ skillPoints: 3 })
    e0.breakEnemy()
    e0.use('skill')
    expect(e0.battle.skillPoints).toBe(2)
  })

  it('E2 reduces damage taken by 20% times the chance of a Sword Stance, until her next turn starts', () => {
    const t = setup({ eidolon: 2 })
    t.use('skill')
    expect(t.battle.party.damageTakenMultiplier('su')).toBeCloseTo(1 - 0.2 * 0.33, 9)
    t.turn('su', () => {
      expect(t.has(E2_GUARD)).toBe(false)
      expect(t.battle.party.damageTakenMultiplier('su')).toBeCloseTo(1, 9)
    })
    const ulted = setup({ eidolon: 2 })
    ulted.ult()
    ulted.use('skill')
    expect(ulted.battle.party.damageTakenMultiplier('su')).toBeCloseTo(1 - 0.2 * (1 - 0.67 ** 3), 9)
    const e1 = setup({ eidolon: 1 })
    e1.use('skill')
    expect(e1.battle.party.damageTakenMultiplier('su')).toBe(1)
  })
})
