import { describe, expect, it } from 'vitest'
import type { EnemyProfile } from '../enemy/profile'
import type { MemberSetup } from '../battle/battle'
import { ZERO_STATS } from '../kernel/testing'
import { ChampionOfStreetwiseBoxing } from './championOfStreetwiseBoxing'
import { FiresmithOfLavaForging } from './firesmithOfLavaForging'
import { SailingTowardsASecondLife, SECOND_LIFE_SPD } from './sailingTowardsASecondLife'
import { battleOf, instanceOf, memberOf, policyOf, profile, recordingKernel, scriptedKit, watch, type Step } from './setTestKit'

const FIRE = 'Firesmith of Lava-Forging'
const BOXING = 'Champion of Streetwise Boxing'
const attack: Step = { use: 'basic' }
const quiet: Step = { use: 'basic', attack: false }

const bounceProfile: EnemyProfile = {
  ...profile,
  attacks: [...profile.attacks, { id: 'bounce', target: 'bounce', multiplier: 1, adjacentMultiplier: 0, hits: 3, energy: 0 }],
}

describe('Sailing Towards a Second Life', () => {
  const run = (be: number, superimposition = 1) => {
    let effect = be
    const { kernel } = recordingKernel(() => ({ ...ZERO_STATS, BE: effect }))
    const base: MemberSetup = memberOf('w', scriptedKit('w'), undefined, { baseSpd: 100 })
    const member: MemberSetup = {
      ...base,
      kernel: { ...base.kernel, unit: { ...base.kernel.unit, superimposition } },
      equipment: { lightCone: SailingTowardsASecondLife, sets: [] },
    }
    const battle = battleOf([member], policyOf('w', []), kernel)
    const id = `${SECOND_LIFE_SPD}:w`
    const set = (value: number) => {
      effect = value
      // The battle caches kernel answers by request: a modifier changes the state the next read is made in.
      battle.setCyreneEffect('w', false, 'w')
    }
    return { battle, id, set, has: () => battle.timeline.modifiers.has('w', id) }
  }

  it('is light cone 23027', () => {
    expect(SailingTowardsASecondLife.id).toBe('23027')
  })

  it('SPD +12% to +20% by superimposition from 150% Break Effect, on the timeline from battle start', () => {
    for (const [s, spd] of [[1, 112], [5, 120]] as const) {
      const t = run(1.5, s)
      t.battle.run()
      expect(t.has()).toBe(true)
      expect(t.battle.timeline.spd('w')).toBeCloseTo(spd, 9)
    }
  })

  it('nothing below 150%', () => {
    const t = run(1.49)
    t.battle.run()
    expect(t.has()).toBe(false)
    expect(t.battle.timeline.spd('w')).toBeCloseTo(100, 9)
  })

  it('gives both Fribbels switches', () => {
    const t = run(1)
    expect(instanceOf(t.battle, 'w', 0).attackerState!(t.battle.primary).lightConeConditionals).toEqual({ breakDmgDefShred: true, spdBuffConditional: true })
  })
})

