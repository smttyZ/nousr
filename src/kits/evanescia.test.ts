import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import { Evanescia, evanesciaScalings, extraBounces, VULNERABILITY } from './evanescia'
import type { Kit } from './kit'

const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** Every hit is 1,000 damage per 100% multiple, so a damage sum reads back the multiples the kit asked for. */
const hit = () => ({ damage: 1000, scaling: 1 })
const kernel: DamageKernel = {
  actionDamage: (_request: DamageRequest) =>
    fakeResult({ BASIC: [hit()], SKILL: [hit(), hit()], ULT: [hit(), hit()], UNIQUE: [hit(), hit()], ELATION_SKILL: [hit()], BREAK: [hit()] }),
}

/** A made-up Elation teammate with the given Participant ID. */
const mate = (order: number): Kit => ({
  characterId: 'mate',
  path: 'Elation',
  element: 'Fire',
  maxEnergy: 0,
  create: () => ({ actions: {}, quantities: {}, attackerState: () => ({}), teammateState: () => ({}), elationSkill: { order, use: () => {} } }),
})

const member = (key: string, kit: Kit, eidolon: number, energyRegen = 0): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000_000, def: 1000, baseSpd: 100, energyRegen },
  kernel: { unit: { characterId: kit.characterId, lightConeId: 'x', eidolon, superimposition: 1 }, build: noBuild },
})

interface Options {
  eidolon?: number
  enemies?: number
  energy?: number
  energyRegen?: number
  mateOrder?: number
  techniques?: boolean
  /** False leaves the start of battle to the test. */
  start?: boolean
}

function setup(o: Options = {}) {
  const members = [member('ev', Evanescia, o.eidolon ?? 0, o.energyRegen), ...(o.mateOrder === undefined ? [] : [member('mate', mate(o.mateOrder), 0)])]
  const battle = new Battle({
    members,
    policy: [{ unit: 'ev', use: 'basic', when: [] }],
    profile,
    enemyCount: o.enemies ?? 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: o.energy ?? 0, skillPoints: 3, techniques: o.techniques ?? false },
    kernel,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))
  if (o.start !== false) {
    battle.elation.start()
    for (const m of battle.members) m.instance.onBattleStart?.({ techniques: o.techniques ?? false })
  }
  const kit = battle.member('ev').instance
  const enemy = battle.enemies.ids[0]!
  let serial = 0
  return {
    battle,
    kit,
    enemy,
    dealt,
    actions,
    energy: () => battle.party.get('ev').energy,
    read: (name: string) => kit.quantities![name]!(),
    banger: (unit = 'ev') => battle.elation.certifiedBanger(unit),
    total: (ability: string) => dealt.filter((d) => d.ability === ability).reduce((sum, d) => sum + d.damage, 0),
    use: (name: 'basic' | 'skill' | 'ultimate') => kit.actions[name]!.use(),
    endTurn: (unit: string) =>
      battle.timeline.modifiers.tick({ unit, serial: ++serial + 1000, index: serial, at: 0, cycle: 0, extra: false } as never, 'turnEnd'),
  }
}

describe('Evanescia: values', () => {
  it('matches the 4.7.0 text at each eidolon', () => {
    expect(evanesciaScalings(0)).toMatchObject({ basic: 1, skill: 3, skillAdjacent: 1.5, ult: 1.6, bounce: 1.2, elation: 1.1, fox: 1 })
    expect(evanesciaScalings(3)).toMatchObject({ basic: 1.1, skill: 3, ult: 1.76, bounce: 1.296, elation: 1.155 })
    expect(evanesciaScalings(5)).toMatchObject({ skill: 3.3, skillElation: 0.176, ultElation: 0.264, bounceElation: 0.308, foxElation: 0.275, elation: 1.21 })
  })

  it('bounces 1 / 2 / 4 more times with 3+ / 2 / 1 enemies', () => {
    expect([1, 2, 3, 5].map(extraBounces)).toEqual([4, 2, 1, 1])
  })
})

