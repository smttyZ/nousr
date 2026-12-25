import { beforeAll, describe, expect, it } from 'vitest'
import { Sets, Stats } from '../../../vendor/hsr-optimizer/src/lib/constants/constants'
import { Battle } from '../../battle/battle'
import type { MemberSetup } from '../../battle/battle'
import type { EngineEvents } from '../../engine'
import { loadEnemyProfile } from '../../enemy/profile'
import { GeniusOfBrilliantStars } from '../../equipment/geniusOfBrilliantStars'
import { RutilantArena } from '../../equipment/rutilantArena'
import { TengokuLivestream } from '../../equipment/tengokuLivestream'
import { TheHellWhereIdealsBurn } from '../../equipment/theHellWhereIdealsBurn'
import { WavestriderCaptain } from '../../equipment/wavestriderCaptain'
import { LevelView, loadLevelTable, maxLevels } from '../../levels/levels'
import { Archer, archerScalings } from '../../kits/archer'
import type { Kit } from '../../kits/kit'
import { loadStandardBuild, resolveStandardBuild } from '../../standard/index'
import type { ConditionalValues, DamageKernel, DamageRequest, KernelBuild } from '../types'
import { FribbelsKernel } from './fribbelsKernel'

/**
 * Archer through the real kernel: the kit's multiples are Fribbels', each action's price is its number for the same state,
 * the switches the kit sets are live, and his light cone, sets and draft standard build load.
 */

const build: KernelBuild = {
  relicSet1: Sets.GeniusOfBrilliantStars,
  relicSet2: Sets.GeniusOfBrilliantStars,
  ornamentSet: Sets.TengokuLivestream,
  body: Stats.CR,
  feet: Stats.ATK_P,
  planarSphere: Stats.Quantum_DMG,
  linkRope: Stats.ATK_P,
  substatRolls: { [Stats.CD]: 12, [Stats.CR]: 10, [Stats.ATK_P]: 2 },
}
const profile = loadEnemyProfile('generic-moc')

let kernel: FribbelsKernel
beforeAll(() => {
  kernel = new FribbelsKernel()
})

const unit = (eidolon: number) => ({ characterId: '1015', lightConeId: '23046', eidolon, superimposition: 1 })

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

function fight(eidolon: number, levels?: LevelView) {
  const requests: DamageRequest[] = []
  const recording: DamageKernel = {
    actionDamage(request) {
      requests.push(structuredClone(request))
      return kernel.actionDamage(request)
    },
  }
  const archer: MemberSetup = {
    key: 'ar',
    kit: Archer,
    eidolon,
    affinitiveEidolon: false,
    ...(levels && { levels }),
    stats: { maxHp: 1_000_000, def: 1000, baseSpd: 105 },
    kernel: { unit: unit(eidolon), build },
    equipment: {
      lightCone: TheHellWhereIdealsBurn,
      sets: [{ module: GeniusOfBrilliantStars, pieces: 4 }, { module: TengokuLivestream, pieces: 2 }],
    },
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
    members: [archer, ally],
    policy: [{ unit: 'ar', use: 'basic', when: [] }, { unit: 'ally', use: 'basic', when: [] }],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 7, techniques: false },
    kernel: recording,
  })
  for (const member of battle.members) member.instance.onBattleStart?.({ techniques: false })
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a), { priority: 100 })
  const me = battle.member('ar').instance
  return { battle, requests, actions, me }
}

const own = (requests: DamageRequest[]) => requests.filter((r) => r.attacker.characterId === '1015')

