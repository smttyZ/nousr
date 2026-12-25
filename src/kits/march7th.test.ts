import { describe, expect, it } from 'vitest'
import { FROZEN } from '../battle/battle'
import { MARCH_E2_SHIELD, MARCH_SHIELD, March7th, march7thScalings } from './march7th'
import { Ally, field, levelsWith, profile, type FieldOptions } from './yanqingBatchTestKit'
import type { LevelView } from '../levels/levels'

function setup(eidolon = 0, options: FieldOptions = {}, levels?: LevelView) {
  return field(
    [{ key: 'm7', kit: March7th, eidolon, ...(levels && { levels }) }, { key: 'a', kit: Ally }, { key: 'b', kit: Ally }],
    { combat: { ATK: 2000, DEF: 1000 }, ...options },
  )
}
type T = ReturnType<typeof setup>
const shield = (t: T, on = 'a') => t.battle.party.shieldOf(on, MARCH_SHIELD)
/** One enemy attack on the given allies, each with its chance. */
const attacked = (t: T, hits: Record<string, number>, attack = 'strike') => {
  t.enemyAttack(attack)
  for (const [unit, p] of Object.entries(hits)) t.allyHit(unit, p, attack)
}

describe('Basic ATK and Skill', () => {
  it('Basic: 100%, +20, +1 SP, 30 toughness', () => {
    const t = setup()
    expect(t.damageOf(() => t.use('basic'))).toBeCloseTo(1000, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.toughness('enemy1')).toBe(450)
  })

  it('Skill: a shield of 57% DEF + 760 and +500% aggro, -1 SP, +30', () => {
    const t = setup()
    t.use('skill', 'a')
    expect(shield(t)).toBeCloseTo(1330, 6)
    expect(t.battle.party.aggro('a')).toBeCloseTo(4 * 6, 9)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
  })

  it('needs a standing ally as its target', () => {
    const t = setup()
    expect(() => t.use('skill')).toThrow(/needs a target/)
    expect(() => t.use('skill', 'enemy1')).toThrow(/not an ally/)
  })

  it('no aggro on an ally below 30% HP; at 30% there is', () => {
    const low = setup()
    low.battle.party.consumeHp('a', 701)
    low.use('skill', 'a')
    expect(low.battle.party.aggro('a')).toBeCloseTo(4, 9)
    const at = setup()
    at.battle.party.consumeHp('a', 700)
    at.use('skill', 'a')
    expect(at.battle.party.aggro('a')).toBeCloseTo(24, 9)
  })

  it('lasts 4 turns of the ally with B2, 3 without, counted at the turn end', () => {
    for (const [levels, turns] of [[undefined, 4], [levelsWith('1001', 0, { locked: 2 }), 3]] as const) {
      const t = setup(0, {}, levels)
      t.use('skill', 'a')
      for (let i = 1; i < turns; i++) t.turn('a')
      expect(shield(t)).toBeGreaterThan(0)
      t.turn('a')
      expect(shield(t)).toBe(0)
      expect(t.battle.party.aggro('a')).toBeCloseTo(4, 9)
    }
  })

  it('a shield used up takes its aggro with it', () => {
    const t = setup()
    t.use('skill', 'a')
    t.enemyAttack()
    t.battle.party.takeDamage('a', 5000, 'enemy1')
    t.allyHit('a')
    expect(t.battle.party.aggro('a')).toBeCloseTo(4, 9)
    // Shielded when the attack began, so it still Counters.
    expect(t.q('counters')).toBe(1)
  })

  it('E5 and a lower Skill level change the shield', () => {
    const five = setup(5)
    five.use('skill', 'a')
    expect(shield(five)).toBeCloseTo(608 + 845.5, 6)
    const six = setup(0, {}, levelsWith('1001', 0, { ability: 'skill', level: 6 }))
    six.use('skill', 'a')
    expect(shield(six)).toBeCloseTo(494 + 589, 6)
  })
})

