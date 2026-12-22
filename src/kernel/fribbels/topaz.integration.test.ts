import { beforeAll, describe, expect, it } from 'vitest'
import { Sets } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents, TurnInfo } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { DuranDynastyOfRunningWolves } from '../../equipment/duranDynastyOfRunningWolves'
import { WorrisomeBlissful } from '../../equipment/worrisomeBlissful'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import type { Kit } from '../../kits/kit'
import { Topaz, topazScalings } from '../../kits/topaz'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { BenchmarkBuild, ConditionalValues, DamageKernel, DamageRequest, InjectedBuff, KernelUnit } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Topaz through the real kernel: the Basic ATK, Skill and Numby's attack are Fribbels' own numbers for the same state, the
 * switches the kit sets are live, the buffs for locked traces and lower levels are accepted, her light cone and set
 * conditionals are read, her Proof of Debt reaches an ally, and her standard build loads and reaches its SPD target.
 */

const profile = loadEnemyProfile('generic-moc')
const unit = (eidolon: number): KernelUnit => ({ characterId: '1112', lightConeId: '23016', eidolon, superimposition: 1 })

let kernel: FribbelsKernel
let build: BenchmarkBuild
beforeAll(() => {
  kernel = new FribbelsKernel()
  build = resolveStandardBuild(loadStandardBuild('1112', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
})

/** An Ashveil-priced ally (it has a Follow-Up in Fribbels). */
const allyKit: Kit = {
  characterId: '1504',
  path: 'Hunt',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: Object.fromEntries((['BASIC', 'FUA'] as const).map((ability) => [ability, {
      kind: 'basic' as const,
      canUse: () => true,
      use: () =>
        battle.performAction(self.key, ability, ability === 'FUA' ? 'followUp' : 'basic', () =>
          battle.attack({ attacker: self.key, ability, parts: [{ shape: 'single', scaling: 1, hit: 0 }] }),
        ),
    }])),
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

function fight(eidolon: number, levels?: LevelView) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const tz: MemberSetup = {
    key: 'tz',
    kit: Topaz,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 110 },
    kernel: { unit: unit(eidolon), build },
    equipment: { lightCone: WorrisomeBlissful, sets: [{ module: DuranDynastyOfRunningWolves, pieces: 2 }] },
  }
  const ally: MemberSetup = {
    key: 'ally',
    kit: allyKit,
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: '1504', lightConeId: '23056', eidolon: 0, superimposition: 1 }, build },
  }
  const battle = new Battle({
    members: [tz, ally],
    policy: [{ unit: 'tz', use: 'basic', when: [] }, { unit: 'ally', use: 'BASIC', when: [] }],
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
  const me = battle.member('tz').instance
  const act = (name: 'BASIC' | 'FUA') => battle.member('ally').instance.actions[name]!.use()
  let serial = 0
  const numbyTurn = () => {
    serial += 1
    const turn: TurnInfo = { unit: 'tz.numby', serial, index: serial, at: 0, cycle: 1 }
    const summon = (battle as unknown as { summonMap: Map<string, { takeTurn: (t: TurnInfo) => void }> }).summonMap.get('tz.numby')!
    summon.takeTurn(turn)
    battle.timeline.bus.emit('turnEnd', turn)
  }
  const windfall = () => {
    battle.party.setEnergy('tz', 130)
    me.actions.ultimate!.use()
  }
  return { battle, requests, actions, me, act, numbyTurn, windfall }
}

const lastOf = (requests: DamageRequest[], id: string) => requests.filter((r) => r.attacker.characterId === id).at(-1)!
const change = (r: DamageRequest, c: ConditionalValues): DamageRequest => ({
  ...r,
  attacker: { ...r.attacker, characterConditionals: { ...r.attacker.characterConditionals, ...c } },
})

describe('Topaz through Fribbels', () => {
  it('her standard build loads and reaches its SPD target', () => {
    const { report } = resolveStandardBuild(loadStandardBuild('1112', 0), { spd: (b) => kernel.basicStats(unit(0), b).SPD })
    expect(report.spd?.missedBy).toBeUndefined()
    expect([build.relicSet1, build.ornamentSet]).toEqual([Sets.TheAshblazingGrandDuke, Sets.DuranDynastyOfRunningWolves])
  })

  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the kit's multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = topazScalings(eidolon)
      const check = (run: () => void, ability: 'BASIC' | 'SKILL' | 'FUA', scaling: number) => {
        const before = t.actions.length
        run()
        const answer = kernel.actionDamage(lastOf(t.requests, '1112'))
        expect(answer.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 9)
        expect(t.actions[before]!.damage).toBeCloseTo(answer.damage[ability]!, 3)
      }
      check(() => t.me.actions.basic!.use(), 'BASIC', s.basic)
      check(() => t.me.actions.skill!.use(), 'SKILL', s.skill)
      check(t.numbyTurn, 'FUA', s.numby)
      t.windfall()
      check(t.numbyTurn, 'FUA', s.numby + s.windfall)
      check(() => t.me.actions.skill!.use(), 'SKILL', s.skill + s.windfall)
    })
  }

  it('every switch the kit sets changes Fribbels\' number', () => {
    const t = fight(1)
    t.windfall()
    t.numbyTurn()
    const request = lastOf(t.requests, '1112')
    expect(request.attacker.characterConditionals).toMatchObject({ numbyEnhancedState: true, enemyProofOfDebtDebuff: true })
    const fua = (c: ConditionalValues = {}) => kernel.actionDamage(change(request, c)).damage.FUA!
    expect(fua({ numbyEnhancedState: false })).toBeLessThan(fua())
    expect(fua({ enemyProofOfDebtDebuff: false })).toBeLessThan(fua())
    expect(fua({ e1DebtorStacks: 2 })).toBeGreaterThan(fua({ e1DebtorStacks: 0 }))
  })

  it('an ally gets her Proof of Debt on a Follow-Up, not on a Basic ATK, and Tame from her light cone on both', () => {
    const t = fight(0)
    t.me.actions.basic!.use()
    for (const ability of ['BASIC', 'FUA'] as const) t.act(ability)
    const request = lastOf(t.requests, '1504')
    const mate = request.teammates[0]!
    expect(mate.characterConditionals).toMatchObject({ enemyProofOfDebtDebuff: true })
    expect(mate.lightConeConditionals).toEqual({ targetTameStacks: 1 })
    const of = (changed: Partial<typeof mate>, ability: 'BASIC' | 'FUA') => kernel.actionDamage({ ...request, teammates: [{ ...mate, ...changed }] }).damage[ability]!
    const noDebt = { characterConditionals: { ...mate.characterConditionals, enemyProofOfDebtDebuff: false } }
    expect(of(noDebt, 'FUA')).toBeLessThan(of({}, 'FUA'))
    expect(of(noDebt, 'BASIC')).toBeCloseTo(of({}, 'BASIC'), 6)
    expect(of({ lightConeConditionals: { targetTameStacks: 0 } }, 'BASIC')).toBeLessThan(of({}, 'BASIC'))
  })

  it('accepts the buffs for locked traces and lower levels, and they lower the number', () => {
    const table = loadLevelTable('1112', 0)!
    const levels = maxLevels(table, 0)
    levels.majorTraces = [true, false, true]
    levels.abilities.skill = 6
    levels.abilities.ult = 6
    const low = fight(0, new LevelView(table, levels, 0))
    low.windfall()
    low.numbyTurn()
    const request = lastOf(low.requests, '1112')
    const sent = request.injectedBuffs as InjectedBuff[]
    expect(sent.map((b) => b.stat)).toEqual(['VULNERABILITY', 'CRIT_DMG', 'CRIT_DMG', 'DMG_PERCENT'])
    const fua = (buffs: InjectedBuff[]) => kernel.actionDamage({ ...request, injectedBuffs: buffs }).damage.FUA!
    for (const stat of ['VULNERABILITY', 'CRIT_DMG', 'DMG_PERCENT']) {
      expect(fua(sent.filter((b) => b.stat !== stat)), stat).toBeGreaterThan(fua(sent))
    }
  })

  it('reads the light cone and set conditionals', () => {
    const t = fight(0)
    t.numbyTurn()
    const request = lastOf(t.requests, '1112')
    const tame = (n: number) => kernel.actionDamage({ ...request, attacker: { ...request.attacker, lightConeConditionals: { targetTameStacks: n } } }).damage.FUA!
    expect(tame(2)).toBeGreaterThan(tame(0))
    const merit = (n: number) => kernel.actionDamage({ ...request, setConditionals: { 'Duran, Dynasty of Running Wolves': n } }).damage.FUA!
    expect(merit(3)).toBeGreaterThan(merit(0))
  })
})
