import type { SetModule } from './equipment'

/**
 * Tengoku@Livestream (ornament set 324), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 324`) and its script
 * (`ability-script.mjs --set 324`). 2 pieces: CRIT DMG +16% (always on, Fribbels adds it). 3 or more Skill Points consumed in the
 * same turn: CRIT DMG +32% more for 3 turns.
 *
 * - The count starts again at the start of any unit's turn (`OnListenTurnPhase1Begin`), and it triggers once per turn.
 * - "Consumed" is `skillPointsChanged` with a negative amount by the wearer (Sparxie's Thrill included).
 * - 3 of the wearer's turns, counted at their end; the turn it is gained in does not count, so it is up then and for 3 more.
 *   IN-GAME CHECK: the script names no countdown moment.
 */

export const KEY = 'set.324'
const NEEDED = 3
const TURNS = 3
const SET = 'Tengoku@Livestream'

export const TengokuLivestream: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: SET,
  setId: '324',

  create(battle, wearer) {
    const me = wearer.key
    const id = `${KEY}:${me}`
    const { modifiers, bus } = battle.timeline
    let thisTurn = 0
    let done = false
    bus.on('turnStart', () => {
      thisTurn = 0
      done = false
    })
    bus.on('skillPointsChanged', (change) => {
      if (change.by !== me || !(change.amount < 0) || done) return
      thisTurn -= change.amount
      if (thisTurn < NEEDED - 1e-9) return
      done = true
      modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ setConditionals: { [SET]: modifiers.has(me, id) } }) }
  },
}
