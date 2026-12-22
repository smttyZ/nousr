import type { EngineEvents } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Flowing Nightglow (23026), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23026`) and the script
 * (`ability-script.mjs --lc 23026`).
 * - Every ally attack gives the wearer 1 stack of Cantillation (up to 5), each +3% Energy Regeneration Rate (3.5 / 4 / 4.5 / 5%).
 * - The wearer's Ultimate removes the stacks and gives Cadenza for 1 turn: the wearer's ATK +48% (60 / 72 / 84 / 96%) and all allies'
 *   DMG +24% (28 / 32 / 36 / 40%), the wearer included.
 *
 * Script: the stack is gained `OnListenBeforeAttack` from anything on the team but battle events (`RemoveBattleEvent`), so a summon's
 * action gives none and a memosprite's does; an action of kind `trigger` is not an attack. The stacks go `OnBeforeSkillUse` of the
 * Ultimate. The wearer's Basic ATK always attacks, so its stack is given when it starts (its own Energy is raised by it); every other
 * attack's stack is given when the action ends, before the kits' own reactions.
 *
 * Fribbels has `cantillationStacks` and `cadenzaActive` (ATK for the wearer, DMG for teammates only). It gives the wearer no DMG
 * from Cadenza although the text and the script (`MEquip_23026_Sub2`) do, so the module injects it for the wearer's own attacks.
 * The stacks' Energy Regeneration Rate is applied to the battle's energy here; Fribbels only shows it in its own stats.
 *
 * The passive works only for a wearer on the Path of Harmony.
 *
 * IN-GAME CHECK: "lasting for 1 turn" is read as ending at the end of the wearer's next turn (the turn it is used in not counted);
 * a wearer that takes no turns (Robin in Concerto) keeps it until that turn comes.
 */

const ERR_BY_SUPERIMPOSITION = [0.03, 0.035, 0.04, 0.045, 0.05] as const
const DMG_BY_SUPERIMPOSITION = [0.24, 0.28, 0.32, 0.36, 0.4] as const
const MAX_STACKS = 5

export const CADENZA_MODIFIER = 'lightcone.23026.cadenza'

export const FlowingNightglow: LightConeModule = {
  kind: 'lightCone',
  id: '23026',
  name: 'Flowing Nightglow',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const errPerStack = ERR_BY_SUPERIMPOSITION[level - 1]
    const dmg = DMG_BY_SUPERIMPOSITION[level - 1]
    if (errPerStack === undefined || dmg === undefined) throw new Error(`Flowing Nightglow: superimposition must be 1 to 5, got ${level}`)
    if (wearer.kit.path !== 'Harmony') return {}

    const cadenza = `${CADENZA_MODIFIER}:${me}`
    let stacks = 0
    /** The wearer's Basic ATK already has its stack. */
    let early = false

    const setStacks = (value: number) => {
      const next = Math.min(MAX_STACKS, value)
      party.setStats(me, { energyRegen: party.get(me).energyRegen + (next - stacks) * errPerStack })
      stacks = next
    }

    const up = () => timeline.modifiers.has(me, cadenza) && !party.get(me).downed

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me) return
      if (action.kind === 'ultimate') {
        setStacks(0)
        timeline.modifiers.apply({ id: cadenza, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      } else if (action.kind === 'basic') {
        setStacks(stacks + 1)
        early = true
      }
    })

    const attacked = (action: EngineEvents['actionUsed']) => {
      if (action.actor === me && action.kind === 'basic' && early) {
        early = false
        return
      }
      if (!battle.isAlly(action.actor) || action.summon !== undefined || action.kind === 'trigger') return
      if (action.expectedEnemiesHit > 0) setStacks(stacks + 1)
    }
    timeline.bus.on('actionUsed', attacked)

    return {
      attackerState: () => ({
        lightConeConditionals: { cantillationStacks: stacks, cadenzaActive: up() },
        ...(up() && { injectedBuffs: [{ stat: 'DMG_PERCENT' as const, value: dmg, target: 'selfAndMemosprite' as const, label: 'Flowing Nightglow Cadenza DMG' }] }),
      }),
      teammateState: () => ({ lightConeConditionals: { cadenzaActive: up() } }),
    }
  },
}
