import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Hey, Over Here (22001), from the 4.7.0 in-game text (`lc-text.mjs 22001`) and script (`ability-script.mjs --lc 22001`).
 * Text: Max HP +8% (9/10/11/12%). "When the wearer uses their Skill, increases Outgoing Healing by 16% (19/22/25/28%), lasting
 * for 2 turn(s)."
 *
 * The HP is always on and Fribbels adds it. Fribbels' switch `postSkillHealBuff` (default on) is set from a modifier applied
 * before the Skill (`OnBeforeSkillUse`, so the Skill's own heal has it), for 2 of the wearer's turns, dropping at the end of
 * each, the turn of application not counted.
 */
export const HeyOverHere: LightConeModule = {
  kind: 'lightCone',
  id: '22001',
  name: 'Hey, Over Here',

  create(battle, wearer) {
    const me = wearer.key
    superimpositionOf(wearer, 'Hey, Over Here')
    const id = `lightcone.22001.ohb:${me}`
    battle.timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'skill') return
      battle.timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 2, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ lightConeConditionals: { postSkillHealBuff: battle.timeline.modifiers.has(me, id) } }) }
  },
}
