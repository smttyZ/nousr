import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents, UnitId } from '../engine/events'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import { AGroundedAscent } from './aGroundedAscent'
import { BeforeDawn } from './beforeDawn'
import type { LightConeModule } from './equipment'
import { IfTimeWereAFlower } from './ifTimeWereAFlower'
import { AETHER_CODE, IncessantRain, pickChances } from './incessantRain'
import { IntoTheUnreachableVeil } from './intoTheUnreachableVeil'
import { LongMayRainbowsAdornTheSky, RAINBOWS_VULNERABILITY } from './longMayRainbowsAdornTheSky'
import { MakeTheWorldClamor } from './makeTheWorldClamor'
import { RiseAndSing } from './riseAndSing'
import { battleOf, idle, noBuild } from './setTestKit'
import { SheAlreadyShutHerEyes } from './sheAlreadyShutHerEyes'
import { ThoughWorldsApart } from './thoughWorldsApart'

/** The ten light cones of the support batch, on a fake kernel. Actions are performed by hand; turns pass with nothing in them. */

const kernel: DamageKernel = {
  actionDamage(request) {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult(
      { BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, MEMO_SKILL: hit, ...(request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple })) }) },
      { ATK: 1000, DEF: 0, HP: 1000, SPD: 100, CR: 0, CD: 0, EHR: 0, RES: 0, BE: 0, ERR: 0, OHB: 0.1 },
    )
  },
}

const kitOf = (key: string, path: Path, maxEnergy: number): Kit => ({
  characterId: key,
  path,
  element: 'Fire',
  maxEnergy,
  create: () => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

interface Options {
  superimposition?: number
  path?: Path
  enemyCount?: number
  maxEnergy?: number
  energyRegen?: number
  /** Which members wear the light cone. */
  wearers?: string[]
}

function setup(module: LightConeModule, path: Path, options: Options = {}) {
  const wearers = options.wearers ?? ['a']
  const members: MemberSetup[] = ['a', 'b', 'c'].map((key) => ({
    key,
    kit: kitOf(key, wearers.includes(key) ? (options.path ?? path) : 'Hunt', options.maxEnergy ?? 300),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 10_000, def: 1000, baseSpd: 100, energyRegen: options.energyRegen ?? 0 },
    kernel: { unit: { characterId: key, lightConeId: module.id, eidolon: 0, superimposition: options.superimposition ?? 1 }, build: noBuild },
    ...(wearers.includes(key) && { equipment: { lightCone: module, sets: [] } }),
  }))
  const battle = battleOf(members, ['a', 'b', 'c'].map(idle), kernel, {
    enemyCount: options.enemyCount ?? 1,
    cycles: 30,
    start: { energy: 0, skillPoints: 1, techniques: false },
  })
  const log: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => log.push(a))
  const enemy = battle.primary
  const attacker = (who = 'a', on: UnitId = enemy) => battle.member(who).equipmentInstances[0]!.attackerState!(on)
  const teammate = (who = 'b', on: UnitId = enemy, wearer = 'a') =>
    battle.member(wearer).equipmentInstances[0]!.teammateState!(battle.member(who), on)
  const own = (key: string, who = 'a') => attacker(who).lightConeConditionals![key]
  const shared = (key: string, who = 'b') => teammate(who).lightConeConditionals![key]
  interface Act { attack?: boolean, effect?: () => void }
  const act = (actor: string, kind: EngineEvents['actionUsed']['kind'], how: Act = {}) =>
    battle.performAction(actor, kind, kind, () => {
      how.effect?.()
      if (how.attack !== false) {
        battle.attack({ attacker: battle.ownerOf(actor)!, ability: 'BASIC', parts: [{ shape: 'aoe', scaling: 1, hit: 0 }] })
      }
    })
  /** Passes turns until one of `unit`'s has happened; `during` runs inside it. */
  const turn = (unit: UnitId, during?: () => void) => {
    for (let i = 0; i < 200; i++) {
      let mine = false
      battle.timeline.step((t) => {
        if (t.unit !== unit) return
        mine = true
        during?.()
      })
      if (mine) return
    }
    throw new Error(`${unit} never got a turn`)
  }
  const start = () => {
    battle.timeline.bus.emit('battleStart', { at: 0 })
  }
  const memo = (owner: string, name = 'pet') => {
    const id = `${owner}.${name}`
    battle.addMemosprite({ id, owner, name, maxHp: 8000, baseAggro: 4, takeTurn: () => {} })
    return id
  }
  const energy = (key = 'a') => battle.party.get(key).energy
  const hp = (key: string) => battle.party.get(key).hp
  return { battle, enemy, log, attacker, teammate, own, shared, act, turn, start, memo, energy, hp }
}

