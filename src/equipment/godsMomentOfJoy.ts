import type { SetModule } from './equipment'

/**
 * God's Moment of Joy (ornament set 329), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 329`) and its script
 * (`ability-script.mjs --set 329`). "Increases the wearer's SPD by 6%. When the wearer's Elation stat reaches 40% or higher,
 * advances the wearer's action by 40% immediately upon entering combat."
 *
 * - SPD +6% is Fribbels'.
 * - The advance is judged once, when the battle starts (script: OnEnterBattle of the first wave), on the Elation the kernel reports
 *   for the wearer in that state. It is read at `battleStart`, after every kit's own start-of-battle effects.
 */

const ELATION_NEEDED = 0.4
const ADVANCE = 0.4
/** Fribbels keeps stats in 32-bit floats, so 40% can read as a hair less. */
const PRECISION = 1e-5

export const GodsMomentOfJoy: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: "God's Moment of Joy",
  setId: '329',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const stop = timeline.bus.on('battleStart', () => {
      stop()
      if ((battle.combatStats(me).ELATION ?? 0) >= ELATION_NEEDED - PRECISION) timeline.advance(me, ADVANCE)
    })
    return {}
  },
}
