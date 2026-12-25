import { beforeAll, describe, expect, it } from 'vitest'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import { loadEnemyProfile } from '../../enemy/profile'
import { HeroOfTriumphantSong } from '../../equipment/heroOfTriumphantSong'
import { RutilantArena } from '../../equipment/rutilantArena'
import { TimeWovenIntoGold } from '../../equipment/timeWovenIntoGold'
import { Aglaea } from '../../kits/aglaea'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, ConditionalValues, DamageRequest, InjectedBuff, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Aglaea through the real kernel: her multiples are the ones the kit asks, injected SPD drives her ATK conversion (the kit
 * relies on it), the light cone and set switches do what the modules assume, and a battle on the standard build runs with the
 * kernel's SPD equal to the timeline's at every attack.
 */

const profile = loadEnemyProfile('generic-moc')
const ENEMY = { count: 1, level: profile.level, maxToughness: profile.toughness, resistance: profile.res, elementalWeak: true, weaknessBroken: false }

let kernel: FribbelsKernel
let build: BenchmarkBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1402', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

const unit = (eidolon: number): KernelUnit => ({ characterId: '1402', lightConeId: '23036', eidolon, superimposition: 1 })

interface Ask {
  eidolon?: number
  conditionals?: ConditionalValues
  lightCone?: ConditionalValues
  set?: boolean
  injected?: InjectedBuff[]
}
const request = (a: Ask = {}): DamageRequest => ({
  attacker: {
    ...unit(a.eidolon ?? 0),
    characterConditionals: { supremeStanceState: false, seamStitch: true, memoSpdStacks: 0, cyreneSpecialEffect: false, e1Vulnerability: false, e6Buffs: false, ...a.conditionals },
    lightConeConditionals: { brocadeStacks: 0, maxStacksBasicDmgBoost: true, ...a.lightCone },
  },
  teammates: [],
  build,
  setConditionals: { 'Hero of Triumphant Song': a.set ?? false },
  ...(a.injected && { injectedBuffs: a.injected }),
  enemy: ENEMY,
})
const ask = (a: Ask = {}) => kernel.actionDamage(request(a))

describe('Aglaea: what the kernel prices', () => {
  it.each([
    [0, [1, 0.3], [2, 2, 0.3], 1.1],
    [3, [1.1, 0.3], [2.2, 2.2, 0.3], 1.1],
    [5, [1.1, 0.336], [2.2, 2.2, 0.336], 1.21],
  ])('E%i: the multiples are the ones the kit uses', (eidolon, normal, stance, snare) => {
    const hits = (r: ReturnType<typeof ask>, ability: string) => r.hits[ability]!.map((h) => Number(h.scaling!.toFixed(4)))
    expect(hits(ask({ eidolon }), 'BASIC')).toEqual(normal)
    expect(hits(ask({ eidolon, conditionals: { supremeStanceState: true } }), 'BASIC')).toEqual(stance)
    expect(hits(ask({ eidolon }), 'MEMO_SKILL')).toEqual([snare])
  })

  it('in the stance her ATK follows an injected SPD (7.2 per point), and Garmentmaker stacks count (3.6 per point)', () => {
    const stance = { supremeStanceState: true }
    const base = ask({ conditionals: stance })
    const faster = ask({ conditionals: stance, injected: [{ stat: 'SPD', value: 10, target: 'self' }] })
    expect(faster.stats.SPD - base.stats.SPD).toBeCloseTo(10, 3)
    expect(faster.stats.ATK - base.stats.ATK).toBeCloseTo(72, 2)
    const stacked = ask({ conditionals: { ...stance, memoSpdStacks: 6 } })
    // Six stacks: +90% of base SPD for her, +330 SPD for Garmentmaker.
    const own = stacked.stats.SPD - base.stats.SPD
    expect(own).toBeCloseTo(0.9 * kernel.basicStats(unit(0), build).baseSPD, 2)
    expect(stacked.stats.ATK - base.stats.ATK).toBeCloseTo(7.2 * own + 3.6 * 330, 1)
  })

  it('E1 adds 15% vulnerability only with its switch on', () => {
    const off = ask({ eidolon: 1 }).hits.BASIC![0]!.damage
    const on = ask({ eidolon: 1, conditionals: { e1Vulnerability: true } }).hits.BASIC![0]!.damage
    expect(on / off).toBeCloseTo(1.15, 4)
  })

  it('Time Woven gives 9% CRIT DMG per stack at S1, and the set switch 30% CRIT DMG and 6% SPD', () => {
    const none = ask()
    expect(ask({ lightCone: { brocadeStacks: 6 } }).stats.CD - none.stats.CD).toBeCloseTo(0.54, 4)
    const set = ask({ set: true })
    expect(set.stats.CD - none.stats.CD).toBeCloseTo(0.3, 4)
    expect(set.stats.SPD - none.stats.SPD).toBeCloseTo(0.06 * kernel.basicStats(unit(0), build).baseSPD, 2)
  })
})