describe('a wearer on another Path gets nothing (Fribbels drops the passive)', () => {
  it.each([
    IncessantRain, MakeTheWorldClamor, BeforeDawn, SheAlreadyShutHerEyes, AGroundedAscent, IntoTheUnreachableVeil,
    IfTimeWereAFlower, LongMayRainbowsAdornTheSky, ThoughWorldsApart, RiseAndSing,
  ])('$name', (module) => {
    const t = setup(module, 'Hunt')
    expect(t.battle.member('a').equipmentInstances[0]).toEqual({})
  })

  it.each([
    [IncessantRain, 'Nihility'], [MakeTheWorldClamor, 'Erudition'], [BeforeDawn, 'Erudition'], [SheAlreadyShutHerEyes, 'Preservation'],
    [AGroundedAscent, 'Harmony'], [IntoTheUnreachableVeil, 'Erudition'], [IfTimeWereAFlower, 'Harmony'],
    [LongMayRainbowsAdornTheSky, 'Remembrance'], [ThoughWorldsApart, 'Preservation'], [RiseAndSing, 'Remembrance'],
  ] as const)('%o works on %s and refuses a bad superimposition', (module, path) => {
    expect(setup(module, path).battle.member('a').equipmentInstances[0]!.attackerState).toBeDefined()
    expect(() => setup(module, path, { superimposition: 6 })).toThrow(/superimposition must be 1 to 5/)
  })
})

