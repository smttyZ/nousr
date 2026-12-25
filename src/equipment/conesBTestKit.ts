import type { Battle, HitPart } from '../battle/battle'
import type { Path } from '../battle/party'
import type { TurnInfo } from '../engine'
import type { CombatStats } from '../kernel/types'
import { ZERO_STATS } from '../kernel/testing'
import { battleOf, idle, memberOf, recordingKernel, scriptedKit } from './setTestKit'
import type { EquipmentInstance, LightConeModule } from './equipment'

/** Shared scaffolding for the tests of light cone batch B (not a test itself). */

export interface Options {
  path: Path
  superimposition?: number
  maxEnergy?: number
  enemyCount?: number
  /** The wearer's live stats as the kernel reports them. */
  stats?: Partial<CombatStats>
  /** Teammates beside the wearer 'w'. */
  mates?: string[]
}

export function wearing(module: LightConeModule, options: Options) {
  let instance: EquipmentInstance | undefined
  const stats = { ...ZERO_STATS, ...options.stats }
  const { kernel, requests } = recordingKernel(() => stats)
  const capture: LightConeModule = { ...module, create: (b, w) => (instance = module.create(b, w)) }
  const wearer = memberOf('w', { ...scriptedKit('w', [], options.maxEnergy ?? 0), path: options.path })
  wearer.kernel.unit = { ...wearer.kernel.unit, lightConeId: module.id, superimposition: options.superimposition ?? 1 }
  wearer.equipment = { lightCone: capture, sets: [] }
  const mates = (options.mates ?? []).map((key) => memberOf(key, scriptedKit(key)))
  const battle: Battle = battleOf([wearer, ...mates], ['w', ...(options.mates ?? [])].map(idle), kernel, {
    ...(options.enemyCount !== undefined && { enemyCount: options.enemyCount }),
  })

  let serial = 100
  const turn = (unit: string): TurnInfo => ({ unit, serial: ++serial, index: serial, at: 0, cycle: 1 })
  return {
    battle,
    requests,
    stats,
    state: (enemy = 'enemy1') => instance!.attackerState?.(enemy) ?? {},
    teammateState: (attacker: string, enemy = 'enemy1') => instance!.teammateState?.(battle.member(attacker), enemy) ?? {},
    switches: () => instance!.attackerState!('enemy1').lightConeConditionals!,
    startTurn: (unit = 'w') => {
      const info = turn(unit)
      battle.timeline.modifiers.tick(info, 'turnStart')
      battle.timeline.bus.emit('turnStart', info)
    },
    endTurn: (unit = 'w') => {
      const info = turn(unit)
      battle.timeline.modifiers.tick(info, 'turnEnd')
      battle.timeline.bus.emit('turnEnd', info)
    },
    /** One action of `actor` that attacks with `parts` (default one hit on the first enemy). */
    act: (kind: 'basic' | 'skill' | 'ultimate' | 'followUp', actor = 'w', parts: HitPart[] = [{ shape: 'single', scaling: 1, hit: 0 }]) => {
      const ability = { basic: 'BASIC', skill: 'SKILL', ultimate: 'ULT', followUp: 'FUA' }[kind]
      battle.performAction(actor, kind, kind, () => {
        battle.attack({ attacker: actor, ability, parts })
      })
    },
  }
}