describe('Archer through Fribbels', () => {
  for (const eidolon of [0, 3, 5, 6]) {
    it(`E${eidolon}: the kit's multiples are Fribbels' and each action's price is its number`, () => {
      const t = fight(eidolon)
      const s = archerScalings(eidolon)
      const check = (run: () => void, action: string, ability: string, scaling: number) => {
        const before = t.actions.length
        run()
        const request = own(t.requests).at(-1)!
        const answer = kernel.actionDamage(request)
        expect(answer.hits[ability]![0]!.scaling).toBeCloseTo(scaling, 9)
        const mine = t.actions.slice(before).find((a) => a.action === action)!
        return { mine: mine.damage, theirs: answer.damage[ability]! }
      }
      const basic = check(() => t.me.actions.basic!.use(), 'basic', 'BASIC', s.basic)
      expect(basic.mine).toBeCloseTo(basic.theirs, 4)
      const fua = check(() => t.battle.member('ally').instance.actions.basic!.use(), 'talent_follow_up', 'FUA', s.talent)
      expect(fua.mine).toBeCloseTo(fua.theirs, 4)
      t.battle.party.setEnergy('ar', 220)
      const ult = check(() => t.me.actions.ultimate!.use(), 'ultimate', 'ULT', s.ult)
      expect(ult.mine).toBeCloseTo(ult.theirs, 4)
      // The Skill's last use is priced with the final request: every stack it has.
      const skill = check(() => t.me.actions.skill!.use(), 'skill', 'SKILL', s.skill)
      const last = t.actions.filter((a) => a.action === 'skill').at(-1)!
      expect(last.damage).toBeCloseTo(skill.theirs, 4)
    })
  }

  it('a Circuit Connection grows: stacks, then the light cone\'s ATK, use after use', () => {
    const t = fight(0)
    t.me.actions.skill!.use()
    const uses = t.actions.filter((a) => a.action === 'skill').map((a) => a.damage)
    expect(uses.length).toBe(3)
    expect(uses[1]!).toBeGreaterThan(uses[0]!)
    expect(uses[2]!).toBeGreaterThan(uses[1]!)
  })

  it('every switch the kit sets changes Fribbels\' number', () => {
    const t = fight(6)
    t.me.actions.skill!.use()
    const skill = own(t.requests).at(-1)!
    const price = (request: DamageRequest, ability: string, change: ConditionalValues) =>
      kernel.actionDamage({ ...request, attacker: { ...request.attacker, characterConditionals: { ...request.attacker.characterConditionals, ...change } } }).damage[ability]!
    const at = (change: ConditionalValues) => price(skill, 'SKILL', change)
    expect(at({ skillEnhances: 3 })).toBeGreaterThan(at({ skillEnhances: 2 }))
    expect(at({ cdBuff: true })).toBeGreaterThan(at({ cdBuff: false }))
    expect(at({ e2QuantumResPen: true })).toBeGreaterThan(at({ e2QuantumResPen: false }))
    expect(at({ e6Buffs: true })).toBeGreaterThan(at({ e6Buffs: false }))
    t.battle.party.setEnergy('ar', 220)
    t.me.actions.ultimate!.use()
    const ult = own(t.requests).at(-1)!
    expect(price(ult, 'ULT', { e4UltDmg: true })).toBeGreaterThan(price(ult, 'ULT', { e4UltDmg: false }))
  })

  it('reads the light cone\'s two switches, and the Skill Point limit turns the first on', () => {
    const t = fight(0)
    t.me.actions.skill!.use()
    const request = own(t.requests).at(-1)!
    expect(request.attacker.lightConeConditionals).toEqual({ spAtkBuff: true, atkBuffStacks: 2 })
    const at = (change: ConditionalValues) =>
      kernel.actionDamage({ ...request, attacker: { ...request.attacker, lightConeConditionals: { ...request.attacker.lightConeConditionals, ...change } } }).damage.SKILL!
    expect(at({ spAtkBuff: true })).toBeGreaterThan(at({ spAtkBuff: false }))
    expect(at({ atkBuffStacks: 4 })).toBeGreaterThan(at({ atkBuffStacks: 2 }))
  })

  it('the teammate gets E2\'s Quantum RES reduction only once it is on the enemy', () => {
    const t = fight(2)
    const ally = () => {
      t.battle.member('ally').instance.actions.basic!.use()
      return t.requests.filter((r) => r.attacker.characterId === '1308').at(-1)!.teammates[0]!.characterConditionals
    }
    expect(ally()).toEqual({ e2QuantumResPen: false })
    t.battle.party.setEnergy('ar', 220)
    t.me.actions.ultimate!.use()
    expect(ally()).toEqual({ e2QuantumResPen: true })
  })

  it('accepts the level buff of a Skill below the maximum, and it takes damage off', () => {
    const table = loadLevelTable('1015', 0)!
    const levels = maxLevels(table, 0)
    levels.abilities.skill = 6
    const low = fight(0, new LevelView(table, levels, 0))
    const full = fight(0)
    for (const t of [low, full]) t.me.actions.skill!.use()
    const last = (t: ReturnType<typeof fight>) => t.actions.filter((a) => a.action === 'skill').at(-1)!.damage
    expect(last(low)).toBeLessThan(last(full))
    expect(own(low.requests).at(-1)!.injectedBuffs!.map((b) => b.stat)).toEqual(['DMG_PERCENT'])
  })

  it('the draft standard build loads, its sets have modules, and Fribbels prices it', () => {
    const file = loadStandardBuild('1015', 0)
    const resolved = resolveStandardBuild(file, { spd: (b) => kernel.basicStats(unit(0), b).SPD }).build
    expect([resolved.relicSet1, resolved.ornamentSet]).toEqual([WavestriderCaptain.name, RutilantArena.name])
    const answer = kernel.actionDamage({ attacker: unit(0), teammates: [], build: resolved })
    expect(answer.damage.SKILL).toBeGreaterThan(0)
    expect(answer.stats.CR).toBeGreaterThanOrEqual(0.7)
  })
})