describe('Incessant Rain (23007)', () => {
  const make = (options: Options = {}) => setup(IncessantRain, 'Nihility', options)

  it('pickChances: one of the candidates, evenly', () => {
    expect(pickChances([1])).toEqual([1])
    expect(pickChances([1, 1, 0])).toEqual([0.5, 0.5, 0])
    const half = pickChances([0.5, 0.5])
    expect(half[0]).toBeCloseTo(0.375, 12)
  })

  it('implants after the ability, and counts it as a debuff that ability inflicted, before other listeners read it', () => {
    const t = make()
    const seen: number[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => seen.push(a.debuffed.length), { priority: 10 })
    let during: unknown
    t.act('a', 'basic', { effect: () => { during = t.own('targetCodeDebuff') } })
    expect(during).toBe(false)
    expect(t.own('targetCodeDebuff')).toBe(true)
    expect(t.shared('targetCodeDebuff')).toBe(true)
    expect(seen).toEqual([1])
    expect(t.log[0]!.debuffChance[t.enemy]).toBe(1)
    expect(t.battle.timeline.modifiers.get(t.enemy, AETHER_CODE)).toMatchObject({ debuff: true, source: 'a' })
  })

  it('not after a Follow-Up ATK, nor a teammate\'s ability', () => {
    const t = make()
    t.act('a', 'followUp')
    t.act('b', 'basic')
    expect(t.battle.timeline.modifiers.has(t.enemy, AETHER_CODE)).toBe(false)
    t.act('a', 'skill')
    expect(t.battle.timeline.modifiers.has(t.enemy, AETHER_CODE)).toBe(true)
    const u = make()
    u.act('a', 'ultimate')
    expect(u.battle.timeline.modifiers.has(u.enemy, AETHER_CODE)).toBe(true)
  })

  it('lasts 1 enemy turn, counted at its end', () => {
    const t = make()
    t.act('a', 'basic')
    let during = false
    t.turn(t.enemy, () => { during = t.battle.timeline.modifiers.has(t.enemy, AETHER_CODE) })
    expect(during).toBe(true)
    expect(t.battle.timeline.modifiers.has(t.enemy, AETHER_CODE)).toBe(false)
  })

  it('puts it on one random enemy that does not have it, by expected value', () => {
    const t = make({ enemyCount: 3 })
    t.act('a', 'basic')
    const presence = () => t.battle.enemies.ids.map((e) => t.battle.presence(e, AETHER_CODE))
    for (const p of presence()) expect(p).toBeCloseTo(1 / 3, 12)
    expect(t.own('targetCodeDebuff')).toBe(false)
    t.act('a', 'basic')
    for (const p of presence()) expect(p).toBeCloseTo(1 / 3 + 26 / 81, 12)
    expect(t.log[1]!.debuffChance[t.enemy]).toBeCloseTo(26 / 81, 12)
  })

  it('CRIT Rate from 3 debuffs on the enemy being priced', () => {
    const t = make()
    const debuff = (id: string) => t.battle.applyDebuff({ id, target: t.enemy, source: 'b' })
    debuff('x')
    debuff('y')
    expect(t.own('enemy3DebuffsCrBoost')).toBe(false)
    debuff('z')
    expect(t.own('enemy3DebuffsCrBoost')).toBe(true)
  })

  it('one Aether Code for two wearers: the one that implanted it supplies it', () => {
    const t = make({ wearers: ['a', 'b'] })
    t.act('a', 'basic')
    t.act('b', 'basic')
    expect(t.log[1]!.debuffed).toEqual([])
    expect(t.own('targetCodeDebuff', 'a')).toBe(true)
    expect(t.own('targetCodeDebuff', 'b')).toBe(false)
  })
})

describe('Make the World Clamor (21013)', () => {
  it.each([[1, 20], [5, 32]])('S%i gives %i Energy on entering battle, scaled by Regeneration Rate', (superimposition, amount) => {
    const t = setup(MakeTheWorldClamor, 'Erudition', { superimposition, energyRegen: 0.5 })
    t.start()
    expect(t.energy()).toBeCloseTo(amount * 1.5, 9)
    expect(t.own('ultDmgBuff')).toBe(true)
  })
})

describe('Before Dawn (23010)', () => {
  const make = () => setup(BeforeDawn, 'Erudition')
  const fua = (t: ReturnType<typeof make>) => t.own('fuaDmgBoost')

  it('Somnus Corpus comes after a Skill or an Ultimate, not after a Basic ATK', () => {
    const t = make()
    t.act('a', 'basic')
    expect(fua(t)).toBe(false)
    let during: unknown
    t.act('a', 'skill', { effect: () => { during = fua(t) } })
    expect([during, fua(t)]).toEqual([false, true])
    const u = make()
    u.act('a', 'ultimate')
    expect(fua(u)).toBe(true)
  })

  it('the Follow-Up ATK that consumes it has the boost', () => {
    const t = make()
    t.act('a', 'skill')
    let during: unknown
    t.act('a', 'followUp', { effect: () => { during = fua(t) } })
    expect([during, fua(t)]).toEqual([true, false])
  })

  it('a follow-up that hits nothing, or a teammate\'s, keeps it', () => {
    const t = make()
    t.act('a', 'skill')
    t.act('a', 'followUp', { attack: false })
    t.act('b', 'followUp')
    expect(fua(t)).toBe(true)
  })

  it('a Skill that also counts as a follow-up consumes it and gains it again', () => {
    const t = make()
    t.battle.countAsFollowUp((a) => a.kind === 'skill')
    t.act('a', 'skill')
    t.act('a', 'skill')
    expect(fua(t)).toBe(true)
    t.act('a', 'followUp')
    expect(fua(t)).toBe(false)
  })
})

