import { describe, expect, it } from 'vitest'
import type { Battle, HitPart, MemberSetup } from '../battle/battle'
import { battleOf, noBuild, noCone, policyOf } from '../equipment/setTestKit'
import { loadEnemyProfile } from '../enemy/profile'
import { WatchmakerMasterOfDreamMachinations } from '../equipment/watchmakerMasterOfDreamMachinations'
import type { EngineEvents } from '../engine'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { MemberLevels } from '../levels/levels'
import type { Kit } from './kit'
import { BACKUP_DANCER, E2_REGEN, TECHNIQUE_BUFF, TrailblazerHarmony, TrailblazerHarmonyStelle } from './trailblazerHarmony'

const generic = loadEnemyProfile('generic-moc')

interface AllyOptions {
  parts?: (battle: Battle) => HitPart[]
  /** Converted Break Effect the ally injects on teammates. */
  converted?: number
  /** Break Effect the ally gives her, read at each request. */
  gives?: () => number
}

const single = (toughness = 30): HitPart => ({ shape: 'single', scaling: 1, hit: 0, toughness })

const ally = (options: AllyOptions = {}): Kit => ({
  characterId: 'ally',
  path: 'Hunt',
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () => {
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: options.parts?.(battle) ?? [single()] })
          }),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({
      injectedBuffs: [
        ...(options.converted
          ? (['BREAK_EFFECT', 'UNCONVERTIBLE_BREAK_EFFECT'] as const).map((stat) => ({ stat, value: options.converted!, target: 'team' as const }))
          : []),
        ...(options.gives ? [{ stat: 'BREAK_EFFECT' as const, value: options.gives(), target: 'team' as const }] : []),
      ],
    }),
  }),
})

const member = (key: string, kit: Kit, characterId: string, eidolon: number, extra: Partial<MemberSetup> = {}, baseSpd = 100): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1e9, def: 1000, baseSpd },
  kernel: { unit: { characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  equipment: { lightCone: noCone, sets: [] },
  ...extra,
})

interface Options {
  kit?: Kit
  eidolon?: number
  levels?: LevelView
  enemyCount?: number
  toughness?: number
  techniques?: boolean
  a?: AllyOptions
  /** Her Break Effect before buffs. */
  be?: number
  energyRegen?: number
  policy?: Parameters<typeof battleOf>[1]
  aSpd?: number
  watchmaker?: boolean
}