interface Seen {
  attacker: string
  kernelSpd: number
  timelineSpd: number
  atk: number
}

function battleOf(o: { eidolon?: number, b1?: boolean, cycles?: number } = {}) {
  const eidolon = o.eidolon ?? 0
  const basic = kernel.basicStats(unit(eidolon), build)
  const table = loadLevelTable('1402', 0)!
  const max = maxLevels(table, eidolon)
  const levels = new LevelView(table, { ...max, majorTraces: [o.b1 ?? true, true, true] }, eidolon)
  const member: MemberSetup = {
    key: 'ag',
    kit: Aglaea,
    eidolon,
    affinitiveEidolon: false,
    levels,
    stats: { maxHp: 1e7, def: basic.DEF, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: TimeWovenIntoGold, sets: [{ module: HeroOfTriumphantSong, pieces: 4 }, { module: RutilantArena, pieces: 2 }] },
  }
  const battle = new Battle({
    members: [member],
    policy: [{ unit: 'ag', use: 'ultimate', when: [] }, { unit: 'ag', use: 'skill', when: [] }, { unit: 'ag', use: 'basic', when: [] }],
    profile,
    enemyCount: 5,
    weaknesses: 'all',
    cycles: o.cycles ?? 6,
    start: { energy: 0.5, skillPoints: 3, techniques: true },
    kernel,
  })
  return battle
}

describe('Aglaea: a battle on the standard build', () => {
  it('runs, and at every attack the kernel SPD is the timeline SPD', () => {
    const battle = battleOf({ eidolon: 6 })
    const seen: Seen[] = []
    battle.timeline.bus.on('attackResolved', (e) => {
      const stats = battle.combatStats('ag')
      seen.push({ attacker: e.attacker, kernelSpd: stats.SPD, timelineSpd: battle.timeline.spd('ag'), atk: stats.ATK })
    })
    const result = battle.run()
    expect(result.totalDamage).toBeGreaterThan(0)
    expect(result.actions.map((a) => a.action)).toEqual(expect.arrayContaining(['skill', 'ultimate', 'joint_attack', 'memo_skill']))
    expect(seen.length).toBeGreaterThan(5)
    for (const s of seen) expect(s.kernelSpd).toBeCloseTo(s.timelineSpd, 2)
  })

  it('with B1 locked the stance gives no ATK', () => {
    // Read while the attack is being priced: the correction is measured before each attack.
    const atk = (b1: boolean) => {
      const battle = battleOf({ b1, cycles: 1 })
      let at = { atk: 0, spd: 0, memo: 0 }
      battle.timeline.bus.on('attackResolved', () => {
        at = { atk: battle.combatStats('ag').ATK, spd: battle.timeline.spd('ag'), memo: battle.timeline.spd('ag.garmentmaker') }
      })
      battle.party.setEnergy('ag', 350)
      battle.member('ag').instance.actions.ultimate!.use()
      battle.member('ag').instance.actions.basic!.use()
      battle.member('ag').instance.actions.basic!.use()
      return at
    }
    const full = atk(true)
    const locked = atk(false)
    expect(full.spd).toBeGreaterThan(locked.spd - 0.01)
    // So the ATK taken away is the whole conversion, and Garmentmaker's kernel SPD (35% of panel SPD + stacks) is the timeline's.
    expect(full.atk - locked.atk).toBeCloseTo(7.2 * full.spd + 3.6 * full.memo, 0)
  })
})
