import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'
import { E1_SPD_MODIFIER, expectedHits, March7thHunt, march7thHuntScalings, SHIFU_SPD, TRACE_BUFF } from './march7thHunt'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** An ally of one Path with a Basic ATK of 100%, a Skill and an Ultimate that hit nothing, and a self-triggered attack. */
function ally(key: string, path: Path, element: Kit['element'] = 'Lightning', technique?: boolean): MemberSetup {
  const kit: Kit = {
    characterId: key,
    path,
    element,
    maxEnergy: 0,
    create: (battle, self) => {
      const attack = (name: string, kind: 'basic' | 'trigger') =>
        battle.performAction(self.key, name, kind, () =>
          battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
        )
      return {
        actions: {
          basic: { kind: 'basic', canUse: () => true, use: () => attack('basic', 'basic') },
          skill: { kind: 'skill', canUse: () => true, use: () => battle.performAction(self.key, 'skill', 'skill', () => {}) },
          ultimate: { kind: 'ultimate', canUse: () => true, use: () => battle.performAction(self.key, 'ultimate', 'ultimate', () => {}) },
          // Attacks as a self-triggered effect: the action kind is 'trigger', whatever the button says.
          trigger: { kind: 'basic', canUse: () => true, use: () => attack('trigger', 'trigger') },
        },
        attackerState: () => ({}),
        teammateState: () => ({}),
      }
    },
  }
  return {
    key,
    kit,
    eidolon: 0,
    affinitiveEidolon: false,
    ...(technique !== undefined && { technique }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: 'x', eidolon: 0, superimposition: 1 }, build: noBuild },
  }
}

function makeKernel(requests: DamageRequest[] = []): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      return fakeResult({
        BASIC: [{ damage: 1000, scaling: 1 }],
        ULT: [{ damage: 1000, scaling: 1 }],
        FUA: [{ damage: 1000, scaling: 1 }],
        ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 500 * h.multiple, scaling: h.multiple })) }),
      })
    },
  }
}

const march = (eidolon = 0, technique?: boolean): MemberSetup => ({
  key: 'march',
  kit: March7thHunt,
  eidolon,
  affinitiveEidolon: false,
  ...(technique !== undefined && { technique }),
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: '1224', lightConeId: '24001', eidolon, superimposition: 5 }, build: noBuild },
})

const policy: Rule[] = ['march', 'dps', 'sup'].map((unit) => ({ unit, use: 'basic', when: [] }))

interface Options extends Partial<BattleSetup> {
  eidolon?: number
  /** The Path of the ally "dps". */
  path?: Path
  element?: Kit['element']
}

function setup({ eidolon = 0, path = 'Destruction', element = 'Lightning', ...rest }: Options = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members: [march(eidolon), ally('dps', path, element), ally('sup', 'Harmony')],
    policy,
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 5, techniques: false },
    kernel: makeKernel(requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const instance = battle.member('march').instance
  const act = instance.actions
  const read = (name: string) => instance.quantities![name]!()
  const dps = (name: string) => battle.member('dps').instance.actions[name]!.use()
  const state = () => instance.attackerState(battle.primary)
  const taken = () => dealt.splice(0).map((d) => ({ by: d.attacker, ability: d.ability, damage: Math.round(d.damage * 1000) / 1000 }))
  /** Gives Charge by Shifu's (unattacking) Ultimate. */
  const charge = (n: number) => {
    for (let i = 0; i < n; i++) dps('ultimate')
  }
  const toughness = () => battle.enemies.toughness(battle.primary)
  return { battle, dealt, actions, requests, act, read, dps, state, taken, charge, toughness, instance }
}

