import { highestBreakEffectTeammate, isWeaknessImplant } from '../kits/weaknessImplants'
import type { LightConeModule } from './equipment'

/**
 * Never Forget Her Flame (23050), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23050`) and script
 * (`ability-script.mjs --lc 23050`).
 * Summary: Break Effect +60% to +120% (always on, Fribbels adds it). Entering combat, the Break DMG of the wearer and of the
 * teammate who triggered combat, else the one with the highest Break Effect, is +32% to +72%; the same effect does not stack.
 * When the wearer applies a Weakness to an enemy, 1 Skill Point, once; the count resets when the wearer uses their Ultimate
 * (script: `OnBeforeSkillUse`, so the Ultimate's own Weakness already counts).
 *
 * A battle has no trigger of combat, so the teammate is the one with the highest Break Effect, chosen once, at the first
 * action or turn. The Break DMG bonus is Fribbels' `breakDmgBuff`: its teammate default is on, so it is switched off for every
 * other attacker.
 *
 * NOT MODELLED: two wearers on one team are not stopped from stacking the Break DMG bonus.
 */
export const NEVER_FORGET_HER_FLAME_ID = '23050'

export const NeverForgetHerFlame: LightConeModule = {
  kind: 'lightCone',
  id: NEVER_FORGET_HER_FLAME_ID,
  name: 'Never Forget Her Flame',

  create(battle, wearer) {
    const me = wearer.key
    const { bus } = battle.timeline
    let chosen = false
    let partner: string | undefined
    let skillPointGiven = false

    const choose = () => {
      if (chosen) return
      chosen = true
      partner = highestBreakEffectTeammate(battle, me)
    }
    bus.on('turnStart', choose, { priority: 100 })
    bus.on('actionStarted', (action) => {
      choose()
      if (action.actor === me && action.kind === 'ultimate') skillPointGiven = false
    }, { priority: 100 })

    bus.on('modifierApplied', ({ modifier }) => {
      if (skillPointGiven || modifier.source !== me || !isWeaknessImplant(modifier.id) || battle.party.get(me).downed) return
      skillPointGiven = true
      battle.gainSkillPoints(1, me)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { breakDmgBuff: true } }),
      teammateState: (attacker) => ({ lightConeConditionals: { breakDmgBuff: attacker.key === partner } }),
    }
  },
}