describe('She Already Shut Her Eyes (23011)', () => {
  const make = () => setup(SheAlreadyShutHerEyes, 'Preservation')
  const lose = (t: ReturnType<typeof make>, key = 'a') => t.battle.party.consumeHp(key, 100)
  const on = (t: ReturnType<typeof make>, key: string) => t.shared('hpLostDmgBuff', key)

  it('gives every ally the DMG when the wearer\'s HP drops, and only then', () => {
    const t = make()
    const pet = t.memo('b')
    lose(t, 'b')
    expect([t.own('hpLostDmgBuff'), on(t, 'b')]).toEqual([false, false])
    lose(t)
    expect([t.own('hpLostDmgBuff'), on(t, 'b'), on(t, 'c')]).toEqual([true, true, true])
    expect(t.battle.timeline.modifiers.on(pet)).toHaveLength(1)
  })

  it('at most once between two turn ends', () => {
    const t = make()
    let applied = 0
    t.battle.timeline.bus.on('modifierApplied', () => { applied++ })
    lose(t)
    lose(t)
    expect(applied).toBe(3)
    t.turn('b')
    lose(t)
    expect(applied).toBe(6)
  })

  it('lasts 2 turns of each holder, counted at their end; the turn it is gained in does not count', () => {
    const t = make()
    t.turn('b', () => lose(t))
    expect(on(t, 'b')).toBe(true)
    t.turn('b')
    expect(on(t, 'b')).toBe(true)
    let during: unknown
    t.turn('b', () => { during = on(t, 'b') })
    expect([during, on(t, 'b')]).toEqual([true, false])
  })

  it('a memosprite that is acting is priced by its own buff', () => {
    const t = make()
    lose(t)
    t.battle.addMemosprite({ id: 'b.late', owner: 'b', name: 'late', maxHp: 8000, baseAggro: 4, baseSpd: 500, takeTurn: () => {} })
    let during: unknown
    t.turn('b.late', () => { during = on(t, 'b') })
    expect(during).toBe(false)
  })

  it('ends when the wearer is downed', () => {
    const t = make()
    t.battle.party.takeDamage('a', 100, t.enemy)
    expect(on(t, 'b')).toBe(true)
    t.battle.party.takeDamage('a', 1e9, t.enemy)
    expect(on(t, 'b')).toBe(false)
  })
})

