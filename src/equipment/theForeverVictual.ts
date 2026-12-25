import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * The Forever Victual (22005), from the 4.7.0 in-game text (`lc-text.mjs 22005`) and script (`ability-script.mjs --lc 22005`).
 * Text: ATK +16% (20/24/28/32%). "After the wearer uses Skill, increases ATK by 8% (10/12/14/16%), stacking up to 3 times."
 *
 * The first ATK is always on and Fribbels adds it. Fribbels' slider `atkStacks` (0 to 3, default 3) is set to the number of
 * Skills used so far, counted after each (`OnAfterSkillUse`), so the first Skill has none. The stacks do not run out.
 */
export const TheForeverVictual: LightConeModule = {
  kind: 'lightCone',
  id: '22005',
  name: 'The Forever Victual',

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, 'The Forever Victual')
    let stacks = 0
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'skill') stacks = Math.min(3, stacks + 1)
    })
    return { attackerState: () => ({ lightConeConditionals: { atkStacks: stacks } }) }
  },
}
