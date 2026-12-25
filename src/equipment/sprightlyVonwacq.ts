import type { SetModule } from './equipment'

/**
 * Sprightly Vonwacq (set 308), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 308`) and script
 * (`ability-script.mjs --set 308`). 2 pieces: Energy Regeneration Rate +5% (always on: Fribbels adds it and the runner takes the
 * rate from the basic stats), and "when the wearer's SPD reaches 120 or higher, the wearer's action is Advanced Forward by 40%
 * immediately upon entering battle" (script: `OnEnterBattle`, wave count 1, `ModifyActionDelay`).
 *
 * The SPD is read on the timeline's `battleStart`, after every kit's own start-of-battle effects.
 *
 * IN-GAME CHECK: whether a SPD buff given at the start of battle counts toward the 120.
 */
const SPD_NEEDED = 120
const ADVANCE = 0.4
const EPS = 1e-9

export const SprightlyVonwacq: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Sprightly Vonwacq',
  setId: '308',

  create(battle, wearer) {
    const me = wearer.key
    battle.timeline.bus.on('battleStart', () => {
      if (battle.timeline.spd(me) >= SPD_NEEDED - EPS) battle.timeline.advance(me, ADVANCE)
    })
    return {}
  },
}