describe('March 7th: ability numbers from the kit text', () => {
  it('multiples by eidolon: E3 raises Skill and Basic ATK, E5 the Ultimate and Talent', () => {
    expect(march7thHuntScalings(0)).toEqual({ basic: 1, enhanced: 0.8, additional: 0.2, skillSpd: 0.1, ult: 2.4, talentDmg: 0.8 })
    expect(march7thHuntScalings(2).enhanced).toBe(0.8)
    expect(march7thHuntScalings(3)).toEqual({ basic: 1.1, enhanced: 0.88, additional: 0.22, skillSpd: 0.108, ult: 2.4, talentDmg: 0.8 })
    expect(march7thHuntScalings(5)).toMatchObject({ ult: 2.592, talentDmg: 0.88 })
  })

  it('the expected number of hits: 3 + p + p^2 + p^3, p 0.6; after the Ultimate 5 and p 0.8', () => {
    expect(expectedHits(false)).toBeCloseTo(3 + 0.6 + 0.36 + 0.216, 12)
    expect(expectedHits(true)).toBeCloseTo(5 + 0.8 + 0.64 + 0.512, 12)
  })

  it('Basic ATK: +20 energy, +1 SP, +1 Charge, 100%, 30 toughness', () => {
    const { battle, act, read, taken, toughness } = setup({ start: { energy: 0, skillPoints: 2, techniques: false } })
    const charge = read('charge') as number
    act.basic!.use()
    expect(battle.skillPoints).toBe(3)
    expect(battle.party.get('march').energy).toBe(20)
    expect(read('charge')).toBe(charge + 1)
    expect(taken()).toEqual([{ by: 'march', ability: 'BASIC', damage: 1000 }])
    expect(toughness()).toBeCloseTo(profile.toughness - 30, 9)
  })

  it('Ultimate: 110 energy, +5, 240% on one enemy, 90 toughness; refused below 110', () => {
    const { battle, act, read, taken, toughness } = setup()
    battle.party.setEnergy('march', 109)
    expect(act.ultimate!.canUse()).toBe(false)
    expect(() => act.ultimate!.use()).toThrow(/110 energy/)
    battle.party.setEnergy('march', 110)
    act.ultimate!.use()
    expect(battle.party.get('march').energy).toBe(5)
    expect(taken()).toEqual([{ by: 'march', ability: 'ULT', damage: 2400 }])
    expect(toughness()).toBeCloseTo(profile.toughness - 90, 9)
    expect(read('ultimate_buff')).toBe(true)
  })
})

