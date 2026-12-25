import type { LightConeModule } from './equipment'

/**
 * Flame of Blood, Blaze My Path (23039), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23039`). S1: Max HP +18%
 * (Fribbels adds it) and Incoming Healing +20%. "When using Skill or Ultimate, consumes HP equal to 6% of the wearer's Max HP
 * and increases the DMG dealt by this attack by 30%. If this effect's consumed HP is greater than 500, the DMG additionally
 * increases by 30%. If the current HP is not sufficient, this effect reduces the wearer's current HP down to 1." (S2 to S5:
 * 6.5 / 7 / 7.5 / 8% HP and 35 / 40 / 45 / 50% DMG.)
 *
 * Script (`ability-script.mjs --lc 23039`): the HP goes at `OnBeforeSkillUse` of a Skill or Ultimate, so before the ability's own
 * HP cost, and the DMG buff is removed at `OnAfterSkillUse`. Fribbels' one switch `skillUltDmgBoost` is on for exactly that action.
 *
 * NOT MODELLED:
 * - Incoming Healing +20% to 40% (`Party.heal` has no incoming-healing hook).
 * - The 500 HP condition is read by Fribbels from the wearer's Max HP, not from the HP really consumed: a wearer so low that the
 *   cost is cut to 500 or less still gets the second half.
 */

const HP_SHARE = [0.06, 0.065, 0.07, 0.075, 0.08]

export const FlameOfBloodBlazeMyPath: LightConeModule = {
  kind: 'lightCone',
  id: '23039',
  name: 'Flame of Blood, Blaze My Path',

  create(battle, wearer) {
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    const share = HP_SHARE[level - 1]
    if (share === undefined) throw new Error(`Flame of Blood, Blaze My Path: superimposition must be 1 to 5, got ${level}`)
    let active: 'skill' | 'ultimate' | undefined

    battle.timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || (kind !== 'skill' && kind !== 'ultimate')) return
      active = kind
      battle.party.consumeHp(me, share * battle.party.get(me).maxHp, me)
    })
    battle.timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor === me && kind === active) active = undefined
    })

    return { attackerState: () => ({ lightConeConditionals: { skillUltDmgBoost: active !== undefined } }) }
  },
}
