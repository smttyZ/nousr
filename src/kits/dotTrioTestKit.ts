/** A fake-kernel battle for the Kafka, Guinaifen, Luka and Patience Is All You Need tests. */
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents, TurnInfo } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest } from '../kernel/types'
import type { Kit } from './kit'

export const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** 1,000 damage per 100% on every ability; ATK 3,000. */
export function fakeKernel(requests: DamageRequest[] = [], atk = 3000): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const hit = [{ damage: 1000, scaling: 1 }]
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, DOT: hit, BREAK: [{ damage: 100 }] }, { ...ZERO_STATS, ATK: atk })
    },
  }
}

/** A teammate: `basic` hits the primary, `aoe` all, `additional` only Additional DMG, `buff` nothing, `zone` is a trigger. */
export const Ally: Kit = {
  characterId: 'ally',
  path: 'Destruction',
  element: 'Lightning',
  maxEnergy: 100,
  create: (battle, self) => {
    const act = (name: string, kind: EngineEvents['actionUsed']['kind'], body: () => void) => ({
      kind: 'basic' as const,
      canUse: () => true,
      use: () => battle.performAction(self.key, name, kind, body),
    })
    const attack = (parts: Parameters<Battle['attack']>[0]['parts']) => () => void battle.attack({ attacker: self.key, ability: 'BASIC', parts })
    return {
      actions: {
        basic: act('basic', 'basic', attack([{ shape: 'single', scaling: 1, hit: 0 }])),
        aoe: act('aoe', 'basic', attack([{ shape: 'aoe', scaling: 1, hit: 0 }])),
        additional: act('additional', 'basic', attack([{ shape: 'single', scaling: 1, hit: 0, additional: true }])),
        buff: act('buff', 'skill', () => {}),
        zone: act('zone', 'trigger', attack([{ shape: 'single', scaling: 1, hit: 0 }])),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
}

export const member = (key: string, kit: Kit, eidolon = 0, extra: Partial<MemberSetup> = {}): MemberSetup => ({
  key,
  kit,
  eidolon,
  affinitiveEidolon: false,
  stats: { maxHp: 1_000_000, def: 1000, baseSpd: 100 },
  kernel: { unit: { characterId: kit.characterId, lightConeId: '20000', eidolon, superimposition: 1 }, build: noBuild },
  ...extra,
})

export function setup(members: MemberSetup[], overrides: Partial<BattleSetup> = {}) {
  const requests: DamageRequest[] = []
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 3,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: fakeKernel(requests),
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const dots: EngineEvents['dotDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  battle.timeline.bus.on('dotDealt', (d) => dots.push(d))
  battle.timeline.bus.on('actionUsed', (a) => actions.push(a))
  const use = (key: string, name = 'basic') => battle.member(key).instance.actions[name]!.use()
  const q = (key: string, name: string) => battle.member(key).instance.quantities![name]!()
  let serial = 1000
  const turn = (unit: string) => {
    const info: TurnInfo = { unit, serial: ++serial, index: serial, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.bus.emit('turnEnd', info)
    battle.timeline.modifiers.tick(info, 'turnEnd')
  }
  const held = (id: string, unit: string = battle.primary) => battle.timeline.modifiers.get(unit, id)
  /** The damage events of `run`, without Breaks. */
  const during = (run: () => void) => {
    const from = dealt.length
    run()
    return dealt.slice(from).filter((d) => d.ability !== 'BREAK')
  }
  return { battle, requests, dealt, dots, actions, use, q, turn, held, during }
}
