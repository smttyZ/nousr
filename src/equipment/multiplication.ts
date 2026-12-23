import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Multiplication (20015), from the 4.7.0 in-game text (`lc-text.mjs 20015`) and script (`ability-script.mjs --lc 20015`).
 * Text: "After the wearer uses their Basic ATK, their next action will be Advanced Forward by 12% (14/16/18/20%)."
 *
 * The script cuts the delay cost of the Basic ATK's own turn, which is the same as advancing the wearer once the Basic ATK
 * is done.
 *
 * IN-GAME CHECK: a Basic ATK used outside the wearer's own turn also advances it here.
 */
const ADVANCE = [0.12, 0.14, 0.16, 0.18, 0.2] as const

export const Multiplication: LightConeModule = {
  kind: 'lightCone',
  id: '20015',
  name: 'Multiplication',

  create(battle, wearer) {
    const me = wearer.key
    const advance = ADVANCE[superimpositionOf(wearer, 'Multiplication') - 1]!
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'basic' && battle.timeline.has(me)) battle.timeline.advance(me, advance)
    })
    return {}
  },
}