describe('A Grounded Ascent (23034)', () => {
  const make = (options: Options = {}) => setup(AGroundedAscent, 'Harmony', options)
  type T = ReturnType<typeof make>
  const touch = (t: T, ...units: string[]) => () => {
    for (const unit of units) t.battle.timeline.modifiers.apply({ id: 'buff', target: unit, source: 'a' })
  }
  const aim = (t: T, unit: string, kind: 'skill' | 'ultimate' | 'basic' = 'skill') => t.act('a', kind, { attack: false, effect: touch(t, unit) })
  const stacks = (t: T, key = 'b') => t.shared('dmgBuffStacks', key)

  it('gives the one target a stack of Hymn, up to 3, the wearer Energy, and a Skill Point every second time', () => {
    const t = make({ energyRegen: 0.5 })
    const seen: unknown[] = []
    for (const kind of ['skill', 'ultimate', 'skill', 'skill'] as const) {
      aim(t, 'b', kind)
      seen.push([stacks(t), t.battle.skillPoints])
    }
    expect(seen).toEqual([[1, 1], [2, 2], [3, 2], [3, 3]])
    expect(t.energy()).toBeCloseTo(4 * 6 * 1.5, 9)
    expect([stacks(t, 'c'), t.own('dmgBuffStacks')]).toEqual([0, 0])
  })

  it('counts a heal, Energy or an advance on one ally as using it on them', () => {
    for (const effect of [
      (t: T) => t.battle.party.heal('b', 10, 'a'),
      (t: T) => t.battle.party.gainEnergy('b', 10),
      (t: T) => t.battle.timeline.advance('b', 0.5),
    ]) {
      const t = make()
      t.act('a', 'skill', { attack: false, effect: () => { effect(t) } })
      expect(stacks(t)).toBe(1)
    }
  })

  it('a memosprite target counts as its owner', () => {
    const t = make()
    const pet = t.memo('b')
    t.act('a', 'skill', { attack: false, effect: touch(t, 'b', pet) })
    expect(stacks(t)).toBe(1)
  })

  it('not for a team ability, an attack, a Basic ATK or the wearer alone', () => {
    const t = make()
    t.act('a', 'skill', { attack: false, effect: touch(t, 'b', 'c') })
    t.act('a', 'skill', { effect: touch(t, 'b') })
    aim(t, 'b', 'basic')
    aim(t, 'a')
    expect([stacks(t), stacks(t, 'c'), t.energy(), t.battle.skillPoints]).toEqual([0, 0, 0, 1])
  })

  it('lasts 3 turns of the holder, counted at their end, restarted by a new stack', () => {
    const t = make()
    aim(t, 'b')
    t.turn('b')
    t.turn('b')
    let during: unknown
    t.turn('b', () => { during = stacks(t) })
    expect([during, stacks(t)]).toEqual([1, 0])
    aim(t, 'b')
    t.turn('b')
    aim(t, 'b')
    t.turn('b')
    t.turn('b')
    expect(stacks(t)).toBe(2)
  })
})

describe('Into the Unreachable Veil (23037)', () => {
  const make = (maxEnergy = 140) => {
    const t = setup(IntoTheUnreachableVeil, 'Erudition', { maxEnergy })
    t.battle.party.setEnergy('a', maxEnergy)
    return t
  }
  type T = ReturnType<typeof make>
  const ult = (t: T, how: { attack?: boolean, before?: () => void } = {}) => {
    let during: unknown
    t.act('a', 'ultimate', {
      attack: how.attack ?? true,
      effect: () => {
        during = t.own('skillUltDmgBoost')
        how.before?.()
        t.battle.party.setEnergy('a', 0)
        t.battle.party.gainEnergy('a', 5)
      },
    })
    return during
  }

  it('the Ultimate already has the DMG', () => {
    const t = make()
    expect(t.own('skillUltDmgBoost')).toBe(false)
    expect(ult(t)).toBe(true)
  })

  it('gives 1 Skill Point when the Ultimate consumed 140 Energy or more, not under', () => {
    for (const [max, points] of [[139, 1], [140, 2], [220, 2]] as const) {
      const t = make(max)
      ult(t)
      expect(t.battle.skillPoints).toBe(points)
    }
    const quiet = make()
    quiet.act('a', 'ultimate', { attack: false, effect: () => quiet.battle.party.setEnergy('a', 0) })
    expect(quiet.battle.skillPoints).toBe(2)
  })

  it('Energy given before the cost is taken does not hide what was consumed', () => {
    const t = make(160)
    t.battle.party.setEnergy('a', 150)
    ult(t, { before: () => t.battle.party.gainEnergy('a', 10) })
    expect(t.battle.skillPoints).toBe(2)
  })

  it('lasts 3 turns of the wearer, counted at their end', () => {
    const t = make()
    ult(t)
    t.turn('a')
    t.turn('a')
    let during: unknown
    t.turn('a', () => { during = t.own('skillUltDmgBoost') })
    expect([during, t.own('skillUltDmgBoost')]).toEqual([true, false])
  })
})