function setup(o: Options = {}) {
  const requests: DamageRequest[] = []
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      // Break Effect as a real kernel would add it up for whoever attacks.
      const buffs = (request.injectedBuffs ?? []).filter((b) => b.stat === 'BREAK_EFFECT').reduce((n, b) => n + b.value, 0)
      const dancer = request.attacker.characterConditionals?.backupDancer === true ? 0.3 : 0
      return fakeResult(
        { BASIC: hit, SKILL: hit, BREAK: [{ damage: 5000 }], ...(request.superBreak && { SUPER_BREAK: [{ damage: 3000 }] }) },
        { ...ZERO_STATS, BE: (o.be ?? 1) + buffs + dancer },
      )
    },
  }
  const code = (o.kit ?? TrailblazerHarmony).characterId
  const members = [
    member('tb', o.kit ?? TrailblazerHarmony, code, o.eidolon ?? 0, {
      ...(o.levels && { levels: o.levels }),
      stats: { maxHp: 1e9, def: 1000, baseSpd: 100, ...(o.energyRegen !== undefined && { energyRegen: o.energyRegen }) },
      ...(o.watchmaker && { equipment: { lightCone: noCone, sets: [{ module: WatchmakerMasterOfDreamMachinations, pieces: 4 as const }] } }),
    }),
    member('a', ally(o.a), 'a', 0, {}, o.aSpd),
  ]
  const battle = battleOf(members, o.policy ?? [], kernel, {
    enemyCount: o.enemyCount ?? 1,
    weaknesses: 'all',
    profile: { ...generic, toughness: o.toughness ?? 100_000 },
    start: { energy: 0, skillPoints: 3, techniques: o.techniques ?? false },
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const tb = battle.member('tb').instance
  const enemy = battle.primary
  const act = (who: string, what = 'basic') => battle.member(who).instance.actions[what]!.use()
  const skill = () => {
    battle.gainSkillPoints(1)
    act('tb', 'skill')
  }
  const ult = () => {
    battle.party.setEnergy('tb', 140)
    act('tb', 'ultimate')
  }
  const start = () => {
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  const state = (who = 'a') => tb.teammateState(battle.member(who), enemy)
  const own = () => tb.attackerState(enemy)
  const energy = () => battle.party.get('tb').energy
  const q = (name: string) => tb.quantities![name]!()
  const turn = (unit: string, serial: number, phase: 'turnStart' | 'turnEnd') =>
    battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, phase)
  const superBreaks = () => dealt.filter((d) => d.ability === 'SUPER_BREAK')
  const taken = (on = enemy) => battle.enemies.maxToughness(on) - battle.enemies.toughness(on)
  const breakEnemy = (on = enemy) => battle.enemies.reduceToughness(on, 1e9)
  return { battle, tb, enemy, requests, dealt, actions, act, skill, ult, start, state, own, energy, q, turn, superBreaks, taken, breakEnemy }
}

const injected = (list: InjectedBuff[] | undefined, stat: string) => (list ?? []).filter((x) => x.stat === stat).map((x) => x.value)

const levelsWith = (abilities: MemberLevels['abilities'], majorTraces = [true, true, true], eidolon = 0) => {
  const table = loadLevelTable('8005', 0)!
  const all = maxLevels(table, eidolon)
  return new LevelView(table, { ...all, abilities: { ...all.abilities, ...abilities }, majorTraces }, eidolon)
}

describe('the two ids', () => {
  it('are one kit under 8005 and 8006', () => {
    expect([TrailblazerHarmony.characterId, TrailblazerHarmonyStelle.characterId]).toEqual(['8005', '8006'])
    for (const kit of [TrailblazerHarmony, TrailblazerHarmonyStelle]) {
      expect([kit.path, kit.element, kit.maxEnergy]).toEqual(['Harmony', 'Imaginary', 140])
      const t = setup({ kit, enemyCount: 1 })
      t.skill()
      expect(t.dealt.reduce((n, d) => n + d.scaling, 0)).toBeCloseTo(2.5, 9)
    }
  })
})

describe('Basic ATK', () => {
  it('100% (110% at E5), 30 toughness, +20 energy, +1 Skill Point', () => {
    for (const [eidolon, scaling] of [[0, 1], [4, 1], [5, 1.1]] as const) {
      const t = setup({ eidolon, enemyCount: 3 })
      t.act('tb')
      expect(t.dealt.map((d) => d.scaling)).toEqual([scaling])
      expect(t.energy()).toBe(20)
      expect(t.battle.skillPoints).toBe(4)
      expect(t.taken()).toBe(30)
    }
  })

  it('a level below the maximum scales it (level 4 of 6: 80%)', () => {
    const t = setup({ levels: levelsWith({ basic: 4 }) })
    t.act('tb')
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.8, 9)
  })
})

describe('Skill', () => {
  it('50% (55% at E3) five times, 7 at E6: energy 6 per hit, 1 Skill Point', () => {
    for (const [eidolon, scaling, hits] of [[0, 0.5, 5], [3, 0.55, 5], [6, 0.55, 7]] as const) {
      const t = setup({ eidolon })
      t.act('tb', 'skill')
      expect(t.dealt.reduce((n, d) => n + d.scaling, 0)).toBeCloseTo(scaling * hits, 9)
      expect(t.energy()).toBe(6 * hits)
      expect(t.battle.skillPoints).toBe(eidolon >= 1 ? 3 : 2)
    }
  })

  it('the first hit takes 60 toughness (30 without B2), each bounce 15', () => {
    for (const [eidolon, levels, expected] of [
      [0, undefined, 60 + 4 * 15],
      [6, undefined, 60 + 6 * 15],
      [0, levelsWith({}, [true, false, true]), 30 + 4 * 15],
    ] as const) {
      const t = setup({ eidolon, ...(levels && { levels }) })
      t.act('tb', 'skill')
      expect(t.taken()).toBeCloseTo(expected, 9)
    }
  })

  it('bounces are random: 20 each on 3 enemies, on top of the 60 of the target', () => {
    const t = setup({ enemyCount: 3 })
    t.act('tb', 'skill')
    expect(t.battle.enemies.ids.map((id) => t.taken(id)).sort((a, b) => a - b)).toEqual([20, 20, 80])
  })

  it('needs a Skill Point, and a lower level scales it (level 8: 43.75%)', () => {
    const t = setup({ levels: levelsWith({ skill: 8 }) })
    t.act('tb', 'skill')
    expect(t.dealt[0]!.scaling).toBeCloseTo(0.4375 * 5, 9)
    t.battle.spendSkillPoints(t.battle.skillPoints)
    expect(t.tb.actions.skill!.canUse()).toBe(false)
  })

  it('E1: the first Skill returns a Skill Point, the second does not', () => {
    const t = setup({ eidolon: 1 })
    t.act('tb', 'skill')
    expect(t.battle.skillPoints).toBe(3)
    t.act('tb', 'skill')
    expect(t.battle.skillPoints).toBe(2)
  })
})

