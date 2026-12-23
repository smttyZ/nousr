import { Battle, type MemberSetup } from '../battle/battle'
import type { Path } from '../battle/party'
import { loadEnemyProfile } from '../enemy/profile'
import { fakeResult, ZERO_STATS } from '../kernel/testing'
import type { ConditionalValues, DamageKernel } from '../kernel/types'
import type { Kit, KitAction } from '../kits/kit'
import type { LightConeModule } from './equipment'

/** Shared scaffolding for the light cone tests of the Harmony, Abundance and Preservation batch (not a test itself). */

export const OHB = 0.5
const profile = { ...loadEnemyProfile('generic-moc'), atk: 0 }
const noBuild = { relicSet1: '', relicSet2: '', ornamentSet: '', body: '', feet: '', planarSphere: '', linkRope: '', substatRolls: {} }

type Kind = 'basic' | 'skill' | 'ultimate' | 'followUp' | 'trigger'
const ABILITY = { basic: 'BASIC', skill: 'SKILL', ultimate: 'ULT', followUp: 'FUA', trigger: 'BASIC' } as const

const kernel: DamageKernel = {
  actionDamage: () => {
    const hit = [{ damage: 1000, scaling: 1 }]
    return fakeResult({ BASIC: hit, SKILL: hit, ULT: hit, FUA: hit, BREAK: hit }, { ...ZERO_STATS, OHB })
  },
}

const kit = (path: Path, maxEnergy: number): Kit => ({
  characterId: 'x',
  path,
  element: 'Fire',
  maxEnergy,
  create: (battle, self) => {
    const actions: Record<string, KitAction> = {}
    for (const kind of ['basic', 'skill', 'ultimate', 'followUp', 'trigger'] as const) {
      for (const attack of [true, false]) {
        actions[attack ? kind : `${kind}Quiet`] = {
          kind: kind === 'skill' || kind === 'ultimate' ? kind : 'basic',
          canUse: () => true,
          use: () =>
            battle.performAction(self.key, kind, kind, () => {
              if (attack) battle.attack({ attacker: self.key, ability: ABILITY[kind], parts: [{ shape: 'single', scaling: 1, hit: 0 }] })
            }),
        }
      }
    }
    return { actions, attackerState: () => ({}), teammateState: () => ({}) }
  },
})

export interface Spec {
  key: string
  cone?: LightConeModule
  level?: number
  path?: Path
  maxEnergy?: number
  maxHp?: number
  speed?: number
}

export function setup(specs: Spec[], options: { energy?: number, enemies?: number } = {}) {
  const members: MemberSetup[] = specs.map((s, i) => ({
    key: s.key,
    kit: kit(s.path ?? 'Harmony', s.maxEnergy ?? 100),
    eidolon: 0,
    affinitiveEidolon: false,
    stats: { maxHp: s.maxHp ?? 10_000, def: 1000, baseSpd: s.speed ?? 100 - i },
    kernel: { unit: { characterId: s.key, lightConeId: s.cone?.id ?? 'none', eidolon: 0, superimposition: s.level ?? 1 }, build: noBuild },
    ...(s.cone && { equipment: { lightCone: s.cone, sets: [] } }),
  }))
  const battle = new Battle({
    members,
    policy: specs.map((s) => ({ unit: s.key, use: 'basic' as const, when: [] })),
    profile,
    enemyCount: options.enemies ?? 1,
    weaknesses: 'all',
    cycles: 20,
    start: { energy: options.energy ?? 0, skillPoints: 3, techniques: false },
    kernel,
  })
  const act = (who: string, action: string) => battle.member(who).instance.actions[action]!.use()
  /** Takes turns (nobody acts) until `unit` has taken one. */
  const turn = (unit: string) => {
    for (let i = 0; i < 500; i++) {
      let seen = ''
      battle.timeline.step((t) => { seen = t.unit })
      if (seen === unit) return
    }
    throw new Error(`${unit} took no turn`)
  }
  /** Steps until `unit`'s turn and runs `during` inside it. */
  const inTurn = (unit: string, during: () => void) => {
    for (let i = 0; i < 500; i++) {
      let seen = ''
      battle.timeline.step((t) => {
        seen = t.unit
        if (t.unit === unit) during()
      })
      if (seen === unit) return
    }
    throw new Error(`${unit} took no turn`)
  }
  /** What the wearer's module tells the kernel when `who` itself attacks. */
  const own = (who: string): ConditionalValues | undefined => battle.member(who).equipmentInstances[0]!.attackerState?.(battle.primary).lightConeConditionals
  /** What `wearer`'s module tells the kernel about it when `attacker` attacks. */
  const told = (wearer: string, attacker: string): ConditionalValues | undefined =>
    battle.member(wearer).equipmentInstances[0]!.teammateState?.(battle.member(attacker), battle.primary).lightConeConditionals
  const energy = (who: string) => battle.party.get(who).energy
  const hit = (who: string, hits = 1) => battle.timeline.bus.emit('allyHit', { unit: who, enemy: battle.primary, attack: profile.attacks.find((a) => a.target !== 'bounce')!.id, hits, damage: 0 })
  const kill = (who: string) => battle.party.takeDamage(who, 1e9, battle.primary)
  return { battle, act, turn, inTurn, own, told, energy, hit, kill }
}