describe('If Time Were a Flower (23038)', () => {
  const make = (energyRegen = 0) => setup(IfTimeWereAFlower, 'Harmony', { energyRegen })
  const presage = (t: ReturnType<typeof make>) => [t.own('presage'), t.shared('presage')]

  it('starts the battle with Presage and 21 Energy', () => {
    const t = make(0.5)
    expect(presage(t)).toEqual([false, false])
    t.start()
    expect(presage(t)).toEqual([true, true])
    expect(t.energy()).toBeCloseTo(31.5, 9)
  })

  it('a Follow-Up ATK that attacks gives Presage and 12 Energy afterwards', () => {
    const t = make()
    let during: unknown
    t.act('a', 'followUp', { effect: () => { during = t.own('presage') } })
    expect([during, presage(t), t.energy()]).toEqual([false, [true, true], 12])
  })

  it('not a Skill, a follow-up that hits nothing, or a teammate\'s follow-up', () => {
    const t = make()
    t.act('a', 'skill')
    t.act('a', 'followUp', { attack: false })
    t.act('b', 'followUp')
    expect([presage(t), t.energy()]).toEqual([[false, false], 0])
  })

  it('lasts 2 turns of the wearer, counted at their end; a new follow-up restarts it', () => {
    const t = make()
    t.act('a', 'followUp')
    t.turn('a')
    let during: unknown
    t.turn('a', () => { during = t.own('presage') })
    expect([during, t.own('presage')]).toEqual([true, false])
    t.act('a', 'followUp')
    t.turn('a')
    t.act('a', 'followUp')
    t.turn('a')
    expect(t.own('presage')).toBe(true)
  })
})

describe('Long May Rainbows Adorn the Sky (23042)', () => {
  const make = (superimposition = 1) => setup(LongMayRainbowsAdornTheSky, 'Remembrance', { superimposition, enemyCount: 3 })

  it.each([[1, 0.01], [5, 0.02]])('S%i: a Basic ATK, Skill or Ultimate consumes %d of every ally\'s current HP first', (superimposition, ratio) => {
    for (const kind of ['basic', 'skill', 'ultimate'] as const) {
      const t = make(superimposition)
      const pet = t.memo('a')
      let during = 0
      t.act('a', kind, { effect: () => { during = t.hp('b') } })
      expect(during).toBeCloseTo(10_000 * (1 - ratio), 9)
      expect([t.hp('a'), t.hp('c')]).toEqual([during, during])
      expect(t.hp(pet)).toBeCloseTo(8000 * (1 - ratio), 9)
    }
  })

  it('not on a follow-up or a teammate\'s action', () => {
    const t = make()
    t.act('a', 'followUp')
    t.act('b', 'skill')
    expect([t.hp('a'), t.hp('b')]).toEqual([10_000, 10_000])
  })

  it('the wearer\'s Memosprite Skill puts DMG received on every enemy before it hits', () => {
    const t = make()
    const pet = t.memo('a')
    const other = t.memo('b')
    t.act('a', 'skill')
    t.act(other, 'skill')
    t.act(pet, 'followUp')
    expect(t.own('vulnerability')).toBe(false)
    let during: unknown
    t.act(pet, 'skill', { effect: () => { during = t.own('vulnerability') } })
    expect(during).toBe(true)
    for (const enemy of t.battle.enemies.ids) {
      expect(t.teammate('b', enemy).lightConeConditionals!.vulnerability).toBe(true)
      expect(t.battle.timeline.modifiers.get(enemy, RAINBOWS_VULNERABILITY)).toMatchObject({ debuff: true, source: 'a' })
    }
  })

  it('lasts 2 turns of the enemy, counted at their end', () => {
    const t = make()
    t.act(t.memo('a'), 'skill')
    t.turn(t.enemy)
    let during: unknown
    t.turn(t.enemy, () => { during = t.own('vulnerability') })
    expect([during, t.own('vulnerability')]).toEqual([true, false])
  })

  describe('Additional DMG of the memosprite', () => {
    const watched = (superimposition = 1) => {
      const t = make(superimposition)
      const pet = t.memo('a')
      const dealt: Array<[string, number]> = []
      t.battle.timeline.bus.on('damageDealt', (d) => {
        if (d.ability === 'EXTRA') dealt.push([d.enemy, d.scaling])
      })
      return { ...t, pet, dealt }
    }
    /** Three allies of 10,000 HP and the memosprite's 8,000. */
    const FIELD = 38_000

    it.each([[1, 0.01, 2.5], [2, 0.0125, 3.125], [5, 0.02, 5]])('S%i: %f of the HP, then %f times it on every enemy hit, once', (s, ratio, multiple) => {
      const t = watched(s)
      t.act('a', 'skill')
      expect(t.dealt).toEqual([])
      t.act(t.pet, 'skill')
      expect(t.dealt.map(([enemy]) => enemy)).toEqual(['enemy1', 'enemy2', 'enemy3'])
      for (const [, amount] of t.dealt) expect(amount).toBeCloseTo(FIELD * ratio * multiple, 6)
      t.act(t.pet, 'skill')
      expect(t.dealt).toHaveLength(3)
    })

    it('adds up what several abilities consumed until the memosprite attacks', () => {
      const t = watched()
      t.act('a', 'basic')
      t.act('a', 'ultimate')
      t.act(t.pet, 'skill', { attack: false })
      expect(t.dealt).toEqual([])
      t.act(t.pet, 'followUp')
      expect(t.dealt[0]![1]).toBeCloseTo((FIELD * 0.01 + FIELD * 0.99 * 0.01) * 2.5, 6)
    })

    it('not from the wearer\'s own attack or another memosprite\'s', () => {
      const t = watched()
      t.act('a', 'skill')
      t.act('a', 'skill')
      t.act(t.memo('b'), 'skill')
      expect(t.dealt).toEqual([])
    })
  })
})

