import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * Moment of Victory (23005), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23005`) and ability script
 * (`ability-script.mjs --lc 23005`). S1 (S5): DEF +24% (40%) and Effect Hit Rate +24% (40%) (stats, Fribbels adds them). "Increases
 * the chance for the wearer to be attacked by enemies. When the wearer is attacked, increase their DEF by an extra 24% (40%)
 * until the end of the wearer's turn."
 *
 * - The chance to be attacked: +200% aggro (the data's first parameter; the text gives no number).
 * - The extra DEF: from an attack on the wearer to the end of its next turn (the script resets it at `OnPhase2`). An attack is
 *   spread over the allies (expected value), so the DEF is the extra DEF times the chance the wearer was attacked at least once
 *   since that turn end. It is injected (Fribbels' `selfAttackedDefBuff` switch, on by default, is off), so it can be fractional.
 */

export const MOMENT_OF_VICTORY_AGGRO = 2
const EXTRA_DEF = [0.24, 0.28, 0.32, 0.36, 0.4] as const

export const MomentOfVictory: LightConeModule = {
  kind: 'lightCone',
  id: '23005',
  name: 'Moment of Victory',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const value = EXTRA_DEF[wearer.kernel.unit.superimposition - 1]!
    /** The chance the wearer was attacked since its last turn end. */
    let attacked = 0

    party.setAggroModifier(me, 'lightcone.23005', MOMENT_OF_VICTORY_AGGRO)
    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit === me) attacked = 1 - (1 - attacked) * (1 - attackedChance(battle, hit))
    })
    timeline.bus.on('turnEnd', ({ unit }) => {
      if (unit === me) attacked = 0
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { selfAttackedDefBuff: false },
        ...(attacked > 0 && {
          injectedBuffs: [{ stat: 'DEF_PERCENT' as const, value: value * attacked, target: 'self' as const, label: 'Moment of Victory' }],
        }),
      }),
    }
  },
}
