import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Epoch Etched in Golden Blood (23048), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23048`) and the script
 * (`ability-script.mjs --lc 23048`). Summary: ATK +64% to +128% (Fribbels adds it itself). "After using Ultimate to attack,
 * recovers 1 Skill Point. After the wearer uses their Skill on one ally character, increases the Skill DMG dealt by the target
 * by 54% (to 108%) for 3 turn(s)."
 *
 * - Skill Point: `OnAfterAttack` of an Ultimate, so the wearer's Ultimate that hit an enemy.
 * - Skill DMG: `OnAfterSkillUse` with exactly one target. No event names the target, so it is read as in Sacerdos' Relived
 *   Ordeal: the one other ally character that the wearer's Skill put a modifier on. More than one candidate stops the run;
 *   none gives no buff. The buff is a modifier on the target, counted down at the end of its turns, the turn it was given in
 *   not counted (IN-GAME CHECK: the script gives a life time and no phase). A second use on the same target renews it (`ReplaceByCaster`).
 * - Fribbels has the buff as a teammate switch (`skillDmgBoost`, default on), live here.
 *
 * NOT MODELLED: the wearer using the Skill on itself (the script includes it). Fribbels' switch reaches teammates only.
 */

export const EPOCH_ID = '23048'
const TURNS = 3

export const epochModifierId = (wearer: UnitId): string => `lightcone.${EPOCH_ID}.skill_dmg:${wearer}`

export const EpochEtchedInGoldenBlood: LightConeModule = {
  kind: 'lightCone',
  id: EPOCH_ID,
  name: 'Epoch Etched in Golden Blood',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const { modifiers } = timeline
    const id = epochModifierId(me)
    /** Per action serial: the allies the wearer put a modifier on. */
    const given = new Map<number, Set<UnitId>>()

    timeline.bus.on('modifierApplied', ({ modifier }) => {
      const serial = battle.actionSerialInProgress
      if (serial === undefined || modifier.source !== me || modifier.id === id) return
      if (modifier.target === me || !battle.isCharacter(modifier.target)) return
      given.set(serial, (given.get(serial) ?? new Set<UnitId>()).add(modifier.target))
    })

    timeline.bus.on('actionUsed', (action) => {
      const targets = given.get(action.serial)
      given.delete(action.serial)
      if (action.actor !== me) return
      if (action.kind === 'ultimate' && action.enemiesHit.length > 0) battle.gainSkillPoints(1, me)
      if (action.kind !== 'skill' || targets === undefined) return
      if (targets.size > 1) {
        throw new Error(
          `Epoch Etched in Golden Blood (wearer ${me}): its Skill put buffs on ${[...targets].join(', ')}, so its one ally target ` +
            'cannot be told from them.',
        )
      }
      const [target] = targets
      if (target === undefined || battle.party.get(target).downed) return
      modifiers.apply({ id, target, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      teammateState: (attacker) => ({ lightConeConditionals: { skillDmgBoost: modifiers.has(attacker.key, id) } }),
    }
  },
}
