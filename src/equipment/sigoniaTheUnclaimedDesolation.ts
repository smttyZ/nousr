import type { SetModule } from './equipment'

/**
 * Sigonia, the Unclaimed Desolation (set 313), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 313`) and
 * script (`ability-script.mjs --set 313`). 2 pieces: CRIT Rate +4% (always on, Fribbels adds it), and CRIT DMG +4% per defeated
 * enemy, 10 stacks at most. Enemies never die here, so there are never any stacks. Fribbels' default is 4 stacks, so the module
 * sets 0.
 */
export const SigoniaTheUnclaimedDesolation: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'Sigonia, the Unclaimed Desolation',
  setId: '313',

  create() {
    return { attackerState: () => ({ setConditionals: { 'Sigonia, the Unclaimed Desolation': 0 } }) }
  },
}
