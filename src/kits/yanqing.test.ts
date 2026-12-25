import { describe, expect, it } from 'vitest'
import { FROZEN } from '../battle/battle'
import { Yanqing, yanqingModifierIds, yanqingScalings } from './yanqing'
import { Ally, field, levelsWith, profile, type FieldOptions } from './yanqingBatchTestKit'
import type { LevelView } from '../levels/levels'

const ids = yanqingModifierIds('yq')

function setup(eidolon = 0, options: FieldOptions = {}, levels?: LevelView, spd = 100) {
  return field([{ key: 'yq', kit: Yanqing, eidolon, stats: { baseSpd: spd }, ...(levels && { levels }) }, { key: 'a', kit: Ally }], options)
}
const sync = (t: ReturnType<typeof setup>) => t.battle.presence('yq', ids.sync)

describe('Basic ATK and Skill', () => {
  it('Basic: 100% + the 30% of B1, +20 energy, +1 SP, 30 toughness', () => {
    const t = setup()
    expect(t.damageOf(() => t.use('basic'))).toBeCloseTo(1300, 6)
    expect(t.energy()).toBe(20)
    expect(t.battle.skillPoints).toBe(4)
    expect(t.battle.enemies.toughness('enemy1')).toBe(480 - 30)
  })

  it('B1 needs an Ice Weakness and the trace', () => {
    const notWeak = setup(0, { weaknesses: ['Fire'] })
    expect(notWeak.damageOf(() => notWeak.use('basic'))).toBeCloseTo(1000, 6)
    const locked = setup(0, {}, levelsWith('1209', 0, { locked: 1 }))
    expect(locked.damageOf(() => locked.use('basic'))).toBeCloseTo(1000, 6)
  })

  it('Skill: 220%, -1 SP, +30, 60 toughness, then Soulsteel Sync; no Follow-Up from the Skill that started it', () => {
    const t = setup()
    expect(t.damageOf(() => t.use('skill'))).toBeCloseTo(2500, 6)
    expect(t.battle.skillPoints).toBe(2)
    expect(t.energy()).toBe(30)
    expect(t.battle.enemies.toughness('enemy1')).toBe(480 - 60)
    expect(sync(t)).toBe(1)
    expect(t.q('follow_ups')).toBe(0)
    expect(t.battle.party.aggro('yq')).toBeCloseTo(3 * 0.4, 9)
  })

  it('an attack that starts in Sync has a 60% Follow-Up of 50% ATK that Freezes by chance', () => {
    const t = setup()
    t.use('skill')
    const energy = t.energy()
    const toughness = t.battle.enemies.toughness('enemy1')
    // Basic 1000 + 300, Follow-Up 0.6 x (500 + 300).
    expect(t.damageOf(() => t.use('basic'))).toBeCloseTo(1300 + 480, 6)
    expect(t.q('follow_ups')).toBeCloseTo(0.6, 9)
    expect(t.energy() - energy).toBeCloseTo(20 + 6, 9)
    expect(toughness - t.battle.enemies.toughness('enemy1')).toBeCloseTo(30 + 18, 9)
    expect(t.battle.presence('enemy1', FROZEN)).toBeCloseTo(0.6, 9)
  })

  it('a Frozen enemy takes 50% ATK at the start of its turn, until the Freeze ends', () => {
    const t = setup()
    t.use('skill')
    t.use('basic')
    const start = () => t.battle.timeline.bus.emit('turnStart', { unit: 'enemy1', serial: 1, index: 1, at: 0, cycle: 1 })
    expect(t.damageOf(start)).toBeCloseTo(0.6 * 500, 6)
    t.turn('enemy1')
    expect(t.battle.presence('enemy1', FROZEN)).toBe(0)
    expect(t.damageOf(start)).toBe(0)
  })

  it('Control RES stops the Freeze', () => {
    const t = setup(0, { profile: { ...profile, controlRes: 1 } })
    t.use('skill')
    t.use('basic')
    expect(t.battle.presence('enemy1', FROZEN)).toBe(0)
  })
})

describe('Soulsteel Sync ends when he takes DMG', () => {
  const lose = (t: ReturnType<typeof setup>, hits: number, hp = true) => {
    t.enemyAttack()
    if (hp) t.battle.timeline.bus.emit('hpLost', { unit: 'yq', amount: 10, cause: 'damage', source: 'enemy1' })
    t.allyHit('yq', hits)
  }

  it('by the chance the attack reached him', () => {
    const t = setup()
    t.use('skill')
    lose(t, 0.4)
    expect(sync(t)).toBeCloseTo(0.6, 9)
    expect(t.battle.party.aggro('yq')).toBeCloseTo(3 * (1 - 0.6 * 0.6), 9)
    lose(t, 1)
    expect(sync(t)).toBe(0)
    expect(t.battle.party.aggro('yq')).toBeCloseTo(3, 9)
  })

  it('not when he loses no HP (a shield took it)', () => {
    const t = setup()
    t.use('skill')
    lose(t, 1, false)
    expect(sync(t)).toBe(1)
  })
})

