import { describe, expect, it } from 'vitest'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { Kit } from '../kits/kit'
import { Battle } from './battle'
import { AHA } from './elation'
import type { ElationSkillUse } from './elation'

const profile = loadEnemyProfile('generic-moc')

/** An Elation character whose Elation Skill hits one enemy for 100% (1000 damage). `log` gets every use. */
const elated = (order: number, log: Array<[string, ElationSkillUse, number | undefined]>, during?: (battle: Battle) => void): Kit => ({
  characterId: `e${order}`,
  path: 'Elation',
  element: 'Quantum',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    elationSkill: {
      order,
      use: (use) =>
        battle.performAction(self.key, 'elation_skill', 'elationSkill', () => {
          log.push([self.key, { ...use }, battle.elation.accounted])
          battle.attack({ attacker: self.key, ability: 'ELATION_SKILL', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
          during?.(battle)
        }),
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
})

const other: Kit = {
  characterId: 'other',
  path: 'Harmony',
  element: 'Ice',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

type Entry = [key: string, kit: Kit, spd: number]

function setup(entries: Entry[], options: { cycles?: number, run?: boolean } = {}) {
  const battle = new Battle({
    members: entries.map(([key, kit, baseSpd]) => ({
      key,
      kit,
      eidolon: 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1e9, def: 100, baseSpd },
      kernel: {
        unit: { characterId: kit.characterId, lightConeId: 'none', eidolon: 0, superimposition: 1 },
        build: { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} },
      },
    })),
    policy: entries.map(([unit]) => ({ unit, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: options.cycles ?? 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: { actionDamage: () => fakeResult({ ELATION_SKILL: [{ damage: 1000, scaling: 1 }] }) },
  })
  const starts: EngineEvents['ahaInstantStart'][] = []
  const ends: EngineEvents['ahaInstantEnd'][] = []
  battle.timeline.bus.on('ahaInstantStart', (e) => starts.push(e))
  battle.timeline.bus.on('ahaInstantEnd', (e) => ends.push(e))
  const { elation } = battle
  /** Aha's turn by hand, regular or extra. */
  const ahaTurn = (extra = false) => elation.takeTurn({ unit: AHA, serial: 1, index: 1, at: 0, cycle: 1, ...(extra && { extra: true as const }) })
  return { battle, elation, starts, ends, ahaTurn }
}

/** Two Elation characters, SPD 200 and 160, after the battle's own start. */
function pair() {
  const log: Array<[string, ElationSkillUse, number | undefined]> = []
  const t = setup([['a', elated(2, log), 160], ['b', elated(1, log), 200], ['c', other, 300]])
  t.elation.start()
  return { ...t, log }
}

describe('the start of battle', () => {
  it('gives 1 Punchline per Elation character and each of them 20 Certified Banger', () => {
    const { elation } = pair()
    expect(elation.punchline).toBe(2)
    expect(['a', 'b', 'c'].map((u) => elation.certifiedBanger(u))).toEqual([20, 20, 0])
  })

  it('does nothing for a team without one: no Aha, and Punchline cannot be gained', () => {
    const { battle, elation } = setup([['c', other, 100]])
    elation.start()
    expect(battle.timeline.has(AHA)).toBe(false)
    expect(() => elation.gainPunchline(1)).toThrow(/no Elation character/)
  })
})

describe("Aha's SPD", () => {
  it('is 80 plus 20 / 10 / 5 / 2.5% of the Elation SPDs, fastest first', () => {
    const log: never[] = []
    // The worked example of the source: 200, 180, 160, 140 give 40 + 18 + 8 + 3.5.
    const t = setup([['a', elated(1, log), 160], ['b', elated(2, log), 200], ['c', elated(3, log), 140], ['d', elated(4, log), 180]])
    t.elation.start()
    expect(t.battle.timeline.spd(AHA)).toBeCloseTo(149.5, 9)
  })

  it('counts only Elation characters, and follows their SPD, their absence, a new base and a bonus', () => {
    const { battle, elation } = pair()
    const spd = () => battle.timeline.spd(AHA)
    expect(spd()).toBeCloseTo(80 + 40 + 16, 9)
    battle.timeline.modifiers.apply({ id: 'fast', target: 'a', source: 'a', spdFlat: 80 }) // 240: now the fastest
    expect(spd()).toBeCloseTo(80 + 48 + 20, 9)
    battle.timeline.modifiers.remove('a', 'fast')
    expect(spd()).toBeCloseTo(136, 9)
    elation.setAhaBaseSpd(104)
    elation.setAhaSpdBonus('waveflair', 25)
    expect(spd()).toBeCloseTo(104 + 56 + 25, 9)
    elation.setAhaSpdBonus('waveflair', 0)
    battle.party.takeDamage('b', 1e12, 'enemy1')
    expect(spd()).toBeCloseTo(104 + 32, 9)
  })
})

describe("Aha's SPD when someone goes down", () => {
  it('drops at once, also for a character with nothing on it', () => {
    const { battle } = pair()
    for (const m of battle.timeline.modifiers.on('b')) battle.timeline.modifiers.remove('b', m.id)
    battle.party.takeDamage('b', 1e12, 'enemy1')
    expect(battle.timeline.spd(AHA)).toBeCloseTo(80 + 32, 9)
  })
})

describe('an Aha Instant', () => {
  it('uses the Elation Skills by Participant ID with the Punchline taken into account, then gives it as Certified Banger', () => {
    const { elation, log, ahaTurn, ends } = pair()
    elation.gainPunchline(10, 'a')
    ahaTurn()
    expect(log.map(([who, use, accounted]) => [who, use.punchline, use.instant, accounted])).toEqual([['b', 12, true, 12], ['a', 12, true, 12]])
    expect(elation.accounted).toBeUndefined()
    // 20 from the start of battle, a state of its own, plus this one.
    expect(elation.certifiedBanger('a')).toBe(32)
    expect(ends).toEqual([{ punchline: 12, extra: false, participants: ['b', 'a'], dealt: 2000 }])
  })

  it('puts a `last` one last whatever its Participant ID, and lets it read what the Instant has dealt so far', () => {
    const log: Array<[string, ElationSkillUse, number | undefined]> = []
    const dealt: number[] = []
    const last = elated(0, log)
    const reader: Kit = {
      ...last,
      create: (battle, self) => {
        const instance = last.create(battle, self)
        return { ...instance, elationSkill: { order: 0, last: true, use: (use) => { dealt.push(use.dealt()); instance.elationSkill!.use(use); dealt.push(use.dealt()) } } }
      },
    }
    const t = setup([['aeon', reader, 100], ['a', elated(5, log, (battle) => {
      battle.dealFlatDamage({ attacker: 'a', enemy: 'enemy1', amount: 777, kind: 'TRUE', label: 'true' }) // left out of the tally
    }), 100]])
    t.elation.start()
    t.ahaTurn()
    expect(log.map(([who]) => who)).toEqual(['a', 'aeon'])
    expect(dealt).toEqual([1000, 2000])
  })

  it('consumes the Punchline, then gains 1 per Elation character again', () => {
    const { elation, ahaTurn } = pair()
    elation.gainPunchline(50)
    ahaTurn()
    expect(elation.punchline).toBe(2)
  })

  it('returns a share of what it consumed while the path is ascended', () => {
    const { elation, ahaTurn } = pair()
    elation.setAscension('aeon', { level: 1, refund: 0.1 })
    elation.gainPunchline(48)
    ahaTurn()
    expect(elation.punchline).toBeCloseTo(5 + 2, 9)
  })

  it('with a fixed amount: that amount counts, nothing is consumed, and the 1 per character still comes', () => {
    const { elation, log, ahaTurn, ends } = pair()
    elation.gainPunchline(30)
    elation.grantFixedInstant({ punchline: 20, by: 'a' })
    ahaTurn(true)
    expect(log.map(([, use]) => use.punchline)).toEqual([20, 20])
    expect(elation.punchline).toBe(34)
    expect(elation.certifiedBanger('b')).toBe(40)
    expect(ends[0]).toMatchObject({ punchline: 20, extra: true })
    expect(() => ahaTurn(true)).toThrow(/nothing granted/)
  })

  it('skips an Elation character who is down', () => {
    const { battle, log, ahaTurn, elation } = pair()
    battle.party.takeDamage('b', 1e12, 'enemy1')
    ahaTurn()
    expect(log.map(([who]) => who)).toEqual(['a'])
    expect(elation.punchline).toBe(1)
  })
})

describe('Certified Banger', () => {
  it('each lasts 2 turns of its holder on its own clock, and they add up', () => {
    const { battle, elation } = pair()
    const endTurn = (serial: number) => battle.timeline.modifiers.tick({ unit: 'a', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
    endTurn(1)
    elation.gainCertifiedBanger('a', 12)
    expect(elation.certifiedBanger('a')).toBe(32)
    endTurn(2)
    expect(elation.certifiedBanger('a')).toBe(12)
    endTurn(3)
    expect(elation.certifiedBanger('a')).toBe(0)
  })
})

describe('an Elation Skill outside an Instant', () => {
  it('takes the given count, and gives no Certified Banger and costs no Punchline', () => {
    const { elation, log } = pair()
    elation.useElationSkill('a', 20)
    expect(log.map(([who, use, accounted]) => [who, use.punchline, use.instant, accounted])).toEqual([['a', 20, false, 20]])
    expect([elation.certifiedBanger('a'), elation.punchline]).toEqual([20, 2])
    expect(() => elation.useElationSkill('c', 20)).toThrow(/no Elation Skill/)
  })
})

describe('ascension', () => {
  it('holds the highest level in place and announces changes of level only', () => {
    const { battle, elation } = pair()
    const levels: number[] = []
    battle.timeline.bus.on('ascensionChanged', (e) => levels.push(e.level))
    elation.setAscension('x', { level: 1, refund: 0.1 })
    elation.setAscension('y', { level: 2, refund: 0.1 })
    expect(elation.ascension?.level).toBe(2)
    elation.setAscension('x', undefined)
    elation.setAscension('y', undefined)
    expect(levels).toEqual([1, 2, 0])
    expect(elation.ascension).toBeUndefined()
  })
})

describe('Aha on the timeline', () => {
  it('acts at 10000 / SPD, and again after refilling: 136 SPD gives 2 turns in a 150 AV cycle', () => {
    const log: never[] = []
    const { battle, starts } = setup([['a', elated(2, log), 160], ['b', elated(1, log), 200]])
    const at: number[] = []
    battle.timeline.bus.on('ahaInstantStart', () => at.push(battle.timeline.now))
    battle.run()
    expect(at[0]).toBeCloseTo(10000 / 136, 9)
    expect(at[1]).toBeCloseTo(20000 / 136, 9)
    expect(starts).toHaveLength(2)
  })

  it('leaves the Action Order at 0 Punchline and returns with the next one; an advance moves the turn', () => {
    const { battle, elation } = pair()
    const inOrder = () => battle.timeline.order().some((o) => o.unit === AHA)
    expect(inOrder()).toBe(true)
    elation.losePunchline(99)
    expect([elation.punchline, inOrder()]).toEqual([0, false])
    elation.gainPunchline(1)
    expect(inOrder()).toBe(true)
    elation.advanceAha(0.2)
    expect(battle.timeline.gauge(AHA)).toBeCloseTo(8000, 9)
  })
})

describe('what a kit can change about an Instant', () => {
  it('a natural Instant follows the live count: Punchline gained in it counts for the Elation Skills after it, and is consumed', () => {
    const log: Array<[string, ElationSkillUse, number | undefined]> = []
    const gains = elated(1, log, (battle) => battle.elation.gainPunchline(10, 'a'))
    const t = setup([['a', gains, 100], ['b', elated(2, log), 100]])
    t.elation.start()
    t.elation.gainPunchline(28)
    t.ahaTurn()
    // 2 at the start and 28: the first Skill counts 30, the second 40. Certified Banger is worth 40.
    expect(log.map(([key, use, accounted]) => [key, use.punchline, accounted])).toEqual([['a', 30, 30], ['b', 40, 40]])
    expect([t.starts.at(-1)!.punchline, t.ends.at(-1)!.punchline]).toEqual([30, 40])
    expect(t.elation.certifiedBanger('b')).toBe(20 + 40)
    expect(t.elation.punchline).toBe(2)
  })

  it('a fixed one keeps its amount, says who gave it, and leaves what is gained in it', () => {
    const log: Array<[string, ElationSkillUse, number | undefined]> = []
    const gains = elated(1, log, (battle) => battle.elation.gainPunchline(10, 'a'))
    const t = setup([['a', gains, 100], ['b', elated(2, log), 100]])
    t.elation.start()
    t.elation.grantFixedInstant({ punchline: 20, by: 'b' })
    t.ahaTurn(true)
    expect(log.map(([, use]) => use.punchline)).toEqual([20, 20])
    expect(t.starts.at(-1)).toEqual({ punchline: 20, extra: true, by: 'b' })
    expect(t.ends.at(-1)).toMatchObject({ punchline: 20, extra: true, by: 'b' })
    expect(t.elation.punchline).toBe(2 + 10 + 2)
    t.elation.grantFixedInstant({ punchline: 20 })
    t.ahaTurn(true)
    expect('by' in t.starts.at(-1)!).toBe(false)
  })

  it("a character's Certified Banger can last longer, whoever gives it", () => {
    const t = setup([['a', elated(1, []), 100], ['b', elated(2, []), 100]])
    t.elation.setBangerTurns('a', 3)
    t.elation.start()
    const end = (unit: string, serial: number) => t.battle.timeline.modifiers.tick({ unit, serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
    for (const serial of [1, 2]) for (const unit of ['a', 'b']) end(unit, serial)
    expect([t.elation.certifiedBanger('a'), t.elation.certifiedBanger('b')]).toEqual([20, 0])
    end('a', 3)
    expect(t.elation.certifiedBanger('a')).toBe(0)
    for (const turns of [0, 1.5]) expect(() => t.elation.setBangerTurns('a', turns)).toThrow('whole number of turns')
  })

  it("a kit can take part of someone else's Certified Banger before it lands", () => {
    const t = setup([['a', elated(1, []), 100], ['b', elated(2, []), 100]])
    t.elation.shareCertifiedBanger('b.half', (unit, points) => {
      if (unit !== 'a') return points
      t.elation.gainCertifiedBanger('b', points / 2)
      return points / 2
    })
    const gained: number[] = []
    t.battle.timeline.bus.on('certifiedBangerGained', (e) => e.unit === 'a' && gained.push(e.points))
    t.elation.start()
    expect([t.elation.certifiedBanger('a'), t.elation.certifiedBanger('b')]).toEqual([10, 30])
    expect(gained).toEqual([10])
    expect(() => t.elation.shareCertifiedBanger('b.half', (_, points) => points)).toThrow('already defined')
    t.elation.shareCertifiedBanger('bad', (_, points) => points + 1)
    expect(() => t.elation.gainCertifiedBanger('b', 5)).toThrow('must keep between 0 and 5')
  })

  it('tells a Certified Banger from other modifiers, for a kit that reacts to one ending', () => {
    const t = setup([['a', elated(1, []), 100]])
    const ended: number[] = []
    t.battle.timeline.bus.on('modifierRemoved', ({ modifier }) => t.elation.isCertifiedBanger(modifier) && ended.push(modifier.stacks))
    t.elation.start()
    t.battle.timeline.modifiers.apply({ id: 'other', target: 'a', source: 'a', duration: { turns: 1, tick: 'turnEnd' } })
    for (const serial of [1, 2]) t.battle.timeline.modifiers.tick({ unit: 'a', serial, index: serial, at: 0, cycle: 1 }, 'turnEnd')
    expect(ended).toEqual([20])
  })
})
