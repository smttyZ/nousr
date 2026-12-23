import { describe, expect, it } from 'vitest'
import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents, TurnInfo } from '../engine/events'
import { loadEnemyProfile } from '../enemy/profile'
import type { Kit } from '../kits/kit'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, KernelBuild } from '../kernel/types'
import { EchoesOfTheCoffin } from './echoesOfTheCoffin'
import type { LightConeModule } from './equipment'
import { TimeWaitsForNoOne } from './timeWaitsForNoOne'
import { WarmthShortensColdNights } from './warmthShortensColdNights'

const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild: KernelBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }
const OHB = 0.5

const kernel: DamageKernel = {
  actionDamage: () => fakeResult({ BASIC: [{ damage: 1000, scaling: 1 }], BREAK: [{ damage: 1000, scaling: 1 }] }, { ...ZERO_STATS, OHB }),
}

const kit = (path: Path): Kit => ({
  characterId: 'x',
  path,
  element: 'Fire',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (kind: 'basic' | 'skill' | 'ultimate' | 'trigger', shape: 'single' | 'aoe' | 'none') => () =>
      battle.performAction(self.key, kind, kind, () => {
        if (shape !== 'none') battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape, scaling: 1, hit: 0 }] })
      })
    return {
      actions: {
        basic: { kind: 'basic', canUse: () => true, use: act('basic', 'single') },
        sweep: { kind: 'basic', canUse: () => true, use: act('basic', 'aoe') },
        skill: { kind: 'skill', canUse: () => true, use: act('skill', 'none') },
        ultimate: { kind: 'ultimate', canUse: () => true, use: act('ultimate', 'none') },
        trigger: { kind: 'basic', canUse: () => true, use: act('trigger', 'none') },
        idle: { kind: 'basic', canUse: () => true, use: act('basic', 'none') },
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

function setup(lightCone: LightConeModule, options: { path?: Path, level?: number, enemyCount?: number } = {}) {
  const member = (key: string, path: Path, equipment?: LightConeModule): MemberSetup => ({
    key,
    kit: kit(path),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: key === 'w' ? 8000 : 10_000, def: 1000, baseSpd: 1 },
    kernel: { unit: { characterId: key, lightConeId: equipment?.id ?? 'none', eidolon: 0, superimposition: options.level ?? 1 }, build: noBuild },
    ...(equipment && { equipment: { lightCone: equipment, sets: [] } }),
  })
  const battle = new Battle({
    members: [member('w', options.path ?? 'Abundance', lightCone), member('a', 'Harmony')],
    policy: [{ unit: 'w', use: 'idle', when: [] }, { unit: 'a', use: 'idle', when: [] }],
    profile,
    enemyCount: options.enemyCount ?? 1,
    weaknesses: 'all',
    cycles: 10,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const healed: EngineEvents['healed'][] = []
  const flat: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('healed', (h) => healed.push(h))
  battle.timeline.bus.on('damageDealt', (d) => d.kind === 'FLAT' && flat.push(d))
  const act = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  const stepUntil = (unit: string, during?: () => void): TurnInfo => {
    for (let i = 0; i < 2000; i++) {
      let seen: TurnInfo | undefined
      battle.timeline.step((turn) => {
        seen = turn
        if (turn.unit === unit) during?.()
        ;(battle as unknown as { takeTurn(t: TurnInfo): void }).takeTurn(turn)
      })
      if (seen?.unit === unit) return seen
    }
    throw new Error(`${unit} took no turn`)
  }
  return { battle, healed, flat, act, stepUntil }
}

describe('Echoes of the Coffin', () => {
  const energy = (t: ReturnType<typeof setup>) => t.battle.party.get('w').energy
  const spd = (t: ReturnType<typeof setup>, who: string) => t.battle.timeline.modifiers.spdFlat(who)

  it('3 to 5 Energy per enemy hit by the wearer, at most 3', () => {
    for (const [level, per] of [[1, 3], [5, 5]] as const) {
      const t = setup(EchoesOfTheCoffin, { level, enemyCount: 5 })
      t.act('w', 'basic')
      expect(energy(t)).toBeCloseTo(per, 9)
      t.act('w', 'sweep')
      expect(energy(t)).toBeCloseTo(4 * per, 9)
    }
    const t = setup(EchoesOfTheCoffin)
    t.act('a', 'basic')
    expect(energy(t)).toBe(0)
  })

  it('after the Ultimate all allies have SPD +12 (20) for 1 turn of their own', () => {
    for (const [level, flat] of [[1, 12], [5, 20]] as const) {
      const t = setup(EchoesOfTheCoffin, { level })
      t.act('w', 'skill')
      expect(spd(t, 'a')).toBe(0)
      t.act('w', 'ultimate')
      expect([spd(t, 'w'), spd(t, 'a')]).toEqual([flat, flat])
      t.stepUntil('a')
      expect(spd(t, 'a')).toBe(0)
    }
  })

  it('does not count the turn it went on', () => {
    const t = setup(EchoesOfTheCoffin)
    t.stepUntil('w', () => t.act('w', 'ultimate'))
    expect(spd(t, 'w')).toBe(12)
    t.stepUntil('w')
    expect(spd(t, 'w')).toBe(0)
  })

  it('does nothing on another Path', () => {
    const t = setup(EchoesOfTheCoffin, { path: 'Harmony' })
    t.act('w', 'basic')
    t.act('w', 'ultimate')
    expect(energy(t)).toBe(0)
    expect(spd(t, 'a')).toBe(0)
  })

  it('counts its turn down at the end: the SPD holds through the ally\'s next turn', () => {
    const t = setup(EchoesOfTheCoffin)
    t.act('w', 'ultimate')
    let during = 0
    t.stepUntil('a', () => {
      during = spd(t, 'a')
    })
    expect(during).toBe(12)
  })
})

describe('Time Waits for No One', () => {
  /** Puts 1,000 of healing on the record: 400 restored and 600 over. */
  const record = (t: ReturnType<typeof setup>) => {
    t.battle.party.takeDamage('a', 400, 'enemy1')
    t.battle.party.heal('a', 1000, 'w')
  }

  it('deals 36% (60%) of the record, overheal included, on an ally\'s attack, once per turn of the wearer', () => {
    for (const [level, share] of [[1, 0.36], [5, 0.6]] as const) {
      const t = setup(TimeWaitsForNoOne, { level })
      record(t)
      t.act('a', 'basic')
      expect(t.flat).toHaveLength(0)
      t.stepUntil('w')
      t.act('a', 'basic')
      expect(t.flat.map((d) => [d.attacker, d.damage])).toEqual([['w', expect.closeTo(1000 * share, 6)]])
      record(t)
      t.act('a', 'basic')
      expect(t.flat).toHaveLength(1)
      t.stepUntil('w')
      t.act('a', 'basic')
      expect(t.flat).toHaveLength(2)
      expect(t.flat[1]!.damage).toBeCloseTo(1000 * share, 6)
    }
  })

  it('splits it over the enemies hit; another source\'s healing and a trigger do not count', () => {
    const t = setup(TimeWaitsForNoOne, { enemyCount: 3 })
    t.stepUntil('w')
    t.battle.party.heal('a', 500, 'a')
    t.act('a', 'sweep')
    expect(t.flat).toHaveLength(0)
    record(t)
    t.act('a', 'trigger')
    expect(t.flat).toHaveLength(0)
    t.act('a', 'sweep')
    expect(t.flat.map((d) => d.damage)).toEqual([120, 120, 120].map((v) => expect.closeTo(v, 6)))
  })

  it('does nothing on another Path', () => {
    const t = setup(TimeWaitsForNoOne, { path: 'Harmony' })
    record(t)
    t.stepUntil('w')
    t.act('a', 'basic')
    expect(t.flat).toHaveLength(0)
  })
})

describe('Warmth Shortens Cold Nights', () => {
  it('after a Basic ATK or Skill, heals every ally for 2% (4%) of its own Max HP with the wearer\'s Outgoing Healing', () => {
    for (const [level, share] of [[1, 0.02], [5, 0.04]] as const) {
      for (const action of ['basic', 'skill']) {
        const t = setup(WarmthShortensColdNights, { level })
        t.act('w', action)
        expect(t.healed.map((h) => [h.unit, h.amount + h.overheal])).toEqual([
          ['w', expect.closeTo(8000 * share * 1.5, 6)],
          ['a', expect.closeTo(10_000 * share * 1.5, 6)],
        ])
      }
    }
  })

  it('not after an Ultimate, a trigger or an ally\'s action, nor on another Path', () => {
    const t = setup(WarmthShortensColdNights)
    t.act('w', 'ultimate')
    t.act('w', 'trigger')
    t.act('a', 'basic')
    expect(t.healed).toHaveLength(0)
    const other = setup(WarmthShortensColdNights, { path: 'Harmony' })
    other.act('w', 'basic')
    expect(other.healed).toHaveLength(0)
  })
})