describe('Though Worlds Apart (23051)', () => {
  const make = (superimposition = 1) => setup(ThoughWorldsApart, 'Preservation', { superimposition })
  type T = ReturnType<typeof make>
  const ult = (t: T) => t.act('a', 'ultimate')
  const own = (t: T) => t.attacker().injectedBuffs!.map((b) => [b.stat, +b.value.toFixed(9), b.target])
  const of = (t: T, key: string) => t.teammate(key).injectedBuffs!.map((b) => +b.value.toFixed(9))

  it('nothing before the Ultimate, and Fribbels\' own switch always off', () => {
    const t = make()
    expect([own(t), of(t, 'b')]).toEqual([[], []])
    expect([t.own('dmgBoost'), t.shared('dmgBoost')]).toEqual([false, false])
  })

  it.each([[1, 0.24, 0.36], [5, 0.48, 0.72]])('S%i: Redoubt is %d DMG, %d for one with a memosprite', (superimposition, plain, more) => {
    const t = make(superimposition)
    t.memo('b')
    let during: unknown
    t.act('a', 'ultimate', { effect: () => { during = own(t) } })
    expect(during).toEqual([['DMG_PERCENT', plain, 'selfAndMemosprite']])
    expect([of(t, 'b'), of(t, 'c')]).toEqual([[more], [plain]])
    expect(t.teammate('b').injectedBuffs![0]!.target).toBe('team')
  })

  it('a summon counts', () => {
    const t = make()
    t.battle.addSummon({ id: 'c.dragon', owner: 'c', baseSpd: 90, takeTurn: () => {} })
    ult(t)
    expect([of(t, 'b'), of(t, 'c')]).toEqual([[0.24], [0.36]])
  })

  it('only the Ultimate', () => {
    const t = make()
    t.act('a', 'skill')
    t.act('b', 'ultimate')
    expect(own(t)).toEqual([])
  })

  it('heals all allies by 10% of ATK with Outgoing Healing, and the lowest once more', () => {
    const t = make()
    const pet = t.memo('b')
    for (const key of ['a', 'b', 'c', pet]) t.battle.party.takeDamage(key, key === 'c' ? 5000 : 1000, t.enemy)
    const before = [t.hp('a'), t.hp('b'), t.hp('c'), t.hp(pet)]
    ult(t)
    const healed = [t.hp('a'), t.hp('b'), t.hp('c'), t.hp(pet)].map((v, i) => +(v - before[i]!).toFixed(9))
    expect(healed).toEqual([110, 110, 220, 110])
  })

  it('lasts 3 turns of each holder, counted at their end', () => {
    const t = make()
    ult(t)
    t.turn('b')
    t.turn('b')
    let during: number[] = []
    t.turn('b', () => { during = of(t, 'b') })
    expect([during, of(t, 'b')]).toEqual([[0.24], []])
  })

  it('a memosprite that is acting and has no Redoubt gets none', () => {
    const t = make()
    ult(t)
    t.battle.addMemosprite({ id: 'b.late', owner: 'b', name: 'late', maxHp: 8000, baseAggro: 4, baseSpd: 500, takeTurn: () => {} })
    let during: number[] = [1]
    t.turn('b.late', () => { during = of(t, 'b') })
    expect(during).toEqual([])
  })
})

