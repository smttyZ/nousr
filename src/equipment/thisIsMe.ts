import type { HitPart } from '../battle/battle'
import { enemyHitChances } from '../battle/hitProbability'
import type { UnitId } from '../engine/events'
import { EXTRA_ABILITY, type CopiedExtraHit } from '../kernel/types'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * This Is Me! (21030), from the 4.7.0 in-game text (`lc-text.mjs 21030`) and script (`ability-script.mjs --lc 21030`).
 * Text: DEF +16% (20/24/28/32%). "Increases the DMG of the wearer when they use their Ultimate by 60% (75/90/105/120%) of the
 * wearer's DEF. This effect only applies 1 time per enemy target during each use of the wearer's Ultimate."
 *
 * - The first DEF is always on and Fribbels adds it. Fribbels does not implement the rest (its switch `defScalingUltDmg` does
 *   nothing; it is kept off, so that a later version cannot count it twice).
 * - Script: base damage added to the first Ultimate hit on each enemy (`OnBeforeHit`, `AttackData_DamageValue`), so it is Ultimate DMG
 *   with that hit's CRIT, DMG boosts and element. It is a copy of the Ultimate's own hit that scales on DEF (`CopiedExtraHit`), dealt as
 *   the attack starts: an Ultimate that breaks the enemy has not yet broken it for this damage. The log shows it as 'EXTRA'.
 * - An Ultimate that reaches an enemy only with a chance gives it that chance of the damage; later attacks of the same Ultimate, the
 *   chance that it was not hit before. An Ultimate that deals no damage (Gepard) gets nothing.
 */

const MULTIPLE = [0.6, 0.75, 0.9, 1.05, 1.2] as const
const ID = 'lightcone.21030.def'

export const ThisIsMe: LightConeModule = {
  kind: 'lightCone',
  id: '21030',
  name: 'This Is Me!',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Preservation') return {}
    const me = wearer.key
    const multiple = MULTIPLE[superimpositionOf(wearer, 'This Is Me!') - 1]!
    const { bus } = battle.timeline
    /** During an Ultimate of the wearer's: the chance that each enemy was already hit by it. */
    let hitBefore: Map<UnitId, number> | undefined
    /** Set only while the damage is dealt, so no other price of the wearer's asks for the hit. */
    let extra: CopiedExtraHit | undefined

    bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') hitBefore = new Map()
    })
    bus.on('actionUsed', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') hitBefore = undefined
    })
    bus.on('attackStarted', ({ attacker, ability, parts }) => {
      if (hitBefore === undefined || attacker !== me || ability !== 'ULT') return
      const own = parts.filter((p) => p.additional !== true && p.scaling > 0)
      if (own.length === 0) return
      const before = hitBefore
      const chances = enemyHitChances({ attacks: [own], enemies: battle.enemies.ids, primary: battle.primary })
      extra = { id: ID, damageType: 'SAME', copyOf: { ability, hit: own[0]!.hit }, scalingStat: 'DEF', multiple: 1 }
      try {
        const dealt = battle.enemies.ids.flatMap((target): HitPart[] => {
          const had = before.get(target) ?? 0
          const chance = chances[target]! * (1 - had)
          if (!(chance > 1e-12)) return []
          before.set(target, had + chance)
          const hit = battle.extraHitIndex(me, ID, target)
          return [{ shape: 'single', target, scaling: multiple * chance, hit, additional: true, ...(chance < 1 - 1e-12 && { random: { hits: 1, chance, group: target } }) }]
        })
        if (dealt.length > 0) battle.attack({ attacker: me, ability: EXTRA_ABILITY, parts: dealt })
      } finally {
        extra = undefined
      }
    })

    return { attackerState: () => ({ lightConeConditionals: { defScalingUltDmg: false }, ...(extra && { extraHits: [extra] }) }) }
  },
}