describe('Ultimate', () => {
  const ready = (t: ReturnType<typeof setup>) => t.battle.party.setEnergy('yq', 140)

  it('costs 140, +5, 90 toughness, 350%; CRIT Rate up, CRIT DMG only with Sync', () => {
    const t = setup()
    ready(t)
    expect(t.damageOf(() => t.use('ultimate'))).toBeCloseTo(3800, 6)
    expect(t.energy()).toBe(5)
    expect(t.battle.enemies.toughness('enemy1')).toBe(480 - 90)
    expect(t.state().characterConditionals).toMatchObject({ ultBuffActive: true, soulsteelBuffActive: false })
  })

  it('the buff lasts to the end of the turn it is used in', () => {
    const t = setup()
    ready(t)
    t.use('ultimate')
    expect(t.battle.timeline.modifiers.get('yq', ids.ult)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: true })
    t.turn()
    expect(t.battle.presence('yq', ids.ult)).toBe(0)
  })

  it('with Sync up it can Follow-Up, and Sync then counts the running turn (script)', () => {
    const t = setup()
    t.use('skill')
    ready(t)
    t.use('ultimate')
    expect(t.q('follow_ups')).toBeCloseTo(0.6, 9)
    expect(t.battle.timeline.modifiers.get('yq', ids.sync)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: true })
  })

  it('after the Skill in the same turn, Sync ends with that turn; without the Ultimate it lasts one more turn', () => {
    /** The number of Yanqing's turn in which the first Sync expires. */
    const expiresIn = (ultimate: boolean) => {
      // A Skill when Sync is down, else a Basic ATK.
      const t = setup(0, { start_: false, policy: [
        { unit: 'yq', use: 'ultimate', when: [] },
        { unit: 'yq', use: 'skill', when: [{ what: 'yq.soulsteel', max: 0 }] },
        { unit: 'yq', use: 'basic', when: [] },
        { unit: 'a', use: 'basic', when: [] },
      ] }, undefined, 150)
      let turns = 0
      let expired: number | undefined
      t.battle.timeline.bus.on('turnStart', ({ unit }) => { if (unit === 'yq') turns += 1 })
      t.battle.timeline.bus.on('modifierRemoved', ({ modifier, reason }) => {
        if (modifier.id === ids.sync && reason === 'expired') expired ??= turns
      })
      if (ultimate) t.battle.timeline.bus.on('actionStarted', ({ action }) => { if (action === 'skill') t.battle.party.setEnergy('yq', 140) })
      t.battle.run()
      return expired
    }
    expect(expiresIn(true)).toBe(1)
    expect(expiresIn(false)).toBe(2)
  })

  it('a Sync from the Skill lasts through the next turn and ends at its end', () => {
    const t = setup()
    t.use('skill')
    expect(t.battle.timeline.modifiers.get('yq', ids.sync)!.duration).toMatchObject({ turns: 1, tick: 'turnEnd', countApplicationTurn: false })
    t.turn()
    expect(sync(t)).toBe(0)
  })

  it('cannot be used without the energy', () => {
    const t = setup()
    expect(t.battle.member('yq').instance.actions.ultimate!.canUse()).toBe(false)
    ready(t)
    expect(t.battle.member('yq').instance.actions.ultimate!.canUse()).toBe(true)
  })
})

describe('traces', () => {
  it('B3: SPD +10% for 2 turns by the chance of a CRIT Hit among the hits', () => {
    const t = setup(0, { combat: { CR: 0.5 } })
    t.use('basic')
    // 3 hits and B1's.
    const speed = t.battle.timeline.modifiers.get('yq', ids.speed)!
    expect(speed.chance).toBeCloseTo(1 - 0.5 ** 4, 9)
    expect(speed).toMatchObject({ spdPct: 0.1, duration: { turns: 2, tick: 'turnEnd' } })
    t.turn()
    expect(t.battle.presence('yq', ids.speed)).toBeGreaterThan(0)
    t.turn()
    expect(t.battle.presence('yq', ids.speed)).toBe(0)
  })

  it('B3 locked or no CRIT Rate: no SPD', () => {
    const locked = setup(0, { combat: { CR: 1 } }, levelsWith('1209', 0, { locked: 3 }))
    locked.use('basic')
    expect(locked.battle.presence('yq', ids.speed)).toBe(0)
    const none = setup()
    none.use('basic')
    expect(none.battle.presence('yq', ids.speed)).toBe(0)
  })
})

