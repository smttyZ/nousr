/** Shared by the tests of Bronya, Tingyun, Yukong and their light cones: a fake kernel, a stub ally and a battle stepped by hand. */
import { Battle } from '../battle/battle'
import type { BattleSetup, MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import { loadEnemyProfile } from '../enemy/profile'
import type { EngineEvents } from '../engine'
import type { MemberEquipment } from '../equipment/equipment'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { DamageKernel, DamageRequest, InjectedBuff, InjectedStat } from '../kernel/types'
import { LevelView, loadLevelTable, maxLevels } from '../levels/levels'
import type { Kit } from './kit'

export const profile = loadEnemyProfile('generic-moc')
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

/** What the fake kernel reports, by the attacker's member key. A test changes it mid-battle. */
export interface FakeStats {
  /** Base ATK (what ATK_PERCENT multiplies) and the rest of the unit's ATK. */
  baseAtk: number
  flatAtk: number
  /** ATK-to-ATK conversion: this much of every convertible point is added again (Robin in Concerto). */
  atkConversion: number
  cd: number
}

export const injectedSum = (buffs: readonly InjectedBuff[] | undefined, stat: InjectedStat, abilityKind?: string): number =>
  (buffs ?? []).filter((b) => b.stat === stat && b.abilityKind === abilityKind).reduce((sum, b) => sum + b.value, 0)

export function fakeKernel(stats: Record<string, Partial<FakeStats>>, requests: DamageRequest[]): DamageKernel {
  return {
    actionDamage(request) {
      requests.push(request)
      const s = { baseAtk: 1000, flatAtk: 500, atkConversion: 0, cd: 1, ...stats[request.attacker.characterId] }
      const sum = (stat: InjectedStat) => injectedSum(request.injectedBuffs, stat)
      const atk = s.baseAtk * (1 + sum('ATK_PERCENT')) + s.flatAtk + sum('ATK')
      const one = [{ damage: 1000, scaling: 1 }]
      const result = fakeResult(
        { BASIC: one, SKILL: one, ULT: one, FUA: one, ...(request.extraHits && { EXTRA: request.extraHits.map(() => ({ damage: 1000, scaling: 1 })) }) },
        { ...ZERO_STATS, ATK: atk + s.atkConversion * (atk - sum('UNCONVERTIBLE_ATK')), CD: s.cd + sum('CRIT_DMG') },
      )
      return result
    },
  }
}

export interface StubOptions { path?: Path, maxEnergy?: number }

/** A teammate with a Basic ATK, an AoE Basic, an attacking Ultimate, a support Ultimate and a follow-up. */
export const stubKit = (options: StubOptions = {}): Kit => ({
  characterId: 'stub',
  path: options.path ?? 'Hunt',
  element: 'Fire',
  maxEnergy: options.maxEnergy ?? 120,
  create: (battle, self) => {
    const act = (name: string, kind: EngineEvents['actionUsed']['kind'], body: () => void) => battle.performAction(self.key, name, kind, body)
    const hit = (ability: string, shape: 'single' | 'aoe' = 'single') => battle.attack({ attacker: self.key, ability, parts: [{ shape, scaling: 1, hit: 0 }] })
    const action = (kind: 'basic' | 'skill' | 'ultimate', body: () => void) => ({ kind, canUse: () => true, use: () => act(kind, kind, body) })
    return {
      actions: {
        basic: action('basic', () => hit('BASIC')),
        aoeBasic: action('basic', () => hit('BASIC', 'aoe')),
        ultimate: action('ultimate', () => hit('ULT')),
        followUp: { kind: 'basic', canUse: () => true, use: () => act('follow_up', 'followUp', () => hit('FUA')) },
        trigger: { kind: 'basic', canUse: () => true, use: () => act('zone', 'trigger', () => hit('FUA')) },
        heal: action('ultimate', () => {
          for (const m of battle.members) if (m.key !== self.key) battle.party.gainEnergy(m.key, 1, { fixed: true })
        }),
        nothing: action('skill', () => {}),
      },
      attackerState: () => ({}),
      teammateState: () => ({}),
    }
  },
})

export interface Seat {
  key: string
  kit: Kit
  eidolon?: number
  speed?: number
  energyRegen?: number
  lightCone?: MemberEquipment['lightCone']
  superimposition?: number
  /** Ability levels and locked major traces, for a character with a level table (give its id). */
  levels?: { character: string, abilities?: Record<string, number>, majorTraces?: boolean[] }
}

function levelView(seat: Seat): LevelView | undefined {
  if (!seat.levels) return undefined
  const table = loadLevelTable(seat.levels.character, undefined)!
  const max = maxLevels(table, seat.eidolon ?? 0)
  return new LevelView(
    table,
    { ...max, abilities: { ...max.abilities, ...seat.levels.abilities }, majorTraces: seat.levels.majorTraces ?? max.majorTraces },
    seat.eidolon ?? 0,
  )
}

export function makeBattle(seats: Seat[], options: Partial<BattleSetup> & { stats?: Record<string, Partial<FakeStats>> } = {}) {
  const { stats = {}, ...rest } = options
  const requests: DamageRequest[] = []
  const members: MemberSetup[] = seats.map((seat) => {
    const levels = levelView(seat)
    return {
      key: seat.key,
      kit: seat.kit,
      eidolon: seat.eidolon ?? 0,
      affinitiveEidolon: false,
      ...(levels && { levels }),
      stats: { maxHp: 1e6, def: 1000, baseSpd: seat.speed ?? 100, energyRegen: seat.energyRegen ?? 0 },
      kernel: { unit: { characterId: seat.key, lightConeId: 'x', eidolon: seat.eidolon ?? 0, superimposition: seat.superimposition ?? 1 }, build: noBuild },
      ...(seat.lightCone && { equipment: { lightCone: seat.lightCone, sets: [] } }),
    }
  })
  const battle = new Battle({
    members,
    policy: [],
    profile,
    enemyCount: 1,
    weaknesses: 'all',
    cycles: 30,
    start: { energy: 0, skillPoints: 3, techniques: false },
    kernel: fakeKernel(stats, requests),
    ...rest,
  })
  const dealt: EngineEvents['damageDealt'][] = []
  const actions: EngineEvents['actionUsed'][] = []
  battle.timeline.bus.on('damageDealt', (e) => dealt.push(e))
  battle.timeline.bus.on('actionUsed', (e) => actions.push(e))

  return {
    battle,
    requests,
    dealt,
    actions,
    /** Runs turns until `unit` has had one, doing `during` in it. Turns passed on the way are empty. */
    turn(unit: string, during?: () => void) {
      for (let i = 0; i < 200; i++) {
        let taken = false
        battle.timeline.step((t) => {
          if (t.unit !== unit) return
          taken = true
          during?.()
        })
        if (taken) return
      }
      throw new Error(`${unit} never got a turn`)
    },
    use(key: string, action: string, target?: string) {
      battle.member(key).instance.actions[action]!.use(target)
    },
    start(techniques = false) {
      for (const m of battle.members) m.instance.onBattleStart?.({ techniques })
    },
    mine: (key: string) => battle.member(key).instance.attackerState(battle.primary),
    given: (key: string, to: string) => battle.member(key).instance.teammateState(battle.member(to), battle.primary),
    energy: (key: string) => battle.party.get(key).energy,
    has: (key: string, id: string) => battle.timeline.modifiers.has(key, id),
  }
}
