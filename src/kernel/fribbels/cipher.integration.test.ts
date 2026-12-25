import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { FirmamentFrontlineGlamoth } from '../../equipment/firmamentFrontlineGlamoth'
import { LiesAflutterInTheWind, THEFT } from '../../equipment/liesAflutterInTheWind'
import { Cipher, cipherScalings } from '../../kits/cipher'
import type { Kit } from '../../kits/kit'
import type { ConditionalValues, DamageKernel, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/** Cipher through the real kernel: her multiples and prices are Fribbels', and every switch she sets is read. */

const rolls = { [Stats.CD]: 10, [Stats.CR]: 10, [Stats.ATK_P]: 4 }
const build: KernelBuild = {
  relicSet1: Sets.PioneerDiverOfDeadWaters,
  relicSet2: Sets.PioneerDiverOfDeadWaters,
  ornamentSet: Sets.FirmamentFrontlineGlamoth,
  body: Stats.CD,
  feet: Stats.SPD,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: rolls,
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

/** A member's sheet with the build's SPD, split the way a real run splits it (run.ts). */
function statsOf(unit: Parameters<FribbelsKernel['basicStats']>[0], memberBuild: KernelBuild) {
  const basic = kernel.basicStats(unit, memberBuild)
  return { maxHp: 1_000_000, def: 1000, baseSpd: basic.baseSPD, spdFlat: basic.SPD - basic.baseSPD }
}

function fight(eidolon: number, spdRolls = 0) {
  const cBuild: KernelBuild = { ...build, substatRolls: { ...rolls, [Stats.SPD]: spdRolls } }
  const cUnit = { characterId: '1406', lightConeId: '23043', eidolon, superimposition: 1 }
  const allyUnit = { characterId: '1308', lightConeId: '23024', eidolon: 0, superimposition: 1 }
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const c: MemberSetup = {
    key: 'c',
    kit: Cipher,
    eidolon,
    affinitiveEidolon: false,
    stats: statsOf(cUnit, cBuild),
    kernel: { unit: cUnit, build: cBuild },
    equipment: { lightCone: LiesAflutterInTheWind, sets: [{ module: FirmamentFrontlineGlamoth, pieces: 2 }] },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: statsOf(allyUnit, build),
    kernel: { unit: allyUnit, build },
  }
  const battle = new Battle({
    members: [c, ally],
    policy: [{ unit: 'c', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  return { battle, requests, actions, me: battle.member('c').instance }
}

const lastOwn = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1406').at(-1)!

describe('Cipher through Fribbels', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = cipherScalings(eidolon)
      // Once first, so the light cone's DEF reduction is already up for the measured ones.
      t.me.actions.basic!.use()
      for (const [name, ability, scaling] of [['basic', 'BASIC', s.basic], ['skill', 'SKILL', s.skill]] as const) {
        const before = t.actions.length
        t.me.actions[name]!.use()
        const answer = kernel.actionDamage(lastOwn(t.requests))
        expect(answer.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 9)
        // E4 adds its own hit to the action.
        const extra = eidolon >= 4 ? kernelAdditional(lastOwn(t.requests)) : 0
        expect(t.actions[before]!.damage).toBeCloseTo(answer.hits[ability]![0]!.damage + extra, 4)
      }
      const before = t.actions.length
      t.battle.member('ally').instance.actions.basic!.use()
      const fua = t.requests.filter((r) => r.attacker.characterId === '1406')
      expect(fua.map((r) => kernel.actionDamage(r).hits.FUA![0]!.scaling).at(-1)).toBeCloseTo(s.talent, 9)
      expect(t.actions[before + 1]!.action).toBe('talent_follow_up')
    })
  }

  it('the E4 hit is 50% Additional DMG', () => {
    const t = fight(4)
    t.me.actions.basic!.use()
    const priced = t.requests.find((r) => r.attacker.characterConditionals?.e4AdditionalDmg === true)!
    expect(kernel.actionDamage(priced).hits.BASIC![1]!.scaling).toBeCloseTo(0.5, 9)
  })

  it('every switch the kit sets changes Fribbels\' number', () => {
    const t = fight(6)
    t.me.actions.skill!.use()
    t.battle.member('ally').instance.actions.basic!.use()
    const request = lastOwn(t.requests)
    const fua = (change: ConditionalValues) =>
      kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...change } } }).damage.FUA!
    const base = fua({})
    for (const off of ['vulnerability', 'skillAtkBuff', 'fuaCdBoost', 'e1AtkBuff', 'e2Vulnerability', 'e6FuaDmg']) {
      expect(fua({ [off]: false })).toBeLessThan(base)
    }
  })

  it('the Skill\'s ATK is 30% at E5, not Fribbels\' 33%', () => {
    const t = fight(5)
    t.me.actions.skill!.use()
    const request = lastOwn(t.requests)
    expect(request.injectedBuffs!.some((b) => b.stat === 'ATK_PERCENT' && Math.abs(b.value + 0.03) < 1e-12)).toBe(true)
  })

  it('the B1 tally bonus and the light cone\'s Theft follow the build\'s SPD', () => {
    for (const [spdRolls, fast] of [[0, false], [8, true]] as const) {
      const t = fight(0, spdRolls)
      t.me.actions.basic!.use()
      const spd = kernel.actionDamage(lastOwn(t.requests)).stats.SPD
      expect(spd >= 170).toBe(fast)
      expect(spd).toBeGreaterThanOrEqual(140)
      expect(t.battle.timeline.spd('c')).toBeCloseTo(spd, 6)
      // 12% of her own hit on the Patron, +50% from 140 SPD or +100% from 170.
      expect(t.me.quantities!.tally!()).toBeCloseTo(t.actions[0]!.damage * 0.12 * (fast ? 2 : 1.5), 4)
      expect(t.battle.timeline.modifiers.has(t.battle.enemies.ids[0]!, THEFT)).toBe(fast)
    }
  })
})

/** E4's hit as Fribbels prices it in the state of `request`. */
function kernelAdditional(request: DamageRequest): number {
  const on = { ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, e4AdditionalDmg: true } } }
  return kernel.actionDamage(on).hits.BASIC![1]!.damage
}