describe('March 7th: Shifu', () => {
  it('Skill: 1 SP, +30 energy, +10% SPD on the target; only an ally other than herself', () => {
    const { battle, act, read } = setup()
    expect(() => act.skill!.use()).toThrow(/needs a target/)
    expect(() => act.skill!.use('march')).toThrow(/not another ally/)
    expect(() => act.skill!.use('enemy1')).toThrow(/not another ally/)
    act.skill!.use('dps')
    expect(battle.skillPoints).toBe(4)
    expect(battle.party.get('march').energy).toBe(30)
    expect(read('has_shifu')).toBe(true)
    expect(battle.timeline.spd('dps')).toBeCloseTo(110, 9)
    expect(battle.timeline.spd('march')).toBeCloseTo(100, 9)
  })

  it('only the latest target is Shifu', () => {
    const { battle, act } = setup()
    act.skill!.use('dps')
    act.skill!.use('sup')
    expect(battle.timeline.modifiers.has('dps', SHIFU_SPD)).toBe(false)
    expect(battle.timeline.modifiers.has('sup', SHIFU_SPD)).toBe(true)
  })

  it('E1: she has +10% SPD while Shifu is on the field', () => {
    const { battle, act } = setup({ eidolon: 1 })
    expect(battle.timeline.spd('march')).toBeCloseTo(100, 9)
    act.skill!.use('dps')
    expect(battle.timeline.spd('march')).toBeCloseTo(110, 9)
    expect(battle.timeline.modifiers.has('march', E1_SPD_MODIFIER)).toBe(true)
  })

  it('the teammate switches are for Shifu only, and the trace buff stays on a former Shifu', () => {
    const { battle, act, instance, charge } = setup()
    act.skill!.use('dps')
    const of = (key: string) => instance.teammateState(battle.member(key), battle.primary)
    expect(of('dps').characterConditionals).toEqual({ masterBuff: true, masterCdBeBuffs: false })
    expect(of('sup').characterConditionals).toEqual({ masterBuff: false, masterCdBeBuffs: false })
    charge(7)
    act.basic!.use()
    expect(of('dps').characterConditionals).toEqual({ masterBuff: true, masterCdBeBuffs: true })
    expect(of('dps').injectedBuffs ?? []).toEqual([])
    act.skill!.use('sup')
    expect(of('dps').characterConditionals).toEqual({ masterBuff: false, masterCdBeBuffs: false })
    expect(of('dps').injectedBuffs!.map((b) => [b.stat, b.value])).toEqual([['CRIT_DMG', 0.6], ['BREAK_EFFECT', 0.36]])
    expect(of('sup').characterConditionals).toEqual({ masterBuff: true, masterCdBeBuffs: false })
  })

  it('Additional DMG: a damage-path Shifu adds 20% per hit in her Type, without extra toughness', () => {
    const { act, taken, state, toughness } = setup({ element: 'Fire' })
    act.skill!.use('dps')
    expect(state().extraHits).toEqual([
      { id: 'march.shifu_additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1, element: 'Fire' },
    ])
    act.basic!.use()
    expect(taken()).toEqual([
      { by: 'march', ability: 'EXTRA', damage: 100 },
      { by: 'march', ability: 'BASIC', damage: 1000 },
    ])
    expect(toughness()).toBeCloseTo(profile.toughness - 30, 9)
  })

  it.each(['Harmony', 'Nihility', 'Preservation', 'Abundance'] as const)('a %s Shifu doubles the toughness instead', (path) => {
    const { act, taken, toughness } = setup({ path })
    act.skill!.use('dps')
    act.basic!.use()
    expect(taken()).toEqual([{ by: 'march', ability: 'BASIC', damage: 1000 }])
    expect(toughness()).toBeCloseTo(profile.toughness - 60, 9)
  })

  it.each(['Erudition', 'Destruction', 'Hunt', 'Remembrance', 'Elation'] as const)('a %s Shifu gives Additional DMG', (path) => {
    const { act, taken } = setup({ path })
    act.skill!.use('dps')
    act.basic!.use()
    expect(taken().map((d) => d.ability)).toEqual(['EXTRA', 'BASIC'])
  })

  it('the Ultimate gives neither', () => {
    const { battle, act, taken, toughness } = setup({ path: 'Harmony' })
    act.skill!.use('dps')
    battle.party.setEnergy('march', 110)
    act.ultimate!.use()
    expect(taken()).toHaveLength(1)
    expect(toughness()).toBeCloseTo(profile.toughness - 90, 9)
  })

  it('Trace 2: enemies weak to Shifu\'s Type lose toughness to her, without an Imaginary weakness', () => {
    const lightning = setup({ weaknesses: ['Lightning'] })
    lightning.act.basic!.use()
    expect(lightning.toughness()).toBe(profile.toughness)
    lightning.act.skill!.use('dps')
    lightning.act.basic!.use()
    expect(lightning.toughness()).toBeCloseTo(profile.toughness - 30, 9)
    const other = setup({ weaknesses: ['Fire'] })
    other.act.skill!.use('dps')
    other.act.basic!.use()
    expect(other.toughness()).toBe(profile.toughness)
  })
})

describe('March 7th: Charge and the Enhanced Basic ATK', () => {
  it('Shifu\'s attacks and Ultimate give 1 Charge; her Skill without an attack, a trigger and others give none', () => {
    const { battle, act, read, dps } = setup()
    act.skill!.use('dps')
    expect(read('charge')).toBe(0)
    dps('basic')
    expect(read('charge')).toBe(1)
    dps('ultimate')
    expect(read('charge')).toBe(2)
    dps('skill')
    dps('trigger')
    battle.member('sup').instance.actions.basic!.use()
    expect(read('charge')).toBe(2)
  })

  it('at 7 she takes action at once, Basic ATK is Enhanced, no Skill; 10 is the cap', () => {
    const { battle, act, read, charge } = setup()
    act.skill!.use('dps')
    charge(6)
    expect(battle.timeline.gauge('march')).toBeGreaterThan(0)
    expect(read('enhanced')).toBe(false)
    charge(1)
    expect(battle.timeline.gauge('march')).toBe(0)
    expect(read('enhanced')).toBe(true)
    expect(act.skill!.canUse()).toBe(false)
    expect(() => act.skill!.use('dps')).toThrow(/no Skill/)
    charge(5)
    expect(read('charge')).toBe(10)
  })

  it('Enhanced Basic ATK: 4.176 hits of 80%, +30 energy, no SP, 15 toughness per hit, consumes 7 Charge', () => {
    const { battle, act, read, charge, taken, toughness } = setup()
    act.skill!.use('dps')
    charge(9)
    const sp = battle.skillPoints
    const energy = battle.party.get('march').energy
    act.basic!.use()
    expect(taken()).toEqual([
      { by: 'march', ability: 'EXTRA', damage: Math.round(500 * 0.2 * 4.176 * 1000) / 1000 },
      { by: 'march', ability: 'BASIC', damage: Math.round(800 * 4.176 * 1000) / 1000 },
    ])
    expect(toughness()).toBeCloseTo(profile.toughness - 15 * 4.176, 9)
    expect(battle.skillPoints).toBe(sp)
    expect(battle.party.get('march').energy).toBe(energy + 30)
    expect(read('charge')).toBe(2)
    expect(read('enhanced')).toBe(false)
  })

  it('after the Ultimate: 6.952 hits, once', () => {
    const { battle, act, read, charge, taken } = setup()
    act.skill!.use('dps')
    battle.party.setEnergy('march', 110)
    act.ultimate!.use()
    taken()
    charge(7)
    act.basic!.use()
    expect(taken()[1]).toEqual({ by: 'march', ability: 'BASIC', damage: Math.round(800 * 6.952 * 1000) / 1000 })
    expect(read('ultimate_buff')).toBe(false)
    charge(7)
    act.basic!.use()
    expect(taken()[1]!.damage).toBeCloseTo(800 * 4.176, 6)
  })

  it('the Talent DMG boost is injected while enhanced, and Fribbels\' own switch is off', () => {
    const { act, state, charge } = setup()
    act.skill!.use('dps')
    expect(state().injectedBuffs ?? []).toEqual([])
    charge(7)
    expect(state().injectedBuffs!.map((b) => [b.stat, b.value])).toEqual([['DMG_PERCENT', 0.8]])
    expect(state().characterConditionals).toMatchObject({ talentDmgBuff: false, basicAttackHits: 3, enhancedBasic: false })
  })

  it('E6: the CRIT DMG switch is on for the Enhanced Basic ATK after an Ultimate only', () => {
    for (const [eidolon, ultimate, want] of [[6, true, true], [6, false, false], [5, true, false]] as const) {
      const { battle, act, requests, charge } = setup({ eidolon })
      act.skill!.use('dps')
      if (ultimate) {
        battle.party.setEnergy('march', 110)
        act.ultimate!.use()
      }
      charge(7)
      requests.length = 0
      act.basic!.use()
      const own = requests.filter((r) => r.attacker.characterId === '1224')
      expect(own.map((r) => r.attacker.characterConditionals!.e6CdBuff)).toEqual(own.map(() => want))
      expect(own.map((r) => r.attacker.characterConditionals!.enhancedBasic)).toEqual(own.map(() => true))
    }
  })

  it('Trace 3: the buff lasts 2 of Shifu\'s turns, counted at their end', () => {
    const { battle, act, charge } = setup()
    act.skill!.use('dps')
    charge(7)
    act.basic!.use()
    const has = () => battle.timeline.modifiers.has('dps', TRACE_BUFF)
    expect(has()).toBe(true)
    const seen: boolean[] = []
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.actor === 'dps') seen.push(has())
    })
    battle.run()
    // On during the actions of 2 of the holder's turns, gone at the 3rd.
    expect(seen.slice(0, 3)).toEqual([true, true, false])
  })
})

