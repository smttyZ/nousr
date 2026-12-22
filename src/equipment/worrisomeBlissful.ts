import type { UnitId } from '../engine/events'
import { countsAsFollowUp } from '../kits/followUps'
import type { LightConeModule } from './equipment'

/**
 * Worrisome, Blissful (23016), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23016`) and script
 * (`ability-script.mjs --lc 23016`). Summary: CRIT Rate and Follow-Up DMG (always on, Fribbels adds both). After the wearer's
 * Follow-Up ATK the target gets "Tame" (max 2, no duration); allies hitting a Tame enemy have more CRIT DMG per stack (Fribbels'
 * `targetTameStacks`, for the wearer and its teammates).
 *
 * - The script adds it in `OnAfterAttack` to the attacked targets, so the Follow-Up that adds a stack does not have it.
 * - Tame is a debuff (a state inflicted on the enemy), so it counts for "debuffed" effects. A random-target attack adds its
 *   chance of hitting (a fractional stack).
 * - "Follow-Up ATK" includes the actions of `followUps.ts` (Topaz's Basic ATK and Skill, Feixiao's Ultimate).
 */

const TAME = 'lightcone.23016.tame'
const MAX_STACKS = 2

export const WorrisomeBlissful: LightConeModule = {
  kind: 'lightCone',
  id: '23016',
  name: 'Worrisome, Blissful',

  create(battle, wearer) {
    const me = wearer.key
    const { modifiers, bus } = battle.timeline
    const id = `${TAME}:${me}`
    const stacks = (enemy: UnitId) => modifiers.get(enemy, id)?.stacks ?? 0

    /** The wearer's Follow-Ups in progress, and for each enemy the current one reaches, the chance it was hit. */
    let following = 0
    const reached = new Map<UnitId, number>()
    const done = new Set<UnitId>()

    bus.on('actionStarted', (action) => {
      if (action.actor !== me || !countsAsFollowUp(battle, action)) return
      following += 1
      reached.clear()
      done.clear()
    })
    bus.on('damageDealt', (hit) => {
      if (following === 0 || hit.attacker !== me || !(hit.chance > 0)) return
      reached.set(hit.enemy, Math.max(reached.get(hit.enemy) ?? 0, hit.chance))
    })
    // `OnAfterAttack`: applied when the attack has resolved, still inside the action, once per action and enemy.
    bus.on('attackResolved', (attack) => {
      if (following === 0 || attack.attacker !== me) return
      for (const [enemy, chance] of reached) {
        if (done.has(enemy)) continue
        done.add(enemy)
        battle.applyDebuff({ id, target: enemy, source: me, chance, stacks: Math.min(MAX_STACKS, stacks(enemy) + chance) })
      }
      reached.clear()
    })
    bus.on(
      'actionUsed',
      (action) => {
        if (action.actor === me && countsAsFollowUp(battle, action)) following = Math.max(0, following - 1)
      },
      { priority: 100 },
    )

    const state = (enemy: UnitId) => ({ lightConeConditionals: { targetTameStacks: stacks(enemy) } })
    return {
      attackerState: state,
      teammateState: (_attacker, enemy) => state(enemy),
    }
  },
}