describe('Firesmith of Lava-Forging', () => {
  const run = (script: Step[], pieces: 2 | 4 = 4) => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w', script, 100), { module: FiresmithOfLavaForging, pieces })], policyOf('w', script), kernel, {
      start: { energy: 0, skillPoints: 3, techniques: false },
    })
    const seen = watch(battle, 'w', () => instanceOf(battle, 'w').attackerState?.(battle.primary).setConditionals?.[FIRE])
    return { battle, seen }
  }
  const use = (battle: ReturnType<typeof run>['battle'], kind: 'basic' | 'ultimate', attacking = true) =>
    battle.performAction('w', kind, kind, () => {
      if (attacking) battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
    })

  it('is set 107 by Fribbels\' name', () => {
    expect([FiresmithOfLavaForging.name, FiresmithOfLavaForging.setId]).toEqual([FIRE, '107'])
  })

  it('off until an Ultimate, then on for the next attack only', () => {
    const t = run([])
    use(t.battle, 'basic')
    use(t.battle, 'ultimate')
    use(t.battle, 'basic', false)
    use(t.battle, 'basic')
    use(t.battle, 'basic')
    // Basic, the Ultimate itself, the next attack, the one after.
    expect(t.seen).toEqual([false, false, true, false])
  })

  it('a second Ultimate takes the buff and gets it again', () => {
    const t = run([])
    use(t.battle, 'ultimate')
    use(t.battle, 'ultimate')
    use(t.battle, 'basic')
    expect(t.seen).toEqual([false, true, true])
  })

  it('a teammate\'s attack does not use it up', () => {
    const t = run([])
    use(t.battle, 'ultimate')
    t.battle.timeline.bus.emit('actionUsed', { actor: 'other', action: 'basic', kind: 'basic', followUp: false, serial: 9, at: 0, cycle: 1, damage: 0, skillPointsBefore: 0, skillPointsAfter: 0, enemiesHit: [t.battle.primary], hitChance: {}, expectedEnemiesHit: 1, debuffed: [], debuffChance: {} })
    use(t.battle, 'basic')
    expect(t.seen).toEqual([false, true])
  })

  it('2 pieces have no switch', () => {
    const t = run([], 2)
    use(t.battle, 'ultimate')
    expect(instanceOf(t.battle, 'w').attackerState).toBeUndefined()
  })
})

describe('Champion of Streetwise Boxing', () => {
  const wearing = (script: Step[], pieces: 2 | 4 = 4, overrides = {}) => {
    const { kernel } = recordingKernel()
    const battle = battleOf([memberOf('w', scriptedKit('w', script), { module: ChampionOfStreetwiseBoxing, pieces })], policyOf('w', script), kernel, overrides)
    const stacks = () => instanceOf(battle, 'w').attackerState?.(battle.primary).setConditionals?.[BOXING]
    const hit = (hits: number, attack = 'strike', unit = 'w') =>
      battle.timeline.bus.emit('allyHit', { unit, enemy: battle.primary, attack, hits, damage: 0 })
    const act = (s: Step) =>
      battle.performAction('w', 'basic', 'basic', () => {
        if (s.attack !== false) battle.attack({ attacker: 'w', ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
      })
    return { battle, stacks, hit, act }
  }

  it('is set 105 by Fribbels\' name', () => {
    expect([ChampionOfStreetwiseBoxing.name, ChampionOfStreetwiseBoxing.setId]).toEqual([BOXING, '105'])
  })

  it('starts at 0, not Fribbels\' 5; one stack after each attack, none for an action that does not attack; up to 5', () => {
    const t = wearing([])
    expect(t.stacks()).toBe(0)
    t.act(quiet)
    expect(t.stacks()).toBe(0)
    for (const expected of [1, 2, 3, 4, 5, 5]) {
      t.act(attack)
      expect(t.stacks()).toBeCloseTo(expected, 9)
    }
  })

  it('a hit on the wearer is a stack at its chance; on someone else, nothing', () => {
    const t = wearing([])
    t.hit(1, 'strike', 'other')
    expect(t.stacks()).toBe(0)
    t.hit(0.5)
    expect(t.stacks()).toBeCloseTo(0.5, 9)
    t.hit(1)
    expect(t.stacks()).toBeCloseTo(1.5, 9)
  })

  it('a bounce is one trial per bounce', () => {
    const t = wearing([], 4, { profile: bounceProfile })
    t.hit(1.5, 'bounce')
    expect(t.stacks()).toBeCloseTo(1.5, 9)
  })

  it('the cap applies to each outcome, not to the mean', () => {
    const t = wearing([])
    for (let i = 0; i < 6; i++) t.hit(0.5)
    // Binomial(6, 0.5) capped at 5: 3 - P(6) x 1.
    expect(t.stacks()).toBeCloseTo(3 - 1 / 64, 9)
  })

  it('2 pieces have no menu', () => {
    const t = wearing([], 2)
    expect(instanceOf(t.battle, 'w').attackerState).toBeUndefined()
  })
})