describe('March 7th: eidolons, traces and technique', () => {
  it('E2: a 60% Follow-Up after Shifu\'s attack, +5 energy, +1 Charge, once between her turns', () => {
    const { battle, act, read, dps, taken, actions } = setup({ eidolon: 2 })
    act.skill!.use('dps')
    const energy = battle.party.get('march').energy
    dps('basic')
    expect(taken()).toEqual([
      { by: 'dps', ability: 'BASIC', damage: 1000 },
      { by: 'march', ability: 'EXTRA', damage: 100 },
      { by: 'march', ability: 'FUA', damage: 600 },
    ])
    expect(actions.filter((a) => a.actor === 'march' && a.kind === 'followUp')).toHaveLength(1)
    expect(battle.party.get('march').energy).toBe(energy + 5)
    expect(read('charge')).toBe(2)
    dps('basic')
    expect(taken().map((d) => d.by)).toEqual(['dps'])
    expect(read('charge')).toBe(3)
  })

  it('E2 comes back after her turn, and not below E2', () => {
    const { battle, act, actions } = setup({
      eidolon: 2,
      policy: [{ unit: 'march', use: 'skill', target: 'dps', when: [{ what: 'march.has_shifu', is: false }] }, ...policy],
    })
    const log: string[] = []
    battle.timeline.bus.on('turnStart', (t) => log.push(t.unit))
    battle.timeline.bus.on('actionUsed', (a) => {
      if (a.kind === 'followUp') log.push('fua')
    })
    act.skill!.use('dps')
    battle.run()
    expect(actions.filter((a) => a.kind === 'followUp').length).toBeGreaterThan(1)
    const none = setup({ eidolon: 1 })
    none.act.skill!.use('dps')
    none.dps('basic')
    expect(none.actions.filter((a) => a.kind === 'followUp')).toHaveLength(0)
  })

  it('E4: +5 energy at her turn start', () => {
    const energy = (eidolon: number) => {
      const { battle } = setup({ eidolon })
      let got: number | undefined
      battle.timeline.bus.on('turnStart', (t) => {
        if (t.unit === 'march' && got === undefined) got = battle.party.get('march').energy
      }, { priority: -1000 })
      battle.run()
      return got!
    }
    expect(energy(4) - energy(3)).toBe(5)
  })

  it('Trace 1: advanced 25% at battle start, so her first turn is at 75 AV', () => {
    const { battle } = setup()
    const first: Record<string, number> = {}
    battle.timeline.bus.on('turnStart', (t) => {
      first[t.unit] ??= battle.timeline.now
    })
    battle.run()
    expect(first.march).toBeCloseTo(75, 9)
    expect(first.dps).toBeCloseTo(100, 9)
  })

  it('Technique: +30 energy, +1 Charge per teammate who uses one, at most 3', () => {
    /** Her energy and Charge at the first turn of the battle, before anyone has acted. */
    const run = (members: MemberSetup[], techniques: boolean) => {
      const battle = new Battle({
        members,
        policy: members.map((m) => ({ unit: m.key, use: 'basic' as const, when: [] })),
        profile,
        enemyCount: 1,
        weaknesses: 'all',
        cycles: 1,
        start: { energy: 0, skillPoints: 3, techniques },
        kernel: makeKernel(),
      })
      let seen: unknown[] | undefined
      battle.timeline.bus.on('turnStart', () => {
        seen ??= [battle.party.get('march').energy, battle.member('march').instance.quantities!.charge!()]
      }, { priority: -1000 })
      battle.run()
      return seen!
    }
    const team = (n: number) => [march(), ...Array.from({ length: n }, (_, i) => ally('a' + i, 'Harmony'))]
    expect(run(team(2), true)).toEqual([30, 2])
    expect(run(team(2), false)).toEqual([0, 0])
    expect(run(team(4), true)).toEqual([30, 3])
    expect(run([march(), ally('dps', 'Hunt', 'Fire', true), ally('sup', 'Harmony')], false)).toEqual([0, 1])
    expect(run([march(0, false), ally('dps', 'Hunt', 'Fire', true), ally('sup', 'Harmony', 'Fire', true)], true)).toEqual([0, 2])
  })

  it('a downed Shifu is no Shifu', () => {
    const { battle, act, read, taken } = setup({ eidolon: 1 })
    act.skill!.use('dps')
    battle.timeline.bus.emit('unitDowned', { unit: 'dps', at: 0 })
    expect(read('has_shifu')).toBe(false)
    expect(battle.timeline.spd('march')).toBeCloseTo(100, 9)
    taken()
    act.basic!.use()
    expect(taken()).toHaveLength(1)
  })
})
