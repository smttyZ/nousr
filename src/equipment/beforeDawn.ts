import type { LightConeModule } from './equipment'

/**
 * Before Dawn (23010), from the in-game text (`node tools/gamedata/lc-text.mjs 23010`), the ability script
 * (`ability-script.mjs --lc 23010`) and Fribbels' `lightcone/5star/BeforeDawn.ts`. CRIT DMG +36 to 60% (a stat) and Skill and
 * Ultimate DMG +18 to 30% (always on): the kernel adds both. "After the wearer uses their Skill or Ultimate, they gain the Somnus
 * Corpus effect. Upon triggering a Follow-Up ATK, Somnus Corpus will be consumed and the Follow-Up ATK DMG increases by 48% (56 /
 * 64 / 72 / 80%)."
 *
 * - Somnus Corpus has no duration and does not stack. It comes after the Skill or Ultimate (script: `OnAfterSkillUse`).
 * - The Follow-Up ATK that consumes it has the boost: it is removed after the attack (script: `OnBeforeHitAll` boosts,
 *   `OnAfterAttack` removes). A follow-up that hits nothing does not consume it.
 * - A follow-up is what the battle reports as one (`followUp`), which includes a summon's such as Lightning-Lord. An action that is a
 *   Skill and also counts as a follow-up consumes it first and then gains it again.
 * - Fribbels' `fuaDmgBoost` (default on) follows whether Somnus Corpus is held.
 *
 * IN-GAME CHECK: that a follow-up that does not attack leaves Somnus Corpus in place.
 * The passive works only for a wearer on the Path of Erudition (Fribbels drops it for any other, so the module does nothing then).
 */

export const BEFORE_DAWN_SOMNUS = 'lightcone.23010.somnus'

export const BeforeDawn: LightConeModule = {
  kind: 'lightCone',
  id: '23010',
  name: 'Before Dawn',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Erudition') return {}
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`Before Dawn: superimposition must be 1 to 5, got ${level}`)
    const id = `${BEFORE_DAWN_SOMNUS}:${me}`
    /** Serials of the wearer's follow-ups in progress that started while Somnus Corpus was held. */
    const consuming = new Set<number>()

    timeline.bus.on('actionStarted', (action) => {
      const serial = battle.actionSerialInProgress
      if (action.actor === me && action.followUp && serial !== undefined && timeline.modifiers.has(me, id)) consuming.add(serial)
    })
    // Before the other listeners, so a follow-up they launch in answer to this Skill or Ultimate already finds it.
    timeline.bus.on('actionUsed', (action) => {
      if (consuming.delete(action.serial) && action.enemiesHit.length > 0) timeline.modifiers.remove(me, id)
      if (action.actor !== me || (action.kind !== 'skill' && action.kind !== 'ultimate')) return
      timeline.modifiers.apply({ id, target: me, source: me })
    }, { priority: 50 })

    return {
      attackerState: () => ({ lightConeConditionals: { fuaDmgBoost: timeline.modifiers.has(me, id) } }),
    }
  },
}