describe('Evanescia: Talent', () => {
  it('starts the fight with 20 Certified Banger from the path, which is 20 energy', () => {
    const t = setup()
    expect(t.banger()).toBe(20)
    expect(t.energy()).toBe(20)
    expect(t.read('master_fox_energy')).toBe(20)
  })

  it('turns energy into Certified Banger without echoing it back', () => {
    const t = setup()
    t.use('basic')
    expect(t.energy()).toBe(40)
    expect(t.banger()).toBe(40)
    expect(t.battle.skillPoints).toBe(4)
  })

  it('turns Certified Banger into at most 100 energy a gain, scaled by Energy Regeneration Rate', () => {
    const t = setup()
    t.battle.elation.gainCertifiedBanger('ev', 250)
    expect(t.energy()).toBe(120)
    expect(t.banger()).toBe(270)
    const r = setup({ energyRegen: 0.5 })
    expect(r.energy()).toBe(30)
  })

  it('counts at most 240 of one gain toward Master Fox', () => {
    const t = setup()
    t.battle.party.gainEnergy('ev', 400, { fixed: true })
    expect(t.read('master_fox_energy')).toBe(260)
  })

  it('turns the energy held at the start into Certified Banger and Master Fox count', () => {
    const t = setup({ energy: 0.5 })
    expect(t.banger()).toBe(260)
    expect(t.read('master_fox_energy')).toBe(260)
    expect(t.energy()).toBe(260)
  })

  it('gets 20 Certified Banger from the Technique', () => {
    expect(setup({ techniques: true }).banger()).toBe(40)
  })
})

describe('Evanescia: Master Fox', () => {
  it('attacks after the action that filled the count, with the vulnerability already on', () => {
    const t = setup()
    t.battle.party.gainEnergy('ev', 210, { fixed: true })
    const vulnerableAtHit: boolean[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'UNIQUE') vulnerableAtHit.push(t.battle.timeline.modifiers.has(t.enemy, VULNERABILITY))
    })
    t.use('basic')
    expect(t.actions.map((a) => [a.action, a.kind])).toEqual([['basic', 'basic'], ['master_fox', 'followUp']])
    expect(vulnerableAtHit).toEqual([true])
    expect(t.total('UNIQUE')).toBeCloseTo(1250, 6)
    expect(t.read('master_fox_energy')).toBe(20 + 210 + 20 - 240 + 10)
    expect(t.energy()).toBe(260)
  })

  it('does not attack below 240', () => {
    const t = setup()
    t.battle.party.gainEnergy('ev', 199, { fixed: true })
    t.use('basic')
    expect(t.read('master_fox_energy')).toBe(239)
    expect(t.actions).toHaveLength(1)
  })

  it('leaves 12% vulnerability for 3 of the enemy turns, counted at their end', () => {
    const t = setup()
    t.battle.party.gainEnergy('ev', 220, { fixed: true })
    t.use('basic')
    for (let n = 0; n < 2; n++) t.endTurn(t.enemy)
    expect(t.battle.timeline.modifiers.has(t.enemy, VULNERABILITY)).toBe(true)
    expect(t.kit.teammateState(t.battle.member('ev'), t.enemy)).toEqual({ characterConditionals: { masterFoxVuln: true } })
    t.endTurn(t.enemy)
    expect(t.battle.timeline.modifiers.has(t.enemy, VULNERABILITY)).toBe(false)
  })

  it('at E1 uses the Elation Skill once afterwards, with the team Punchline', () => {
    const t = setup({ eidolon: 1 })
    t.battle.elation.gainPunchline(29)
    t.battle.party.gainEnergy('ev', 220, { fixed: true })
    const seen: number[] = []
    t.battle.timeline.bus.on('damageDealt', (d) => {
      if (d.ability === 'ELATION_SKILL') seen.push(t.kit.attackerState(t.enemy).characterConditionals!.punchlineStacks as number)
    })
    t.use('basic')
    expect(t.actions.map((a) => a.action)).toEqual(['basic', 'master_fox', 'elation_skill'])
    expect(seen).toEqual([30])
    const e0 = setup()
    e0.battle.party.gainEnergy('ev', 220, { fixed: true })
    e0.use('basic')
    expect(e0.actions.map((a) => a.action)).toEqual(['basic', 'master_fox'])
  })
})