describe('eidolons', () => {
  it('E1: 60% ATK Additional DMG on a Frozen enemy, by the chance it is Frozen', () => {
    const t = setup(1)
    t.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'a', chance: 0.5 })
    expect(t.damageOf(() => t.use('basic'))).toBeCloseTo(1300 + 0.5 * 600, 6)
    const e0 = setup(0)
    e0.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'a' })
    expect(e0.damageOf(() => e0.use('basic'))).toBeCloseTo(1300, 6)
  })

  it('E2: Energy Regeneration +10% with Sync', () => {
    const t = setup(2)
    t.use('skill')
    expect(t.battle.party.get('yq').energyRegen).toBeCloseTo(0.1, 9)
    t.use('basic')
    expect(t.energy()).toBeGreaterThan(30 + 22)
    t.turn()
    expect(t.battle.party.get('yq').energyRegen).toBeCloseTo(0, 9)
    const e1 = setup(1)
    e1.use('skill')
    expect(e1.battle.party.get('yq').energyRegen).toBe(0)
  })

  it('E3 and E5 raise the levels', () => {
    expect(yanqingScalings(2)).toMatchObject({ basic: 1, skill: 2.2, ult: 3.5, chance: 0.6, followUp: 0.5, ultCd: 0.5 })
    expect(yanqingScalings(3)).toMatchObject({ basic: 1.1, skill: 2.42, ult: 3.5 })
    expect(yanqingScalings(5)).toMatchObject({ ult: 3.78, chance: 0.62, followUp: 0.55, ultCd: 0.54, talentCr: 0.21, talentCd: 0.33 })
  })

  it('E4: the RES PEN switch follows 80% HP', () => {
    const t = setup(4)
    expect(t.state().characterConditionals!.e4CurrentHp80).toBe(true)
    t.battle.party.consumeHp('yq', 200)
    expect(t.state().characterConditionals!.e4CurrentHp80).toBe(true)
    t.battle.party.consumeHp('yq', 1)
    expect(t.state().characterConditionals!.e4CurrentHp80).toBe(false)
  })
})

describe('Technique and levels', () => {
  const buff = (t: ReturnType<typeof setup>) => (t.state().injectedBuffs ?? []).filter((b) => b.label === 'Yanqing Technique')

  it('DMG +30% for 2 turns against enemies at 50% HP or more', () => {
    const t = setup(0, { techniques: true })
    expect(buff(t)).toMatchObject([{ stat: 'DMG_PERCENT', value: 0.3 }])
    t.turn()
    expect(buff(t)).toHaveLength(1)
    t.turn()
    expect(buff(t)).toHaveLength(0)
    expect(buff(setup())).toHaveLength(0)
  })

  it('not below 50% HP', () => {
    const t = setup(0, { techniques: true, profile: { ...profile, hp: 10000 } })
    t.battle.enemies.takeDamage('enemy1', 5000)
    expect(buff(t)).toHaveLength(1)
    t.battle.enemies.takeDamage('enemy1', 1)
    expect(buff(t)).toHaveLength(0)
  })

  it('a lower talent level lowers the chance and injects the CRIT difference', () => {
    const t = setup(0, {}, levelsWith('1209', 0, { ability: 'talent', level: 6 }))
    t.use('skill')
    expect(t.state().injectedBuffs!.map((b) => [b.stat, Math.round(b.value * 1000) / 1000])).toEqual([['CRIT_RATE', -0.025], ['CRIT_DMG', -0.075]])
    t.use('basic')
    expect(t.q('follow_ups')).toBeCloseTo(0.55, 9)
  })

  it('a lower Skill level lowers the multiple', () => {
    const t = setup(0, {}, levelsWith('1209', 0, { ability: 'skill', level: 6 }))
    expect(t.damageOf(() => t.use('skill'))).toBeCloseTo(1650 + 300, 6)
  })
})

describe('countdown phases: every duration drops at a turn end', () => {
  const ids = yanqingModifierIds('yq')
  const there = (t: ReturnType<typeof setup>, id: string) => () => t.battle.timeline.modifiers.has('yq', id)

  it('Soulsteel Sync (1 turn), the Ultimate buff (1), B3 SPD (2) and the Technique (2)', () => {
    const sync = setup()
    sync.use('skill')
    expect(sync.countdown(there(sync, ids.sync), 1)).toEqual([true, false])
    const ult = setup()
    ult.battle.party.setEnergy('yq', 140)
    ult.use('ultimate')
    expect(ult.countdown(there(ult, ids.ult), 1)).toEqual([true, false])
    const speed = setup(0, { combat: { CR: 0.5 } })
    speed.use('basic')
    expect(speed.countdown(there(speed, ids.speed), 2)).toEqual([true, false])
    const tech = setup(0, { techniques: true })
    expect(tech.countdown(there(tech, ids.technique), 2)).toEqual([true, false])
  })

  it('the Freeze (1 turn of the enemy)', () => {
    const t = setup()
    t.battle.applyDebuff({ id: FROZEN, target: 'enemy1', source: 'yq' })
    t.use('skill')
    t.use('basic')
    expect(t.countdown(() => t.battle.presence('enemy1', FROZEN) > 0, 1, 'enemy1')).toEqual([true, false])
  })
})