describe('Rise and Sing (23063)', () => {
  const make = (superimposition = 1) => setup(RiseAndSing, 'Remembrance', { superimposition })
  type T = ReturnType<typeof make>
  const flag = (t: T, key = 'b') => t.shared('newMelodySpdBuff', key)

  it.each([[1, 0.3, 120], [5, 0.4, 140]])('S%i: advances the wearer %d and speeds every ally to %i', (superimposition, advance, spd) => {
    const t = make(superimposition)
    const pet = t.memo('b')
    const gauge = t.battle.timeline.gauge('a')
    expect(flag(t)).toBe(false)
    t.start()
    expect(t.battle.timeline.gauge('a')).toBeCloseTo(gauge - 10_000 * advance, 6)
    expect(t.battle.timeline.spd('b')).toBeCloseTo(spd, 9)
    expect([t.own('newMelodySpdBuff'), flag(t), flag(t, 'c')]).toEqual([true, true, true])
    expect(t.battle.timeline.modifiers.on(pet)).toHaveLength(1)
  })

  it('lasts 2 turns of the wearer, counted at their end, on every ally', () => {
    const t = make()
    t.start()
    t.turn('a')
    let during: unknown
    t.turn('a', () => { during = flag(t) })
    expect([during, flag(t), t.battle.timeline.spd('b')]).toEqual([true, false, 100])
  })

  it('a memosprite that joins while it lasts gets the turns that are left', () => {
    for (const inside of [false, true]) {
      const t = make()
      t.start()
      t.turn('a')
      const has = () => t.battle.timeline.modifiers.on('b.pet').length
      if (inside) t.turn('a', () => t.memo('b'))
      else {
        t.memo('b')
        expect(has()).toBe(1)
        t.turn('a')
      }
      expect(has()).toBe(0)
    }
    const t = make()
    t.start()
    t.memo('b')
    t.turn('a')
    expect(t.battle.timeline.modifiers.on('b.pet')).toHaveLength(1)
  })

  it('a memosprite that joins after it ended gets nothing', () => {
    const t = make()
    t.start()
    t.turn('a')
    t.turn('a')
    t.memo('b')
    expect(t.battle.timeline.modifiers.on('b.pet')).toHaveLength(0)
  })

  it('1 Skill Point after the wearer\'s Ultimate only', () => {
    const t = make()
    t.act('a', 'skill')
    t.act('b', 'ultimate')
    expect(t.battle.skillPoints).toBe(1)
    t.act('a', 'ultimate')
    expect(t.battle.skillPoints).toBe(2)
  })

  it('ends when the wearer is downed', () => {
    const t = make()
    t.start()
    t.battle.party.takeDamage('a', 1e9, t.enemy)
    expect(flag(t)).toBe(false)
  })
})
