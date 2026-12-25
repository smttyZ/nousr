import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { ShadowedByNight } from '../../equipment/shadowedByNight'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { Kit } from '../../kits/kit'
import { Moze, mozeScalings } from '../../kits/moze'
import { loadStandardBuild } from '../../standard/load'
import type { ConditionalValues, DamageKernel, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Moze through the real kernel: every hit is priced as Fribbels prices it (the Additional DMG included, also the bare one after
 * an ally's attack), the switches are live, and the locked-trace and Technique buffs are accepted.
 */

const build: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.DuranDynastyOfRunningWolves,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Lightning_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 10, [Stats.CR]: 12, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const allyKit: Kit = {
  characterId: '1308',
  path: 'Nihility',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: {
      basic: {
        kind: 'basic',
        canUse: () => true,
        use: () =>
          battle.performAction(self.key, 'basic', 'basic', () =>
            battle.attack({ attacker: self.key, ability: 'BASIC', parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
          ),
      },
    },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function fight(eidolon: number, options: { levels?: LevelView, techniques?: boolean } = {}) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const moze: MemberSetup = {
    key: 'mz',
    kit: Moze,
    eidolon,
    affinitiveEidolon: false,
    ...(options.levels && { levels: options.levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 111 },
    kernel: { unit: { characterId: '1223', lightConeId: '21047', eidolon, superimposition: 5 }, build },
    equipment: { lightCone: ShadowedByNight, sets: [] },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }, build },
  }
  const battle = new Battle({
    members: [moze, ally],
    policy: [{ unit: 'mz', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: options.techniques ?? false })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  const me = battle.member('mz').instance
  const act = () => battle.member('ally').instance.actions.basic!.use()
  const ult = () => {
    battle.party.setEnergy('mz', 120)
    me.actions.ultimate!.use()
  }
  /** What `run` deals in Moze's name, per ability. */
  const mine = (run: () => void) => {
    const before = dealt.length
    run()
    const out: Record<string, number> = {}
    for (const d of dealt.slice(before)) if (d.attacker === 'mz') out[d.ability] = (out[d.ability] ?? 0) + d.damage
    return out
  }
  return { battle, requests, me, act, ult, mine }
}

const lastOwn = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1223').at(-1)!

describe('Moze through Fribbels', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the multiples are Fribbels' and every hit is priced as its number`, () => {
      const t = fight(eidolon)
      const s = mozeScalings(eidolon)
      const fuaScaling = s.fua + (eidolon >= 6 ? 0.25 : 0)
      const check = (dealt: Record<string, number>, ability: string, main: number | undefined) => {
        const answer = kernel.actionDamage(lastOwn(t.requests))
        const hits = answer.hits[ability]!
        expect(hits[1]!.scaling).toBeCloseTo(s.additional, 9)
        if (main === undefined) expect(dealt[ability]).toBeCloseTo(hits[1]!.damage, 4)
        else {
          expect(hits[0]!.scaling).toBeCloseTo(main, 9)
          expect(dealt[ability]).toBeCloseTo(answer.damage[ability]!, 4)
        }
      }
      check(t.mine(() => t.me.actions.skill!.use()), 'SKILL', s.skill)
      // The ally's attack: only the Additional DMG, the second hit of Fribbels' Basic ATK.
      check(t.mine(t.act), 'BASIC', undefined)
      // The Ultimate on the Prey, then its Follow-Up. The battle caches the kernel's answers, so the last request may be an
      // earlier one in the same state; one request prices every ability.
      const both = t.mine(t.ult)
      const answer = kernel.actionDamage(lastOwn(t.requests))
      expect(answer.hits.ULT![0]!.scaling).toBeCloseTo(s.ult, 9)
      expect(answer.hits.FUA![0]!.scaling).toBeCloseTo(fuaScaling, 9)
      expect(both.ULT).toBeCloseTo(answer.damage.ULT!, 4)
      expect(both.FUA).toBeCloseTo(answer.damage.FUA!, 4)
    })
  }
  it('every switch the kit and the light cone set changes Fribbels\' number', () => {
    const t = fight(6)
    t.me.actions.skill!.use()
    t.ult()
    const request = t.requests.filter((r) => r.attacker.characterId === '1223').at(-1)!
    const fua = (character: ConditionalValues) =>
      kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...character } } }).damage.FUA!
    const base = fua({})
    expect(request.attacker.characterConditionals).toMatchObject({ preyMark: true, e4DmgBuff: true })
    expect(fua({ preyMark: false })).toBeLessThan(base)
    expect(fua({ e2CdBoost: false })).toBeLessThan(base)
    expect(fua({ e4DmgBuff: false })).toBeLessThan(base)
    expect(fua({ e6MultiplierIncrease: false })).toBeLessThan(base)
  })

  it('an ally gets the Prey\'s CRIT DMG from E2', () => {
    const damage = (eidolon: number) => {
      const t = fight(eidolon)
      t.me.actions.skill!.use()
      const before = t.requests.length
      t.act()
      const request = t.requests.slice(before).find((r) => r.attacker.characterId === '1308')!
      return kernel.actionDamage(request).damage.BASIC!
    }
    expect(damage(2)).toBeGreaterThan(damage(1))
  })

  it('accepts the locked-Vengewise buff, which takes the +25% off the Follow-Up', () => {
    const table = loadLevelTable('1223', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, true, false]
    const locked = fight(0, { levels: new LevelView(table, levels, 0) })
    const full = fight(0)
    const fua = (t: ReturnType<typeof fight>) => {
      t.me.actions.skill!.use()
      return t.mine(t.ult).FUA!
    }
    const a = fua(locked)
    const b = fua(full)
    // Fribbels' vulnerability is 25% and nothing else gives one; the Additional DMG has none either way.
    expect(a).toBeLessThan(b)
    const sent = lastOwn(locked.requests).injectedBuffs!
    expect(sent.map((x) => [x.stat, x.value])).toContainEqual(['VULNERABILITY', -0.25])
  })

  it('the Technique\'s DMG is accepted', () => {
    const basic = (techniques: boolean) => {
      const t = fight(0, { techniques })
      return t.mine(() => t.me.actions.basic!.use()).BASIC!
    }
    expect(basic(true)).toBeGreaterThan(basic(false))
  })

  it('its standard build loads', () => {
    expect(loadStandardBuild('1223', 0).character).toBe('1223')
  })
})
