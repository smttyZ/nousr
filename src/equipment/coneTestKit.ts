import { Battle } from '../battle/battle'
import type { MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import type { EngineEvents, UnitId } from '../engine/events'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel } from '../kernel/types'
import type { Kit } from '../kits/kit'
import type { LightConeModule } from './equipment'
import { battleOf, idle, noBuild } from './setTestKit'

/**
 * Shared scaffolding for the tests of the older light cones (not a test itself): a wearer 'w' and a teammate 'a' on a fake
 * kernel. Actions are performed by hand; turns pass with nothing in them.
 */

export interface ConeOptions {
  path?: Path
  superimposition?: number
  enemyCount?: number
  maxEnergy?: number
  maxHp?: number
  ohb?: number
}

export function coneSetup(module: LightConeModule, path: Path, options: ConeOptions = {}) {
  const hit = [{ damage: 1000, scaling: 1 }]
  const kernel: DamageKernel = {
    actionDamage: () => fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, DOT: hit }, { ...ZERO_STATS, OHB: options.ohb ?? 0 }),
  }
  const kitOf = (key: string, its: Path): Kit => ({
    characterId: key,
    path: its,
    element: 'Fire',
    maxEnergy: options.maxEnergy ?? 300,
    create: () => ({
      actions: { basic: { kind: 'basic', canUse: () => true, use: () => {} } },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }),
  })
  const members: MemberSetup[] = ['w', 'a'].map((key) => ({
    key,
    kit: kitOf(key, key === 'w' ? (options.path ?? path) : 'Hunt'),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: options.maxHp ?? 10_000, def: 1000, baseSpd: 100 },
    kernel: { unit: { characterId: key, lightConeId: module.id, eidolon: 0, superimposition: options.superimposition ?? 1 }, build: noBuild },
    ...(key === 'w' && { equipment: { lightCone: module, sets: [] } }),
  }))
  const battle: Battle = battleOf(members, ['w', 'a'].map(idle), kernel, {
    enemyCount: options.enemyCount ?? 1,
    cycles: 30,
    start: { energy: 0, skillPoints: 1, techniques: false },
  })
  const log: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('actionUsed', (a) => log.push(a))
  const enemy = battle.primary
  const instance = () => battle.member('w').equipmentInstances[0]!
  const attacker = (on: UnitId = enemy) => instance().attackerState!(on)
  const teammate = (on: UnitId = enemy) => instance().teammateState!(battle.member('a'), on)
  const own = (key: string, on: UnitId = enemy) => attacker(on).lightConeConditionals![key]
  interface Act { attack?: 'aoe' | 'single' | false, effect?: () => void }
  const act = (actor: string, kind: EngineEvents['actionUsed']['kind'], how: Act = {}) =>
    battle.performAction(actor, kind, kind, () => {
      how.effect?.()
      if (how.attack !== false) {
        battle.attack({ attacker: battle.ownerOf(actor)!, ability: 'BASIC', parts: [{ shape: how.attack ?? 'aoe', scaling: 1, hit: 0 }] })
      }
    })
  /** Passes turns until one of `unit`'s has happened; `during` runs inside it. */
  const turn = (unit: UnitId, during?: () => void) => {
    for (let i = 0; i < 200; i++) {
      let mine = false
      battle.timeline.step((t) => {
        if (t.unit !== unit) return
        mine = true
        during?.()
      })
      if (mine) return
    }
    throw new Error(`${unit} never got a turn`)
  }
  const memo = (owner = 'w', name = 'pet') => {
    const id = `${owner}.${name}`
    battle.addMemosprite({ id, owner, name, maxHp: 8000, baseAggro: 4, baseSpd: 100, takeTurn: () => {} })
    return id
  }
  /** A debuff from `source` on an enemy, as a kit would put it. */
  const debuff = (id: string, spec: { on?: UnitId, source?: string, spdPct?: number, chance?: number } = {}) =>
    battle.applyDebuff({
      id,
      target: spec.on ?? enemy,
      source: spec.source ?? 'w',
      ...(spec.spdPct !== undefined && { spdPct: spec.spdPct }),
      ...(spec.chance !== undefined && { chance: spec.chance }),
    })
  return { battle, enemy, log, instance, attacker, teammate, own, act, turn, memo, debuff }
}
