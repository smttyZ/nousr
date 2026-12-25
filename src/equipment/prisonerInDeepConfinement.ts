import type { SetModule } from './equipment'

/**
 * Prisoner in Deep Confinement (set 116), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 116`).
 * 2 pieces: ATK +12% (Fribbels adds it). 4 pieces: the wearer ignores 6% of an enemy's DEF for every DoT it is afflicted
 * with, at most 3 DoTs.
 *
 * The module supplies Fribbels' count (`PrisonerInDeepConfinement.ts`, `0.06 x value`) per enemy: the DoT states on it,
 * from any source (`battle/dots.ts`), capped at 3. Without it Fribbels' default would apply.
 *
 * NOT MODELLED: Weakness Break DoTs (DESIGN.md, K7b), which would count in game.
 */
const NAME = 'Prisoner in Deep Confinement'
const MAX_DOTS = 3

export const PrisonerInDeepConfinement: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '116',

  create(battle, _wearer, pieces) {
    if (pieces < 4) return {}
    return {
      attackerState: (enemy) => {
        return { setConditionals: { [NAME]: Math.min(MAX_DOTS, battle.dots.count(enemy)) } }
      },
    }
  },
}
