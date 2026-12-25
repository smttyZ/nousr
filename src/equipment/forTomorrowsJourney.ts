import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * For Tomorrow's Journey (22002), from the 4.7.0 in-game text (`lc-text.mjs 22002`) and script (`ability-script.mjs --lc 22002`).
 * Text: ATK +16% (20/24/28/32%). "After the wearer uses their Ultimate, increases their DMG dealt by 18% (21/24/27/30%),
 * lasting for 1 turn(s)."
 *
 * The ATK is always on and Fribbels adds it. Fribbels' switch `ultDmgBuff` (default on) is set from a modifier on the wearer,
 * applied after the Ultimate (`OnAfterSkillUse`), for 1 of the wearer's turns, dropping at its end (the turn of application
 * not counted).
 */
export const ForTomorrowsJourney: LightConeModule = {
  kind: 'lightCone',
  id: '22002',
  name: "For Tomorrow's Journey",

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, "For Tomorrow's Journey")
    const id = `lightcone.22002.dmg:${me}`
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      battle.timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ lightConeConditionals: { ultDmgBuff: battle.timeline.modifiers.has(me, id) } }) }
  },
}
