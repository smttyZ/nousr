import { EXTRA_ABILITY, type AdditionalExtraHit } from '../kernel/types'
import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Hidden Shadow (20018), from `node tools/gamedata/lc-text.mjs 20018`; script `--lc 20018`; Fribbels `3star/HiddenShadow.ts`.
 * Text: "After using Skill, the wearer's next Basic ATK deals Additional DMG equal to 60% (75 / 90 / 105 / 120%) of ATK to the
 * target enemy."
 *
 * - Ready once the Skill is over (script: `OnAfterSkillUse`); a second Skill does not add another. Any Basic ATK uses it up, a
 *   Follow-Up or an Ultimate in between does not.
 * - The hit is the wearer's own extra hit (`extraHits`), dealt after the Basic ATK (script: `OnAfterAttack`) to the enemy it was aimed
 *   at, neighbours not. Fribbels' `basicAtkBuff` (on by default) hangs the same hit on every Basic ATK, so it is off.
 * - Nihility wearers only.
 */

const MULTIPLE = [0.6, 0.75, 0.9, 1.05, 1.2] as const
const HIT: AdditionalExtraHit = { id: 'lightcone.20018.additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export const HiddenShadow: LightConeModule = {
  kind: 'lightCone',
  id: '20018',
  name: 'Hidden Shadow',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const multiple = MULTIPLE[superimpositionOf(wearer, 'Hidden Shadow') - 1]!
    const { bus } = battle.timeline
    let ready = false
    /** The enemy the Basic ATK in progress was aimed at. */
    let target: UnitId | undefined

    bus.on('actionStarted', ({ actor }) => {
      if (actor === me) target = undefined
    })
    bus.on('attackResolved', ({ attacker, parts }) => {
      const aimed = parts.find((p) => p.additional !== true)
      if (attacker !== me || aimed === undefined || target !== undefined) return
      target = ('target' in aimed ? aimed.target : undefined) ?? battle.primary
    })
    bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== me) return
      if (kind === 'skill') ready = true
      if (kind !== 'basic' || !ready) return
      ready = false
      if (target === undefined) return
      const hit = battle.extraHitIndex(me, HIT.id, target)
      battle.attack({ attacker: me, ability: EXTRA_ABILITY, parts: [{ shape: 'single', target, scaling: multiple, hit, additional: true }] })
    })

    return { attackerState: () => ({ lightConeConditionals: { basicAtkBuff: false }, extraHits: [HIT] }) }
  },
}
