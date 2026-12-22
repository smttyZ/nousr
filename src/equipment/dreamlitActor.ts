import type { UnitId } from '../engine/events'
import type { EquipmentInstance, SetModule, SetPieces } from './equipment'

/**
 * Dreamlit Actor (set 133), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 133`) and its script
 * (`ability-script.mjs --set 133`).
 * 2 pieces: SPD +6%, always on (Fribbels adds it). 4 pieces: "When the wearer uses Skill or Ultimate on one other ally
 * target, +16% Elation to that target for 3 turns; if wearer has 10 or more Certified Banger, additionally all allies'
 * CRIT DMG +12% for 3 turns."
 *
 * The target is read as `sacerdosRelivedOrdeal.ts` reads it: the one ally character the wearer's own Skill or Ultimate
 * put a modifier of its own on. The Certified Banger is the wearer's BEFORE the ability (script: `OnBeforeSkillUse`).
 *
 * Pricing: the wearer passes Fribbels' select, 2 while it holds the CRIT DMG and 0 otherwise. The ally holding the
 * Elation gets the team form `teamRelicSet` "Dreamlit Actor", which is +16% Elation AND +12% CRIT DMG with no switch
 * between them, so an Elation buff without the CRIT DMG cannot be priced and stops the run.
 *
 * NOT MODELLED: the +12% CRIT DMG on allies other than the wearer and the ability's target (equipment has no way to
 * inject a single buff).
 *
 * IN-GAME CHECK: the 3 turns count each holder's own turns, at the end of each.
 */

const NAME = 'Dreamlit Actor'
const TURNS = 3
const BANGER_NEEDED = 10

export const dreamlitElationId = (wearer: UnitId): string => `set.133.elation:${wearer}`
export const dreamlitCritId = (wearer: UnitId): string => `set.133.cd:${wearer}`

export const DreamlitActor: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '133',

  create(battle, wearer, pieces: SetPieces): EquipmentInstance {
    if (pieces < 4) return { attackerState: () => ({ setConditionals: { [NAME]: 0 } }) }

    const me = wearer.key
    const { timeline, party, elation } = battle
    const { modifiers } = timeline
    const elationId = dreamlitElationId(me)
    const critId = dreamlitCritId(me)
    /** Per action serial of the wearer's: its CB before the ability, and the allies each modifier id went to. */
    const open = new Map<number, { banger: number, byId: Map<string, Set<UnitId>> }>()

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || actor !== me || (kind !== 'skill' && kind !== 'ultimate')) return
      open.set(serial, { banger: elation.certifiedBanger(me), byId: new Map() })
    })

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      const action = serial === undefined ? undefined : open.get(serial)
      if (action === undefined || modifier.source !== me) return
      if (modifier.target === me || !battle.isCharacter(modifier.target)) return
      const allies = action.byId.get(modifier.id) ?? new Set<UnitId>()
      allies.add(modifier.target)
      action.byId.set(modifier.id, allies)
    })

    timeline.bus.on('actionUsed', (action) => {
      const mine = open.get(action.serial)
      if (mine === undefined) return
      open.delete(action.serial)
      const candidates = new Set<UnitId>()
      for (const allies of mine.byId.values()) if (allies.size === 1) candidates.add([...allies][0]!)
      if (candidates.size > 1) {
        throw new Error(
          `${NAME} (wearer ${me}): its ${action.kind} '${action.action}' put single-ally buffs on ${[...candidates].join(', ')}, so its ` +
            'one ally target cannot be told from them.',
        )
      }
      const [target] = candidates
      if (target === undefined || party.get(target).downed) return
      const duration = { turns: TURNS, tick: 'turnEnd' as const }
      modifiers.apply({ id: elationId, target, source: me, duration })
      if (mine.banger < BANGER_NEEDED) return
      for (const member of battle.members) {
        if (!party.get(member.key).downed) modifiers.apply({ id: critId, target: member.key, source: me, duration })
      }
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: modifiers.has(me, critId) ? 2 : 0 } }),
      teammateState: (attacker) => {
        if (!modifiers.has(attacker.key, elationId)) return {}
        if (!modifiers.has(attacker.key, critId)) {
          throw new Error(`${NAME} (wearer ${me}): its Elation on ${attacker.key} without its CRIT DMG (under ${BANGER_NEEDED} Certified Banger) is not modelled`)
        }
        return { teamRelicSet: NAME }
      },
    }
  },
}
