import { JOINT_ATTACK } from './heroOfTriumphantSong'
import type { LightConeModule } from './equipment'

/**
 * Fly Into a Pink Tomorrow (22006), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 22006`), the game's script
 * (`Ability22006`) and Fribbels' `FlyIntoAPinkTomorrow.ts`. S1: CRIT DMG +12% (to +24% at S5), which Fribbels adds itself. On
 * Trailblazer (Remembrance) only: all allies deal +8% DMG (10 / 12 / 14 / 16%), and the Enhanced Basic ATK "Together, We Script
 * Tomorrow!" deals +60% (70 / 80 / 90 / 100%).
 *
 * Fribbels has two switches. `dmgBoost` is the team share, on for a Trailblazer wearer. `enhancedBasicBoost` is on by default and
 * reaches every Basic ATK, so it is turned off except during the Enhanced Basic ATK: the script adds it before that ability
 * (`OnBeforeSkillUse`, `Skill11`) to the wearer and its memosprite and removes it after the attack. Fribbels' switch does not
 * reach the memosprite's hit, so its share of that attack is injected (MEMO hits only).
 */
const WEARERS = ['8007', '8008']
/** The Enhanced Basic ATK's DMG Boost by superimposition (Fribbels' values, which match the text). */
const ENHANCED_BOOST = [0.6, 0.7, 0.8, 0.9, 1.0]

export const FlyIntoAPinkTomorrow: LightConeModule = {
  kind: 'lightCone',
  id: '22006',
  name: 'Fly Into a Pink Tomorrow',

  create(battle, wearer) {
    const me = wearer.key
    const valid = WEARERS.includes(wearer.kernel.unit.characterId)
    let enhanced = false
    const boost = ENHANCED_BOOST[wearer.kernel.unit.superimposition - 1]!

    battle.timeline.bus.on('actionStarted', ({ actor, action }) => {
      if (actor === me && action === JOINT_ATTACK) enhanced = true
    })
    // Before anything else that reacts to the attack.
    battle.timeline.bus.on(
      'actionUsed',
      ({ actor, action }) => {
        if (actor === me && action === JOINT_ATTACK) enhanced = false
      },
      { priority: 100 },
    )

    return {
      attackerState: () => ({
        lightConeConditionals: { enhancedBasicBoost: valid && enhanced },
        // Fribbels' buff stops at the wearer: Mem's half of the Joint ATK gets it here.
        ...(valid && enhanced && {
          injectedBuffs: [
            { stat: 'DMG_PERCENT' as const, value: boost, target: 'selfAndMemosprite' as const, damageType: 'MEMO' as const, label: 'Fly Into a Pink Tomorrow' },
          ],
        }),
      }),
      teammateState: () => ({ lightConeConditionals: { dmgBoost: valid && !battle.party.get(me).downed } }),
    }
  },
}