describe('Ultimate, Backup Dancer', () => {
  it('needs 140 energy, spends it and gives 5', () => {
    const t = setup()
    t.battle.party.setEnergy('tb', 139)
    expect(t.tb.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('tb', 140)
    expect(t.tb.actions.ultimate!.canUse()).toBe(true)
    t.act('tb', 'ultimate')
    expect(t.energy()).toBe(5)
  })

  it('is on for everyone only after the Ultimate, and Fribbels\' own Super Break and E4 slider stay off', () => {
    const t = setup()
    expect(t.state().characterConditionals).toEqual({ backupDancer: false, superBreakDmg: false, teammateBeValue: 0 })
    expect(t.own().characterConditionals).toMatchObject({ backupDancer: false, superBreakDmg: false, skillHitsOnTarget: 4 })
    t.ult()
    expect(t.state().characterConditionals).toEqual({ backupDancer: true, superBreakDmg: false, teammateBeValue: 0 })
    expect(t.own().characterConditionals).toMatchObject({ backupDancer: true, superBreakDmg: false })
    expect(setup({ eidolon: 6 }).own().characterConditionals!.skillHitsOnTarget).toBe(6)
  })

  it('lasts 3 turns, counted at the start of HER turns', () => {
    const t = setup()
    t.ult()
    expect(t.q('backup_dancer_turns_left')).toBe(3)
    for (const [serial, left] of [[1, 2], [2, 1]] as const) {
      t.turn('a', serial, 'turnStart')
      t.turn('a', serial, 'turnEnd')
      t.turn('tb', serial, 'turnEnd')
      t.turn('tb', serial, 'turnStart')
      expect(t.q('backup_dancer_turns_left')).toBe(left)
      expect(t.q('backup_dancer')).toBe(true)
    }
    t.turn('tb', 3, 'turnEnd')
    expect(t.q('backup_dancer')).toBe(true)
    t.turn('tb', 3, 'turnStart')
    expect(t.q('backup_dancer')).toBe(false)
    expect(t.state().characterConditionals!.backupDancer).toBe(false)
  })

  it('is put on every ally, so it counts as an Ultimate on an ally, and leaves them when hers ends', () => {
    const t = setup()
    const on = (unit: string) => t.battle.timeline.modifiers.has(unit, `${BACKUP_DANCER}:tb`)
    t.ult()
    expect([on('tb'), on('a')]).toEqual([true, true])
    for (const serial of [1, 2]) t.turn('a', serial, 'turnStart')
    for (const serial of [1, 2]) t.turn('tb', serial, 'turnStart')
    expect(on('a')).toBe(true)
    t.turn('tb', 3, 'turnStart')
    expect([on('tb'), on('a')]).toEqual([false, false])
  })

  it('gives her Watchmaker to the team', () => {
    const t = setup({ watchmaker: true })
    const set = () => t.battle.member('tb').equipmentInstances[1]!.teammateState!(t.battle.member('a'), t.enemy).teamRelicSet
    expect(set()).toBeUndefined()
    t.ult()
    expect(set()).toBe('Watchmaker, Master of Dream Machinations')
  })

  it('ends when she is downed', () => {
    const t = setup()
    t.ult()
    t.battle.party.takeDamage('tb', 1e12, t.enemy)
    expect(t.state().characterConditionals!.backupDancer).toBe(false)
  })

  it('corrects the Break Effect for a lower Ultimate level (level 8: -3.75%) only while it is up', () => {
    const t = setup({ levels: levelsWith({ ult: 8 }) })
    expect(injected(t.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([])
    t.ult()
    for (const list of [t.state().injectedBuffs, t.own().injectedBuffs]) {
      expect(injected(list, 'BREAK_EFFECT')).toEqual([expect.closeTo(-0.0375, 9)])
    }
    const full = setup()
    full.ult()
    expect(injected(full.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([])
  })
})

describe('Super Break DMG', () => {
  it('nothing without the Ultimate; then one instance per attack on a broken enemy, by the enemy count (B1)', () => {
    for (const [enemyCount, ratio] of [[1, 1.6], [2, 1.5], [3, 1.4], [4, 1.3], [5, 1.2]] as const) {
      const t = setup({ enemyCount })
      t.breakEnemy()
      t.act('a')
      expect(t.superBreaks()).toEqual([])
      t.ult()
      t.act('a')
      // 30 toughness is one unit of the kernel's price.
      expect(t.superBreaks().map((d) => d.damage)).toEqual([expect.closeTo(3000 * ratio, 6)])
      expect(t.superBreaks()[0]!.attacker).toBe('a')
    }
  })

  it('without B1 it is 100%, and her own attacks get it too', () => {
    const t = setup({ levels: levelsWith({}, [false, true, true]) })
    t.breakEnemy()
    t.ult()
    t.act('a')
    t.act('tb')
    expect(t.superBreaks().map((d) => [d.attacker, d.damage])).toEqual([['a', 3000], ['tb', 3000]])
  })

  it('a memosprite\'s attack converts, a battle event\'s does not', () => {
    const t = setup()
    t.breakEnemy()
    t.ult()
    t.battle.addMemosprite({ id: 'a.sprite', owner: 'a', name: 'sprite', maxHp: 1000, baseAggro: 1, takeTurn: () => {} })
    const attack = () => t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [single()] })
    t.battle.performAction('a.sprite', 'x', 'followUp', attack)
    expect(t.superBreaks()).toHaveLength(1)
    t.battle.addSummon({ id: 'a.event', owner: 'a', baseSpd: 100, takeTurn: () => {} })
    t.battle.performAction('a.event', 'x', 'followUp', attack)
    expect(t.superBreaks()).toHaveLength(1)
  })

  it('a battle event\'s action booked under its owner is left out too', () => {
    const t = setup({ policy: [...policyOf('a', []), ...policyOf('tb', [])], aSpd: 100 })
    let during = 0
    let before = 0
    t.breakEnemy()
    t.ult()
    t.battle.addSummon({
      id: 'a.event',
      owner: 'a',
      baseSpd: 100_000,
      gauge: 1,
      takeTurn: () => {
        before = t.superBreaks().length
        t.battle.performAction('a', 'x', 'followUp', () => t.battle.attack({ attacker: 'a', ability: 'BASIC', parts: [single()] }))
        during = t.superBreaks().length - before
        t.battle.removeSummon('a.event')
      },
    })
    let summonActions = 0
    t.battle.timeline.bus.on('actionUsed', (a) => void (a.summon !== undefined && summonActions++))
    t.battle.run()
    expect(summonActions).toBe(1)
    expect(during).toBe(0)
  })

  it('an attack that breaks: only the hits after the breaking one convert', () => {
    // 90 toughness: the Skill's 60 then 4 bounces of 15. The third hit breaks; two bounces (30 toughness) count.
    const t = setup({ toughness: 90 })
    t.ult()
    t.act('tb', 'skill')
    expect(t.superBreaks().map((d) => d.damage)).toEqual([expect.closeTo(3000 * 1.6, 6)])
  })
})

describe('Talent and trace B3', () => {
  it('an ally\'s Weakness Break gives her 10 energy (11 at E3), scaled by Energy Regeneration Rate', () => {
    for (const [eidolon, regen, energy] of [[0, 0, 10], [3, 0, 11], [0, 0.5, 15]] as const) {
      const t = setup({ eidolon, toughness: 30, energyRegen: regen })
      t.act('a')
      expect(t.energy()).toBeCloseTo(energy, 9)
    }
  })

  it('a lower Talent level gives less (level 8: 8.75)', () => {
    const t = setup({ toughness: 30, levels: levelsWith({ talent: 8 }) })
    t.act('a')
    expect(t.energy()).toBeCloseTo(8.75, 9)
  })

  it('B3 delays the broken enemy 30% more; not without it, nor when she is downed', () => {
    const delayed = (o: Options, down = false) => {
      const t = setup({ toughness: 30, ...o })
      if (down) t.battle.party.takeDamage('tb', 1e12, t.enemy)
      const before = t.battle.timeline.gauge(t.enemy)
      t.act('a')
      return (t.battle.timeline.gauge(t.enemy) - before) / 10_000
    }
    const base = delayed({ levels: levelsWith({}, [true, true, false]) })
    expect(delayed({}) - base).toBeCloseTo(0.3, 9)
    expect(delayed({}, true)).toBeCloseTo(base, 9)
  })
})

describe('E2', () => {
  it('raises her Energy Regeneration Rate by 25% for 3 turns, counted at the end of her turns', () => {
    const t = setup({ eidolon: 2, energyRegen: 0.1 })
    t.start()
    const regen = () => t.battle.party.get('tb').energyRegen
    expect(regen()).toBeCloseTo(0.35, 9)
    expect(t.own().characterConditionals!.e2EnergyRegenBuff).toBe(true)
    for (const serial of [1, 2]) {
      t.turn('tb', serial, 'turnStart')
      t.turn('tb', serial, 'turnEnd')
      expect(regen()).toBeCloseTo(0.35, 9)
    }
    t.turn('tb', 3, 'turnStart')
    expect(regen()).toBeCloseTo(0.35, 9)
    t.turn('tb', 3, 'turnEnd')
    expect(regen()).toBeCloseTo(0.1, 9)
    expect(t.battle.timeline.modifiers.get('tb', `${E2_REGEN}:tb`)).toBeUndefined()
    expect(t.own().characterConditionals!.e2EnergyRegenBuff).toBe(false)
  })

  it('nothing below E2', () => {
    const t = setup({ eidolon: 1 })
    t.start()
    expect(t.battle.party.get('tb').energyRegen).toBe(0)
  })
})

describe('E4', () => {
  const e4 = (t: ReturnType<typeof setup>, who = 'a') => injected(t.state(who).injectedBuffs, 'BREAK_EFFECT')

  it('teammates get 15% of her Break Effect, live, and it cannot be converted again', () => {
    const t = setup({ eidolon: 4, be: 2 })
    t.start()
    expect(e4(t)).toEqual([expect.closeTo(0.3, 9)])
    expect(injected(t.state().injectedBuffs, 'UNCONVERTIBLE_BREAK_EFFECT')).toEqual([expect.closeTo(0.3, 9)])
    // Her own state gives none to herself.
    expect(injected(t.own().injectedBuffs, 'BREAK_EFFECT')).toEqual([])
    t.ult()
    expect(e4(t)).toEqual([expect.closeTo(0.15 * 2.3, 9)])
    for (const serial of [1, 2, 3]) t.turn('tb', serial, 'turnStart')
    expect(e4(t)).toEqual([expect.closeTo(0.3, 9)])
  })

  it('is read again when an ally\'s action starts, when one ends, and when her modifiers change', () => {
    let given = 0
    const t = setup({ eidolon: 4, be: 2, a: { gives: () => given } })
    t.start()
    const expectE4 = (value: number) => expect(e4(t)).toEqual([expect.closeTo(value, 9)])
    expectE4(0.3)
    given = 1
    let during = 0
    t.battle.performAction('a', 'x', 'skill', () => {
      during = e4(t)[0]!
      given = 2
    })
    expect(during).toBeCloseTo(0.45, 9)
    expectE4(0.6)
    given = 3
    t.battle.timeline.modifiers.apply({ id: 'test', target: 'tb', source: 'a' })
    expectE4(0.75)
    given = 4
    t.battle.timeline.modifiers.remove('tb', 'test')
    expectE4(0.9)
  })

  it('leaves out Break Effect converted into hers by someone else', () => {
    const t = setup({ eidolon: 4, be: 2, a: { converted: 0.8 } })
    t.start()
    expect(e4(t)).toEqual([expect.closeTo(0.3, 9)])
  })

  it('none below E4, none while she is downed', () => {
    const low = setup({ eidolon: 3 })
    low.start()
    expect(e4(low)).toEqual([])
    const t = setup({ eidolon: 4 })
    t.start()
    // After E2 has run out, so that no modifier leaves her with the knockdown.
    for (const serial of [1, 2, 3]) t.turn('tb', serial, 'turnEnd')
    t.battle.party.takeDamage('tb', 1e12, t.enemy)
    expect(e4(t)).toEqual([])
  })
})

describe('Technique', () => {
  it('+30% Break Effect to everyone for 2 of their own turns, only with techniques', () => {
    const off = setup()
    off.start()
    expect(injected(off.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([])
    const t = setup({ techniques: true })
    t.start()
    expect(injected(t.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([0.3])
    expect(injected(t.own().injectedBuffs, 'BREAK_EFFECT')).toEqual([0.3])
    t.turn('a', 1, 'turnEnd')
    expect(injected(t.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([0.3])
    t.turn('a', 2, 'turnStart')
    expect(injected(t.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([0.3])
    t.turn('a', 2, 'turnEnd')
    expect(injected(t.state().injectedBuffs, 'BREAK_EFFECT')).toEqual([])
    expect(injected(t.own().injectedBuffs, 'BREAK_EFFECT')).toEqual([0.3])
    expect(t.battle.timeline.modifiers.get('tb', `${TECHNIQUE_BUFF}:tb`)).toBeDefined()
    expect(t.battle.timeline.modifiers.get('tb', `${BACKUP_DANCER}:tb`)).toBeUndefined()
  })
})