describe('Counter', () => {
  it('after a shielded ally is attacked, by the chance: 100%, +10, 30 toughness', () => {
    const t = setup()
    t.use('skill', 'a')
    const energy = t.energy()
    expect(t.damageOf(() => attacked(t, { a: 0.5 }))).toBeCloseTo(500, 6)
    expect(t.energy() - energy).toBeCloseTo(5, 9)
    expect(t.battle.enemies.toughness('enemy1')).toBe(465)
    expect(t.q('counters_left')).toBeCloseTo(1.5, 9)
  })

  it('is a Follow-Up ATK', () => {
    const t = setup()
    const actions: boolean[] = []
    t.battle.timeline.bus.on('actionUsed', (a) => { if (a.action === 'counter') actions.push(a.followUp) })
    t.use('skill', 'a')
    attacked(t, { a: 1 })
    expect(actions).toEqual([true])
  })

  it('not for an ally without a shield', () => {
    const t = setup()
    t.use('skill', 'a')
    expect(t.damageOf(() => attacked(t, { b: 1 }))).toBe(0)
  })

  it('2 per turn (E4: 3), refilled at the end of her turn', () => {
    for (const [eidolon, limit] of [[0, 2], [4, 3]] as const) {
      const t = setup(eidolon)
      t.use('skill', 'a')
      for (let i = 0; i < 5; i++) attacked(t, { a: 1 })
      expect(t.q('counters')).toBeCloseTo(limit, 9)
      t.turn('a')
      expect(t.q('counters_left')).toBeCloseTo(0, 9)
      t.turn('m7')
      expect(t.q('counters_left')).toBeCloseTo(limit, 9)
    }
  })

  it('one per enemy attack, however many shielded allies it reaches', () => {
    const t = setup()
    t.use('skill', 'a')
    t.use('skill', 'b')
    attacked(t, { a: 1, b: 1 }, 'sweep')
    expect(t.q('counters')).toBeCloseTo(1, 9)
  })

  it('a blast or bounce that may reach two shielded allies Counters by the chance of at least one', () => {
    const t = setup()
    t.use('skill', 'a')
    t.use('skill', 'b')
    attacked(t, { a: 0.5, b: 0.5 }, 'sweep')
    expect(t.q('counters')).toBeCloseTo(0.75, 9)
  })

  it('a single-target attack adds the chances of the shielded allies', () => {
    const t = setup()
    t.use('skill', 'a')
    t.use('skill', 'b')
    const single = profile.attacks.find((a) => a.target === 'single')!.id
    attacked(t, { a: 0.4, b: 0.4 }, single)
    expect(t.q('counters')).toBeCloseTo(0.8, 9)
  })

  it('E4 adds 30% of DEF: the kernel is asked for the whole of Fribbels multiple', () => {
    const t = setup(4)
    t.use('skill', 'a')
    expect(t.damageOf(() => attacked(t, { a: 1 }))).toBeCloseTo(1300, 6)
  })

  it('a lower talent lowers only the ATK part', () => {
    const plain = setup(0, {}, levelsWith('1001', 0, { ability: 'talent', level: 6 }))
    plain.use('skill', 'a')
    expect(plain.damageOf(() => attacked(plain, { a: 1 }))).toBeCloseTo(750, 6)
    const t = setup(4, {}, levelsWith('1001', 4, { ability: 'talent', level: 6 }))
    t.use('skill', 'a')
    // Real (0.75 x 2000 + 0.3 x 1000) over Fribbels' (1 x 2000 + 0.3 x 1000), of the 1300 asked at full level.
    expect(t.damageOf(() => attacked(t, { a: 1 }))).toBeCloseTo(1300 * (1800 / 2300), 6)
  })
})

