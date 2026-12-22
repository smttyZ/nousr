import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { AttackSpec, MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import { COMPANION_MODES, HimekoNova, SEMAPHORE_MODIFIER } from './himekoNova'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Every hit is 1,000 damage per 100%, so damage / 1000 is the multiple. */
function fakeKernel() {
  const requests: DamageRequest[] = []
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, ULT: hit, UNIQUE: hit, BREAK: [{ damage: 0 }] })
    },
  }
  return { kernel, requests }
}

/** A made-up ally: Basic ATK hits every enemy (`aoe`) or the middle one; its Ultimate does nothing. */
const ally = (characterId: string, aoe = false, path: Path = 'Harmony'): Kit => ({
  characterId,
  path,
  element: 'Ice',
  maxEnergy: 100,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: aoe ? 'aoe' : 'single', scaling: 1, hit: 0 }] }),
          ),
      },
      ultimate: {
        kind: 'ultimate',
        canUse: () => true,
        use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const member = (key: string, kit: Kit, eidolon = 0, baseSpd = 100, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000_000, def: 1000, baseSpd },
  kernel: { unit: { characterId: kit.characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

interface Options {
  eidolon?: number
  allies?: MemberSetup[]
  enemyCount?: number
  techniques?: boolean
  policy?: Rule[]
  energy?: number
  himeko?: Partial<MemberSetup>
  cycles?: number
}

function setup(o: Options = {}) {
  const { kernel, requests } = fakeKernel()
  const battle = new Battle({
    members: [member('himeko', HimekoNova, o.eidolon ?? 0, 100, o.himeko), ...(o.allies ?? [])],
    policy: o.policy ?? [{ unit: 'himeko', use: 'basic', when: [] }],
    profile,
    enemyCount: o.enemyCount ?? 3,
    weaknesses: 'all',
    cycles: o.cycles ?? 1,
    start: { energy: o.energy ?? 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel,
  })
  const h = battle.member('himeko').instance
  const actions: EngineEvents['actionUsed'][] = []
  const attacks: AttackSpec[] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  battle.timeline.bus.on('attackResolved', (a) => attacks.push(a as AttackSpec))
  const q = (name: string) => h.quantities![name]!()
  const use = (name: string) => h.actions[name]!.use()
  const use_ = (unit: string, name: string) => battle.member(unit).instance.actions[name]!.use()
  const energy = (unit = 'himeko') => battle.party.get(unit).energy
  const state = () => h.attackerState('enemy2')
  return { battle, h, q, use, useBy: use_, actions, attacks, requests, energy, state }
}

/** The total damage of the actions so far by her, in multiples of her ATK (fake kernel: 1,000 per 100%). */
const multiple = (actions: EngineEvents['actionUsed'][]) => actions.reduce((a, x) => a + x.damage, 0) / 1000

/** [shape, scaling, hits, toughness] of every part. */
const shape = (attacks: AttackSpec[]) =>
  attacks.flatMap((a) => a.parts.map((p) => [p.shape, Number((p as { scaling: number }).scaling.toFixed(3)), p.shape === 'bounce' ? p.hits : 0, p.toughness ?? 0]))

const beam = ['aoe', 0.32, 0, 6]
const pulseAoe = ['aoe', 0.2, 0, 6]

describe('Basic ATK and Skill', () => {
  it('Basic: 100% (E3 110%), +20 energy, +1 SP, 30 toughness', () => {
    const t = setup()
    t.use('basic')
    expect(multiple(t.actions)).toBeCloseTo(1)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(shape(t.attacks)).toEqual([['single', 1, 0, 30]])
    const e3 = setup({ eidolon: 3 })
    e3.use('basic')
    expect(multiple(e3.actions)).toBeCloseTo(1.1)
  })

  it('Skill: -1 SP, +30 energy, refills the uses, starts the Semaphore for 3 turns, needs a Skill Point', () => {
    const t = setup({ eidolon: 2, allies: [member('a', ally('9000'))] })
    expect(t.q('assist_uses')).toBe(1)
    t.use('skill')
    expect(t.q('assist_uses')).toBe(2)
    expect(t.q('semaphore')).toBe(3)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(t.h.actions.skill!.canUse()).toBe(true)
    t.battle.spendSkillPoints(2)
    expect(t.h.actions.skill!.canUse()).toBe(false)
  })

  it('Semaphore counts down at the start of her turns: up on her next 2 turns, gone on the third', () => {
    const t = setup({ cycles: 4, policy: [{ unit: 'himeko', use: 'skill', when: [{ what: 'himeko.semaphore', max: 0 }, { what: 'team.skill_points', min: 3 }] }, { unit: 'himeko', use: 'basic', when: [] }] })
    const seen: number[] = []
    t.battle.timeline.bus.on('actionUsed', () => seen.push(t.q('semaphore') as number))
    t.battle.run()
    // Turn 1 Skill (3 left), turns 2 and 3 Basic (2, 1), turn 4: expired at its start, so the policy casts Skill again (3).
    expect(seen.slice(0, 4)).toEqual([3, 2, 1, 3])
  })

  it('the Semaphore is a switch for her and for teammates', () => {
    const t = setup({ allies: [member('a', ally('9000'))] })
    expect(t.state().characterConditionals!.navigatorsSemaphore).toBe(false)
    t.use('skill')
    expect(t.state().characterConditionals!.navigatorsSemaphore).toBe(true)
    expect(t.h.teammateState(t.battle.member('a'), 'enemy2').characterConditionals!.navigatorsSemaphore).toBe(true)
    t.battle.timeline.modifiers.remove('himeko', SEMAPHORE_MODIFIER)
    expect(t.state().characterConditionals!.navigatorsSemaphore).toBe(false)
  })

  it('turn start under the Semaphore recovers 1 use (E2: 2), capped', () => {
    const run = (eidolon: number) => {
      const t = setup({ eidolon, allies: [member('a', ally('9000'))] })
      t.use('skill')
      t.h.lends!.assist!.use('a')
      if (eidolon >= 2) t.h.lends!.assist!.use('a')
      expect(t.q('assist_uses')).toBe(0)
      t.battle.timeline.bus.emit('turnStart', { unit: 'himeko', serial: 99, index: 1, at: 0, cycle: 1 })
      return t.q('assist_uses')
    }
    expect(run(0)).toBe(1)
    expect(run(2)).toBe(2)
  })

  it('B1: 5 energy at her turn start only with the pool full', () => {
    const t = setup({ allies: [member('a', ally('9000'))] })
    const start = (unit = 'himeko') => t.battle.timeline.bus.emit('turnStart', { unit, serial: 99, index: 1, at: 0, cycle: 1 })
    start()
    expect(t.energy()).toBe(5)
    t.h.lends!.assist!.use('a') // +18, and the pool is now empty
    start()
    expect(t.energy()).toBe(23)
    start('a')
    expect(t.energy()).toBe(23)
  })

  it('B1 locked: no energy at her turn start with the pool full', () => {
    const table = loadLevelTable('1510', 0)!
    const levels = { ...maxLevels(table, 0), majorTraces: [false, true, true] }
    const t = setup({ himeko: { levels: new LevelView(table, levels, 0) } })
    t.battle.timeline.bus.emit('turnStart', { unit: 'himeko', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.q('assist_uses')).toBe(1)
    expect(t.energy()).toBe(0)
  })
})

describe('her Assist Skill', () => {
  it('200% AoE + 4 x 32% random, 30 / 15 toughness, +18 energy, no Skill Point, a Skill action, no use spent with B1', () => {
    const t = setup()
    t.use('assist')
    expect(shape(t.attacks)).toEqual([['aoe', 2, 0, 30], ['bounce', 0.32, 4, 15]])
    // 2.00 on each of 3 enemies + 4 x 0.32.
    expect(multiple(t.actions)).toBeCloseTo(7.28)
    expect(t.actions[0]!.kind).toBe('skill')
    expect(t.actions[0]!.action).toBe('assist')
    expect(t.energy()).toBe(18)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.q('assist_uses')).toBe(1)
    expect(t.requests.at(-1)!.attacker.characterConditionals!.selfUseAssistSkill).toBe(true)
  })

  it('E1: a 5th bounce; E5: 220% and 34.8%', () => {
    const t = setup({ eidolon: 1 })
    t.use('assist')
    expect(shape(t.attacks)).toEqual([['aoe', 2, 0, 30], ['bounce', 0.32, 5, 15]])
    const e5 = setup({ eidolon: 5 })
    e5.use('assist')
    expect(shape(e5.attacks)).toEqual([['aoe', 2.2, 0, 30], ['bounce', 0.348, 5, 15]])
  })

  it('without B1 it spends a use and needs one', () => {
    const table = loadLevelTable('1510', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [false, true, true]
    const t = setup({ himeko: { levels: new LevelView(table, levels, 0) } })
    t.use('assist')
    expect(t.q('assist_uses')).toBe(0)
    expect(t.h.actions.assist!.canUse()).toBe(false)
    expect(() => t.use('assist')).toThrow(/no Assist Skill use/)
  })

  it('the Talent buffs and weakness-ignoring start with the first Assist Skill, that one included, and stay', () => {
    const t = setup()
    t.use('basic')
    expect(t.state().characterConditionals!.assistSkillBuff).toBe(false)
    expect((t.attacks[0]!.parts[0] as { ignoresWeakness?: boolean }).ignoresWeakness).toBe(false)
    t.use('assist')
    expect(t.requests.at(-1)!.attacker.characterConditionals!.assistSkillBuff).toBe(true)
    expect(t.attacks[1]!.parts.every((p) => p.ignoresWeakness === true)).toBe(true)
    t.use('basic')
    expect(t.requests.at(-1)!.attacker.characterConditionals!.assistSkillBuff).toBe(true)
    expect((t.attacks[2]!.parts[0] as { ignoresWeakness?: boolean }).ignoresWeakness).toBe(true)
  })
})

describe('Ultimate', () => {
  const ult = (t: ReturnType<typeof setup>) => {
    t.battle.party.setEnergy('himeko', 150)
    t.use('ultimate')
  }

  it('needs 150 energy, spends it and gives 5', () => {
    const t = setup()
    expect(t.h.actions.ultimate!.canUse()).toBe(false)
    t.battle.party.setEnergy('himeko', 149)
    expect(t.h.actions.ultimate!.canUse()).toBe(false)
    ult(t)
    expect(t.energy()).toBe(5)
  })

  it('Pulse, 3 Beams, Pulse, 3 Beams, Pulse, Final Hit: 3 Source Energy each, 30% + 30% per random instance', () => {
    const t = setup()
    ult(t)
    const pulse = [pulseAoe, ['bounce', 0.6, 3, 6]]
    expect(shape(t.attacks)).toEqual([...pulse, beam, beam, beam, ...pulse, beam, beam, beam, ...pulse, ['bounce', 0.8, 3, 12]])
    // Single target: 6 x 32% + 3 x (20% + 3 x 60%) + 3 x 80% = 10.32 (Fribbels' 1,032%).
    const single = setup({ enemyCount: 1 })
    ult(single)
    expect(multiple(single.actions)).toBeCloseTo(10.32)
    expect(single.attacks.reduce((a, x) => a + x.parts.reduce((b, p) => b + p.toughness! * (p.shape === 'bounce' ? p.hits : 1), 0), 0)).toBe(144)
    expect(t.q('source_energy')).toBe(0)
  })

  it('E3: 35.2%, 22%, 33% + 30%, 88%', () => {
    const t = setup({ eidolon: 3, enemyCount: 1 })
    ult(t)
    // 6 x 0.352 + 3 x (0.22 + 3 x 0.63) + 3 x 0.88 = 2.112 + 6.33 + 2.64
    expect(multiple(t.actions)).toBeCloseTo(11.082)
  })

  it('without B3: no Source Energy to start and no 30%: Beam x3, Pulse, Beam x3, Pulse', () => {
    const table = loadLevelTable('1510', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const t = setup({ himeko: { levels: new LevelView(table, levels, 0) } })
    ult(t)
    const pulse = [pulseAoe, ['bounce', 0.3, 3, 6]]
    expect(shape(t.attacks)).toEqual([beam, beam, beam, ...pulse, beam, beam, beam, ...pulse, ['bounce', 0.8, 3, 12]])
  })

  it('E6: cap 6, +2 per Beam, the extra 160% only at 6 stored, the 30% from 3', () => {
    const t = setup({ eidolon: 6 })
    ult(t)
    // Start 3: two Beams to 6 (5, then capped), Pulse(6); three Beams to 6, Pulse(6); one Beam, auto Pulse(2).
    const big = [['aoe', 0.22, 0, 6], ['bounce', 0.63, 6, 6], ['aoe', 1.6, 0, 0]]
    const b = ['aoe', 0.352, 0, 6]
    expect(shape(t.attacks)).toEqual([b, b, ...big, b, b, b, ...big, b, ['aoe', 0.22, 0, 6], ['bounce', 0.33, 2, 6], ['bounce', 0.88, 3, 12]])
  })

  it('E6: each Assist Skill stores 1 Source Energy, which the next Ultimate uses', () => {
    const t = setup({ eidolon: 6 })
    t.use('assist')
    t.use('assist')
    t.use('assist')
    expect(t.q('source_energy')).toBe(3)
    t.attacks.length = 0
    ult(t)
    // 3 stored + 3 = 6: the Pulse comes first.
    expect(shape(t.attacks).slice(0, 3)).toEqual([['aoe', 0.22, 0, 6], ['bounce', 0.63, 6, 6], ['aoe', 1.6, 0, 0]])
  })

  it('ignores weakness only once the Talent is active', () => {
    const t = setup()
    ult(t)
    expect(t.attacks.every((a) => a.parts.every((p) => p.ignoresWeakness === false))).toBe(true)
    t.use('assist')
    t.attacks.length = 0
    ult(t)
    expect(t.attacks.every((a) => a.parts.every((p) => p.ignoresWeakness === true))).toBe(true)
  })
})

describe('Technique', () => {
  it('a free Skill at battle start: Semaphore, 30 energy, no Skill Point; off without techniques', () => {
    const t = setup({ techniques: true })
    t.h.onBattleStart!({ techniques: true })
    expect(t.q('semaphore')).toBe(3)
    expect(t.energy()).toBe(30)
    expect(t.battle.skillPoints).toBe(3)
    expect(t.actions[0]!.kind).toBe('skill')
    const off = setup()
    off.h.onBattleStart!({ techniques: false })
    expect(off.q('semaphore')).toBe(0)
    expect(off.actions).toHaveLength(0)
  })
})

describe('allies using the Assist Skill', () => {
  const team = (eidolon = 0, o: Options = {}) =>
    setup({ eidolon, allies: [member('dh', ally('1414')), member('welt', ally('1004', true)), member('other', ally('9000'))], ...o })

  it('ally multiples (160% + 3 x 24%), spends a use, gives the ally 4 energy and her 18', () => {
    const t = team()
    t.h.lends!.assist!.use('other')
    expect(shape(t.attacks)).toEqual([['aoe', 1.6, 0, 30], ['bounce', 0.24, 3, 15]])
    expect(multiple(t.actions)).toBeCloseTo(5.52)
    expect(t.actions[0]!.actor).toBe('himeko')
    expect(t.requests.at(-1)!.attacker.characterConditionals!.selfUseAssistSkill).toBe(false)
    expect(t.q('assist_uses')).toBe(0)
    expect(t.energy('other')).toBe(4)
    expect(t.energy()).toBe(18)
    expect(() => t.h.lends!.assist!.use('other')).toThrow(/no use left/)
    expect(() => t.h.lends!.assist!.use('himeko')).toThrow(/lent to allies/)
  })

  it('Dan Heng gives Verdict, Welt Decimation, a non-companion keeps the mode; the grant prices the Assist itself', () => {
    expect(COMPANION_MODES.get('1510')).toBeUndefined()
    const t = team(2)
    t.use('skill')
    t.h.lends!.assist!.use('dh')
    expect([t.q('verdict'), t.q('decimation')]).toEqual([true, false])
    expect(t.requests.at(-1)!.attacker.characterConditionals!.companionVerdict).toBe(true)
    t.h.lends!.assist!.use('other')
    expect(t.q('verdict')).toBe(true)
    t.use('skill')
    t.h.lends!.assist!.use('welt')
    expect([t.q('verdict'), t.q('decimation')]).toEqual([false, true])
    expect(t.requests.at(-1)!.attacker.characterConditionals).toMatchObject({ companionVerdict: false, companionDecimation: true })
    expect(t.h.teammateState(t.battle.member('dh'), 'enemy2').characterConditionals!.companionDecimation).toBe(true)
  })

  it('Verdict: a free Assist after 2 teammate Ultimates (E1: 1), at her multiples, at no use', () => {
    const t = team()
    t.h.lends!.assist!.use('dh')
    t.actions.length = 0
    t.attacks.length = 0
    t.useBy('other', 'ultimate')
    expect(t.attacks).toHaveLength(0)
    t.useBy('other', 'ultimate')
    expect(shape(t.attacks)).toEqual([['aoe', 2, 0, 30], ['bounce', 0.32, 4, 15]])
    expect(t.q('free_assists_used')).toBe(1)
    expect(t.q('assist_uses')).toBe(0)
    const e1 = team(1)
    e1.h.lends!.assist!.use('dh')
    e1.attacks.length = 0
    e1.useBy('other', 'ultimate')
    expect(e1.attacks).toHaveLength(1)
  })

  it('at most 2 free launches (E1: 3) until she uses her Ultimate', () => {
    const count = (eidolon: number, ults: number) => {
      const t = team(eidolon)
      t.h.lends!.assist!.use('dh')
      for (let i = 0; i < ults; i++) t.useBy('other', 'ultimate')
      return t
    }
    expect(count(0, 10).q('free_assists_used')).toBe(2)
    expect(count(1, 10).q('free_assists_used')).toBe(3)
    const t = count(0, 10)
    t.battle.party.setEnergy('himeko', 150)
    t.use('ultimate')
    // The count resets; the counter was held at 2 while no launch was left, so her Ultimate's own end fires it (1 of 2).
    expect(t.q('free_assists_used')).toBe(1)
  })

  it('Decimation: 9 enemy targets hit (E1: 6) launch a free Assist that grants no Charge', () => {
    const t = team()
    t.h.lends!.assist!.use('welt')
    // The granting Assist itself hits 3 enemies.
    expect(t.q('charge')).toBeCloseTo(3)
    t.useBy('welt', 'basic')
    expect(t.q('charge')).toBeCloseTo(6)
    t.attacks.length = 0
    t.useBy('welt', 'basic')
    expect(t.q('free_assists_used')).toBe(1)
    expect(t.attacks).toHaveLength(2)
    expect(t.q('charge')).toBe(0)
    t.useBy('dh', 'basic')
    expect(t.q('charge')).toBeCloseTo(1)
    const e1 = team(1)
    e1.h.lends!.assist!.use('welt')
    e1.useBy('welt', 'basic')
    expect(e1.q('free_assists_used')).toBe(1)
  })

  it('the Verdict count is kept across a mode change', () => {
    const t = team()
    t.h.lends!.assist!.use('dh')
    t.useBy('other', 'ultimate')
    t.use('skill')
    t.h.lends!.assist!.use('welt')
    // In Decimation an Ultimate is not counted.
    t.useBy('other', 'ultimate')
    expect(t.q('verdict_ultimates')).toBe(1)
  })

  it('B2: a companion gets 1 extra turn (a non-companion only at E2), and none from the Assist in it', () => {
    const extras = (eidolon: number, who: string) => {
      const t = team(eidolon)
      t.h.lends!.assist!.use(who)
      return [...t.battle.timeline.pendingExtraTurns()]
    }
    expect(extras(0, 'dh')).toEqual(['dh'])
    expect(extras(0, 'other')).toEqual([])
    expect(extras(2, 'other')).toEqual(['other'])
    const t = team(2)
    t.use('skill')
    t.h.lends!.assist!.use('dh')
    t.battle.timeline.bus.emit('turnStart', { unit: 'dh', serial: 50, index: 1, at: 0, cycle: 1, extra: true })
    t.h.lends!.assist!.use('dh')
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['dh'])
    t.battle.timeline.bus.emit('turnEnd', { unit: 'dh', serial: 50, index: 1, at: 0, cycle: 1, extra: true })
    t.use('skill')
    t.h.lends!.assist!.use('dh')
    expect(t.battle.timeline.pendingExtraTurns()).toEqual(['dh', 'dh'])
  })
})

describe('ability levels (K15a)', () => {
  it('scales her multiples and injects the difference of the buffs', () => {
    const table = loadLevelTable('1510', 0)!
    const levels = maxLevels(table, 0)
    Object.assign(levels.abilities, { basic: 1, skill: 1, talent: 1, ult: 1 })
    const t = setup({ himeko: { levels: new LevelView(table, levels, 0) }, allies: [member('a', ally('1414'))] })
    t.use('basic')
    expect(multiple(t.actions)).toBeCloseTo(0.5)
    t.attacks.length = 0
    t.use('assist')
    expect(shape(t.attacks)).toEqual([['aoe', 1, 0, 30], ['bounce', 0.18, 4, 15]])
    t.use('skill')
    t.h.lends!.assist!.use('a')
    const own = t.state().injectedBuffs!.map((b) => [b.stat, Number(b.value.toFixed(3)), b.damageType ?? ''])
    expect(own).toEqual([
      ['DMG_PERCENT', -0.1, ''],
      ['CRIT_DMG', -0.4, ''],
      ['RES_PEN', -0.1, ''],
      ['DMG_PERCENT', -0.5, ''],
      ['DMG_PERCENT', -0.5, 'ULT'],
    ])
    expect(t.h.teammateState(t.battle.member('a'), 'enemy2').injectedBuffs!.map((b) => b.stat)).toEqual(['DMG_PERCENT'])
  })

  it('at maximum levels nothing is injected', () => {
    const t = setup()
    t.use('skill')
    t.use('assist')
    expect(t.state().injectedBuffs).toEqual([])
  })
})

describe('eidolons and teammate state', () => {
  it('E4: the team gets the RES PEN switch; the level difference is injected only from E4', () => {
    const table = loadLevelTable('1510', 0)!
    const levels = maxLevels(table, 4)
    levels.abilities.talent = 1
    const inject = (eidolon: number) => {
      const t = setup({ eidolon, himeko: { levels: new LevelView(table, levels, eidolon) }, allies: [member('a', ally('9000'))] })
      t.use('assist')
      return t.h.teammateState(t.battle.member('a'), 'enemy2').injectedBuffs!.map((b) => b.stat)
    }
    expect(inject(0)).toEqual([])
    expect(inject(4)).toEqual(['RES_PEN'])
  })

  it('a second Ultimate starts again from empty Source Energy', () => {
    const t = setup({ enemyCount: 1 })
    for (let i = 0; i < 2; i++) {
      t.battle.party.setEnergy('himeko', 150)
      t.use('ultimate')
    }
    expect(multiple(t.actions)).toBeCloseTo(20.64)
  })
})

describe('downed', () => {
  it('gives teammates nothing', () => {
    const t = setup({ allies: [member('a', ally('9000'))] })
    t.use('skill')
    t.use('assist')
    t.battle.party.takeDamage('himeko', 1e12, 'enemy1')
    expect(t.h.teammateState(t.battle.member('a'), 'enemy2').characterConditionals).toMatchObject({ navigatorsSemaphore: false, assistSkillBuff: false })
  })
})

describe('the Assist Skill lent to teammates, from a policy', () => {
  it('is used on their turn in place of their own action while a use is left', () => {
    const t = setup({
      allies: [member('dh', ally('1213'), 0, 100)],
      policy: [
        { unit: 'himeko', use: 'skill', when: [{ what: 'himeko.assist_uses', max: 0 }] },
        { unit: 'himeko', use: 'basic', when: [] },
        { unit: 'dh', use: 'himeko.assist', when: [] },
        { unit: 'dh', use: 'basic', when: [] },
      ],
      cycles: 1,
    })
    t.battle.run()
    const log = t.actions.map((a) => `${a.actor}.${a.action}`)
    // One use at the start: his first turn takes it, and with B2 the extra turn it gives him finds none left.
    expect(log.slice(0, 3)).toEqual(['himeko.basic', 'himeko.assist', 'dh.basic'])
    expect(t.q('verdict')).toBe(true)
  })

  it('a rule for an action nobody has is refused, and the message names the lent one', () => {
    const run = (use: string, unit = 'dh') => () => setup({
      allies: [member('dh', ally('1213'))],
      policy: [{ unit: 'himeko', use: 'basic', when: [] }, { unit, use, when: [] }],
    })
    expect(run('assist')).toThrow(/dh has no action "assist" \(it has: basic, ultimate, himeko\.assist\)/)
    expect(run('himeko.beam')).toThrow(/no action/)
    // Her own is called `assist`, not by her key.
    expect(run('himeko.assist', 'himeko')).toThrow(/no action/)
  })

  it('cannot be used while she is off the field', () => {
    const t = setup({
      allies: [member('dh', ally('1213'), 0, 100)],
      policy: [{ unit: 'himeko', use: 'basic', when: [] }, { unit: 'dh', use: 'himeko.assist', when: [] }, { unit: 'dh', use: 'basic', when: [] }],
    })
    t.battle.party.setDeparted('himeko', true)
    t.battle.timeline.suspend('himeko')
    t.battle.run()
    expect(t.actions.every((a) => a.action === 'basic')).toBe(true)
  })
})