describe('Evanescia: abilities', () => {
  it('Skill: 30 energy, 1 SP, 10 Punchline after the damage, and the Elation hit while she holds Certified Banger', () => {
    const t = setup()
    const before = t.battle.elation.punchline
    const atHit: number[] = []
    t.battle.timeline.bus.on('damageDealt', () => atHit.push(t.battle.elation.punchline))
    t.use('skill')
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(50)
    expect(t.battle.elation.punchline).toBe(before + 10)
    expect(atHit[0]).toBe(before)
    expect(t.total('SKILL')).toBeCloseTo(3160, 6)
  })

  it('Skill on three enemies: 150% and the same Elation on the adjacent', () => {
    const t = setup({ enemies: 3 })
    t.use('skill')
    expect(t.total('SKILL')).toBeCloseTo(1000 * (3 + 2 * 1.5 + 3 * 0.16), 6)
  })

  it('Ultimate: costs 240, gives 5, and bounces 9 times on one enemy with one Elation hit each', () => {
    const t = setup()
    t.battle.party.setEnergy('ev', 300)
    expect(t.kit.actions.ultimate!.canUse()).toBe(true)
    t.use('ultimate')
    expect(t.energy()).toBe(65)
    expect(t.total('ULT')).toBeCloseTo(1000 * (1.6 + 9 * 1.2 + 0.24 + 9 * 0.28), 6)
    t.battle.party.setEnergy('ev', 239)
    expect(t.kit.actions.ultimate!.canUse()).toBe(false)
  })

  it('Ultimate on three enemies: 6 bounces', () => {
    const t = setup({ enemies: 3 })
    t.battle.party.setEnergy('ev', 240)
    t.use('ultimate')
    expect(t.total('ULT')).toBeCloseTo(1000 * (3 * 1.6 + 6 * 1.2 + 3 * 0.24 + 6 * 0.28), 6)
  })

  it('has no Elation hit without Certified Banger', () => {
    const t = setup()
    for (let n = 0; n < 2; n++) t.endTurn('ev')
    expect(t.banger()).toBe(0)
    t.battle.party.setEnergy('ev', 240)
    t.use('ultimate')
    // The 5 energy of the Ultimate is 5 Certified Banger again, so the Elation hits are back.
    expect(t.banger()).toBe(5)
    const bare = setup()
    for (let n = 0; n < 2; n++) bare.endTurn('ev')
    expect(bare.kit.attackerState(bare.enemy).characterConditionals).toMatchObject({ certifiedBanger: false, certifiedBangerStacks: 0, punchlineStacks: 0 })
  })

  it('Elation Skill: ID 146, 110% on all, 5 energy and 5 more Certified Banger, 10 more at E1', () => {
    for (const [eidolon, gained] of [[0, 10], [1, 20]] as const) {
      const t = setup({ eidolon })
      expect(t.kit.elationSkill!.order).toBe(146)
      t.battle.elation.useElationSkill('ev', 40)
      expect(t.banger()).toBe(20 + gained)
      expect(t.total('ELATION_SKILL')).toBeCloseTo(1100, 6)
      // 5 energy from the Skill, and the other Certified Banger comes back as energy.
      expect(t.energy()).toBe(20 + gained)
    }
  })
})

describe('Evanescia: teammates', () => {
  it('B1: half of what a teammate with a lower Participant ID gains, and another half of that at E2', () => {
    for (const [eidolon, gained] of [[0, 50], [2, 75]] as const) {
      const t = setup({ eidolon, mateOrder: 104 })
      const before = t.banger()
      const mate = t.banger('mate')
      t.battle.elation.gainCertifiedBanger('mate', 100)
      expect(t.banger()).toBe(before + gained)
      // It is converted: the teammate keeps the other half, whatever E2 adds for her.
      expect(t.banger('mate')).toBe(mate + 50)
    }
  })

  it('B1: nothing once she is downed', () => {
    const t = setup({ mateOrder: 104 })
    const mate = t.banger('mate')
    t.battle.party.takeDamage('ev', 1e12, t.enemy)
    t.battle.elation.gainCertifiedBanger('mate', 100)
    expect(t.banger('mate')).toBe(mate + 100)
  })

  it('B1: nothing for a higher Participant ID', () => {
    const t = setup({ mateOrder: 156 })
    const before = t.banger()
    t.battle.elation.gainCertifiedBanger('mate', 100)
    expect(t.banger()).toBe(before)
    expect(t.banger('mate')).toBe(120)
  })

  it('B3: nothing when another state of a teammate runs out', () => {
    const t = setup({ mateOrder: 156 })
    t.battle.timeline.modifiers.apply({ id: 'other', target: 'mate', source: 'mate', stacks: 100 })
    const before = t.banger()
    t.battle.timeline.modifiers.remove('mate', 'other')
    expect(t.banger()).toBe(before)
  })

  it('B3: half of a teammate Certified Banger that runs out, all of that once more at E2', () => {
    for (const [eidolon, gained] of [[0, 50], [2, 100]] as const) {
      const t = setup({ eidolon, mateOrder: 156 })
      // The 20 from the start of battle would run out with it.
      t.endTurn('mate')
      t.battle.elation.gainCertifiedBanger('mate', 100)
      t.endTurn('mate')
      const before = t.banger()
      t.endTurn('mate')
      expect(t.banger()).toBe(before + gained)
    }
  })
})

