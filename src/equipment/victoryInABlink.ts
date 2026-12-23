import type { UnitId } from '../engine/events'
import type { LightConeModule } from './equipment'

/**
 * Victory In a Blink (21050), from `node tools/gamedata/lc-text.mjs 21050`; script `--lc 21050`; Fribbels `4star/VictoryInABlink.ts`.
 * Text: "Increases the wearer's CRIT DMG by 12% (to 24%). When the wearer's memosprite uses an ability on an ally target, increases
 * the DMG dealt by all ally targets by 8% (10 / 12 / 14 / 16%), lasting for 3 turn(s)."
 *
 * - CRIT DMG is always on (Fribbels adds it). Fribbels' `teamDmgBuff` is on by default, for the wearer and as a teammate; this module
 *   supplies it for whoever is attacking.
 * - "On an ally target" is read as a memosprite action of the wearer's that hits no enemy (as This Love, Forever does).
 * - Each character holds its own, 3 of its own turns, counted at their end. A memosprite's hits are priced as its owner's.
 * - Two wearers have one each (script: `ReplaceByCaster`), but Fribbels' teammate switch gives each wearer's value separately.
 * - Remembrance wearers only.
 *
 * NOT MODELLED: an ability that hits enemies and also targets an ally.
 * IN-GAME CHECK: the countdown moment (the script names none).
 */
export const VictoryInABlink: LightConeModule = {
  kind: 'lightCone',
  id: '21050',
  name: 'Victory In a Blink',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { bus, modifiers } = battle.timeline
    const id = `lightcone.21050.${me}`
    bus.on('actionUsed', (action) => {
      if (action.owner !== me || action.kind === 'trigger' || action.enemiesHit.length > 0) return
      for (const member of battle.members) modifiers.apply({ id, target: member.key, source: me, duration: { turns: 3, tick: 'turnEnd' } })
    })
    const state = (who: UnitId) => ({ lightConeConditionals: { teamDmgBuff: modifiers.has(who, id) } })
    return { attackerState: () => state(me), teammateState: (attacker) => state(attacker.key) }
  },
}
