import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { EngineEvents } from '../engine'
import { loadEnemyProfile } from '../enemy/profile'
import type { MemberEquipment } from '../equipment/equipment'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { CombatStats, DamageKernel, DamageRequest } from '../kernel/types'
import { loadLevelTable, LevelView, maxLevels } from '../levels/levels'
import type { Rule } from '../scenario/types'
import type { Kit } from './kit'

/** Shared scaffolding for the tests of Yanqing, March 7th, Arlan and their equipment (not a test itself). */

export const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

export const Ally: Kit = {
  characterId: 'ally',
  path: 'Harmony',
  element: 'Lightning',
  maxEnergy: 0,
  create: (battle, self) => ({
    actions: { basic: { kind: 'basic', canUse: () => true, use: () => battle.performAction(self.key, 'basic', 'basic', () => {}) } },
    attackerState: () => ({}),
    teammateState: () => ({}),
  }),
}

export interface FieldMember {
  key: string
  kit: Kit
  eidolon?: number
  superimposition?: number
  stats?: Partial<MemberSetup['stats']>
  equipment?: MemberEquipment
  levels?: LevelView
}

export interface FieldOptions extends Partial<BattleSetup> {
  /** The stats every attacker reports. */
  combat?: Partial<CombatStats>
  /** Run `onBattleStart` (default true; false when the test calls `battle.run`). */
  start_?: boolean
  techniques?: boolean
}

export function field(members: FieldMember[], options: FieldOptions = {}) {
  const requests: DamageRequest[] = []
  const stats: CombatStats = { ...ZERO_STATS, ...options.combat }
  const kernel: DamageKernel = {
    actionDamage(request) {
      requests.push(request)
      // Two hits of 1000 per 100%: the second is where the Additional DMG of Yanqing's B1 sits.
      const hit = [{ damage: 1000, scaling: 1 }, { damage: 1000, scaling: 1 }]
      const extra = request.extraHits && { EXTRA: request.extraHits.map((h) => ({ damage: 1000 * h.multiple, scaling: h.multiple })) }
      return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: [{ damage: 0, scaling: 1 }], ...extra }, stats)
    },
  }
  const { combat: _combat, start_, techniques, ...overrides } = options
  const battle = new Battle({
    members: members.map((m): MemberSetup => ({
      key: m.key,
      kit: m.kit,
      eidolon: m.eidolon ?? 0,
      affinitiveEidolon: false,
      stats: { maxHp: 1000, def: 1000, baseSpd: 100, ...m.stats },
      kernel: { unit: { characterId: m.kit.characterId, lightConeId: m.equipment?.lightCone.id ?? 'x', eidolon: m.eidolon ?? 0, superimposition: m.superimposition ?? 1 }, build: noBuild },
      ...(m.equipment && { equipment: m.equipment }),
      ...(m.levels && { levels: m.levels }),
    })),
    policy: members.map((m): Rule => ({ unit: m.key, use: 'basic', when: [] })),
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 1,
    start: { energy: 0, skillPoints: 3, techniques: techniques ?? false },
    kernel,
    ...overrides,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  battle.timeline.bus.on('damageDealt', (d) => dealt.push(d))
  if (start_ !== false) for (const m of battle.members) m.instance.onBattleStart?.({ techniques: techniques ?? false })

  const me = members[0]!.key
  const total = () => dealt.reduce((sum, d) => sum + d.damage, 0)
  /** The damage `body` deals. */
  const damageOf = (body: () => void) => {
    const before = total()
    body()
    return total() - before
  }
  const use = (action: string, target?: string, key = me) => battle.member(key).instance.actions[action]!.use(target)
  const q = (name: string, key = me) => battle.member(key).instance.quantities![name]!()
  const state = (enemy = 'enemy1', key = me) => battle.member(key).instance.attackerState(enemy)
  const energy = (key = me) => battle.party.get(key).energy
  const enemyAttack = (attack = 'strike') => battle.timeline.bus.emit('enemyAttack', { enemy: 'enemy1', attack })
  const allyHit = (unit = me, hits = 1, attack = 'strike') => battle.timeline.bus.emit('allyHit', { unit, enemy: 'enemy1', attack, hits, damage: 0 })
  let serial = 1000
  /** One turn of `unit` as the durations and listeners see it. */
  const turn = (unit = me) => {
    serial += 1
    const info = { unit, serial, index: 1, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    battle.timeline.modifiers.tick(info, 'turnEnd')
    battle.timeline.bus.emit('turnEnd', info)
  }
  /** `turns` - 1 whole turns of `unit`, then the start and the end of the last one apart: `there()` after each step. */
  const countdown = (there: () => boolean, turns: number, unit = me) => {
    const seen: boolean[] = []
    for (let i = 1; i < turns; i++) turn(unit)
    serial += 1
    const info = { unit, serial, index: 1, at: 0, cycle: 1 }
    battle.timeline.bus.emit('turnStart', info)
    battle.timeline.modifiers.tick(info, 'turnStart')
    seen.push(there())
    battle.timeline.modifiers.tick(info, 'turnEnd')
    battle.timeline.bus.emit('turnEnd', info)
    seen.push(there())
    return seen
  }
  return { battle, requests, dealt, total, damageOf, use, q, state, energy, enemyAttack, allyHit, turn, countdown }
}

/** The levels of a character with one ability below its maximum, or one major trace locked. */
export function levelsWith(character: string, eidolon: number, change: { ability?: 'basic' | 'skill' | 'ult' | 'talent', level?: number, locked?: 1 | 2 | 3 }) {
  const table = loadLevelTable(character, 0)!
  const levels = maxLevels(table, eidolon)
  if (change.ability) levels.abilities[change.ability] = change.level!
  if (change.locked) levels.majorTraces[change.locked - 1] = false
  return new LevelView(table, levels, eidolon)
}