describe('Ultimate and Freeze', () => {
  const ult = (t: T) => {
    t.battle.party.setEnergy('m7', 120)
    t.use('ultimate')
  }

  it('150% and 60 toughness to every enemy, +5, and a Freeze', () => {
    const t = setup(0, { enemyCount: 3 })
    expect(t.damageOf(() => ult(t))).toBeCloseTo(4500, 6)
    expect(t.energy()).toBe(5)
    for (const enemy of t.battle.enemies.ids) {
      expect(t.battle.enemies.toughness(enemy)).toBe(420)
      expect(t.battle.presence(enemy, FROZEN)).toBe(1)
      expect(t.battle.enemies.isFrozen(enemy)).toBe(true)
    }
  })

  it('a Frozen enemy takes 60% ATK at the start of its turn, until the Freeze ends', () => {
    const t = setup()
    ult(t)
    const start = () => t.battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.damageOf(start)).toBeCloseTo(600, 6)
    t.turn('enemy1')
    expect(t.damageOf(start)).toBe(0)
  })

  it('E1: +6 energy per enemy that was not Frozen', () => {
    const t = setup(1, { enemyCount: 3 })
    ult(t)
    expect(t.energy()).toBeCloseTo(5 + 18, 9)
    ult(t)
    expect(t.energy()).toBeCloseTo(5, 9)
    const half = setup(1)
    half.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'a', chance: 0.25 })
    ult(half)
    expect(half.energy()).toBeCloseTo(5 + 4.5, 9)
  })

  it('E1 counts an enemy the Ultimate itself breaks', () => {
    const t = setup(1, { profile: { ...profile, toughness: 30 } })
    const attacker = t.battle.member('m7')
    expect(attacker.kit.element).toBe('Ice')
    ult(t)
    expect(t.energy()).toBeCloseTo(11, 9)
  })

  it('E3: 162% and 66% Frozen DMG', () => {
    const t = setup(3)
    expect(t.damageOf(() => ult(t))).toBeCloseTo(1620, 6)
    expect(march7thScalings(3)).toMatchObject({ basic: 1.1, frozen: 0.66, counter: 1 })
  })

  it('Control RES stops the Freeze and E1', () => {
    const t = setup(1, { profile: { ...profile, controlRes: 1 } })
    ult(t)
    expect(t.battle.presence('enemy1', FROZEN)).toBe(0)
    expect(t.energy()).toBe(5)
  })
})

describe('E2, E6 and the Technique', () => {
  it('E2: a shield of 24% DEF + 320 on the lowest HP% ally for 3 turns, the first on a tie, with no aggro', () => {
    const t = setup(2)
    expect(t.battle.party.shieldOf('m7', MARCH_E2_SHIELD)).toBeCloseTo(560, 6)
    expect(t.battle.party.aggro('m7')).toBeCloseTo(6, 9)
    t.turn('m7')
    t.turn('m7')
    expect(t.battle.party.shieldOf('m7', MARCH_E2_SHIELD)).toBeGreaterThan(0)
    t.turn('m7')
    expect(t.battle.party.shieldOf('m7', MARCH_E2_SHIELD)).toBe(0)
    const low = setup(2, { start_: false })
    low.battle.party.consumeHp('b', 100)
    low.battle.member('m7').instance.onBattleStart!({ techniques: false })
    expect(low.battle.party.shieldOf('b', MARCH_E2_SHIELD)).toBeCloseTo(560, 6)
    expect(low.battle.party.shieldOf('m7', MARCH_E2_SHIELD)).toBe(0)
  })

  it('E6: the Skill-shielded ally heals 4% + 106 at the start of its turn', () => {
    for (const [eidolon, healed] of [[6, 146], [5, 0]] as const) {
      const t = setup(eidolon)
      t.battle.party.consumeHp('a', 500)
      t.use('skill', 'a')
      t.turn('a')
      expect(t.battle.party.get('a').hp).toBeCloseTo(500 + healed, 6)
    }
  })

  it('Technique: 60 toughness, a Freeze on the primary enemy, 50% ATK Frozen DMG, no damage of its own', () => {
    const t = setup(0, { techniques: true, enemyCount: 3 })
    expect(t.total()).toBe(0)
    expect(t.battle.enemies.toughness(t.battle.primary)).toBe(420)
    expect(t.battle.enemies.ids.filter((e) => t.battle.enemies.isFrozen(e))).toEqual([t.battle.primary])
    const start = () => t.battle.timeline.bus.emit('turnStart', { unit: t.battle.primary, serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.damageOf(start)).toBeCloseTo(500, 6)
  })

  it('no Technique, no Freeze', () => {
    expect(setup().battle.enemies.isFrozen('enemy1')).toBe(false)
  })
})

describe('countdown phases: every duration drops at a turn end', () => {
  it('the Skill shield (4 turns), the E2 shield (3) and the Freeze (1)', () => {
    const skill = setup()
    skill.use('skill', 'a')
    expect(skill.countdown(() => shield(skill) > 0, 4, 'a')).toEqual([true, false])
    const e2 = setup(2)
    expect(e2.countdown(() => e2.battle.party.shieldOf('m7', MARCH_E2_SHIELD) > 0, 3, 'm7')).toEqual([true, false])
    const ice = setup()
    ice.battle.party.setEnergy('m7', 120)
    ice.use('ultimate')
    expect(ice.countdown(() => ice.battle.presence('enemy1', FROZEN) > 0, 1, 'enemy1')).toEqual([true, false])
  })
})