describe('Evanescia: E6', () => {
  it('keeps her Certified Banger one turn longer, a teammate keeps 2', () => {
    const t = setup({ eidolon: 6, mateOrder: 156 })
    t.endTurn('ev')
    t.endTurn('ev')
    expect(t.banger()).toBeGreaterThan(0)
    t.endTurn('ev')
    expect(t.banger()).toBe(0)
    t.endTurn('mate')
    t.endTurn('mate')
    expect(t.banger('mate')).toBe(0)
    const e0 = setup()
    e0.endTurn('ev')
    e0.endTurn('ev')
    expect(e0.banger()).toBe(0)
  })

  it('gives 120 fixed energy on the 1st and 5th Ultimate only', () => {
    const t = setup({ eidolon: 6, energyRegen: 0.5 })
    const after: number[] = []
    for (let n = 0; n < 5; n++) {
      t.battle.party.setEnergy('ev', 240)
      t.use('ultimate')
      after.push(t.read('ultimates') as number, t.energy() > 100 ? 1 : 0)
    }
    expect(after).toEqual([1, 1, 2, 0, 3, 0, 4, 0, 5, 1])
  })
})

describe('Evanescia: Innate Trace while ascended', () => {
  const ascend = (t: ReturnType<typeof setup>, level: 1 | 2) => t.battle.elation.setAscension('test', { level, refund: 0.1 })
  const ult = (t: ReturnType<typeof setup>) => {
    const before = t.total('ULT')
    t.battle.party.setEnergy('ev', 240)
    t.use('ultimate')
    return t.total('ULT') - before
  }
  const plain = 1000 * (1.6 + 9 * 1.2 + 0.24 + 9 * 0.28)

  it('raises the next Ultimate by 75% (150% at level 2) after 480 Certified Banger, once', () => {
    for (const [level, boost] of [[1, 1.75], [2, 2.5]] as const) {
      const t = setup()
      ascend(t, level)
      t.battle.elation.gainCertifiedBanger('ev', 479)
      expect(t.read('ultimate_boost')).toBe(false)
      t.battle.elation.gainCertifiedBanger('ev', 1000)
      expect(t.read('ultimate_boost')).toBe(true)
      expect(ult(t)).toBeCloseTo(plain * boost, 6)
      expect(ult(t)).toBeCloseTo(plain, 6)
    }
  })

  it('does nothing when the path is not ascended', () => {
    const t = setup()
    t.battle.elation.gainCertifiedBanger('ev', 1000)
    expect(ult(t)).toBeCloseTo(plain, 6)
  })

  it('stores overflow energy up to 60 / 240 and gives it back after the Ultimate with no Certified Banger', () => {
    for (const [level, stored] of [[1, 60], [2, 240]] as const) {
      const t = setup()
      ascend(t, level)
      t.battle.party.setEnergy('ev', 480)
      t.battle.party.gainEnergy('ev', 1000, { fixed: true })
      expect(t.read('overflow_energy')).toBe(stored)
      const before = t.banger()
      t.use('ultimate')
      // 480 - 240 + 5 (the Ultimate, also 5 Certified Banger) + the stored energy.
      expect(t.energy()).toBe(Math.min(480, 245 + stored))
      expect(t.banger()).toBe(before + 5)
      // At level 2 the 240 given back overshoots the cap by 5, and Master Fox's 10 energy then overflows too.
      expect(t.read('overflow_energy')).toBe(level === 1 ? 0 : 15)
    }
  })

  it('gives the stored energy back as a fixed amount, whatever the Energy Regeneration Rate', () => {
    const t = setup({ energyRegen: 0.5 })
    ascend(t, 1)
    t.battle.party.setEnergy('ev', 480)
    t.battle.party.gainEnergy('ev', 1000, { fixed: true })
    t.use('ultimate')
    expect(t.energy()).toBe(240 + 7.5 + 60)
  })

  it('drops the stored overflow when the ascension ends', () => {
    const t = setup()
    ascend(t, 1)
    t.battle.party.setEnergy('ev', 480)
    t.battle.party.gainEnergy('ev', 30, { fixed: true })
    t.battle.elation.setAscension('test', undefined)
    expect(t.read('overflow_energy')).toBe(0)
  })
})

describe('Evanescia: in a battle', () => {
  it('opens with Master Fox at half energy and runs a cycle', () => {
    const t = setup({ energy: 0.5, start: false })
    t.battle.run()
    expect(t.actions.some((a) => a.action === 'master_fox')).toBe(true)
  })
})
