import type { SetModule } from './equipment'

/**
 * Celestial Differentiator (ornament set 305), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 305`)
 * and the script (`ability-script.mjs --set 305`). 2 pieces: CRIT DMG +16% (always on, Fribbels). If the wearer's CRIT
 * DMG is 120% or more on entering battle, CRIT Rate +60% until the end of the wearer's first attack.
 *
 * Fribbels has a switch (off by default) that tests the out-of-combat CRIT DMG. The script tests the CRIT DMG in battle,
 * so the switch stays off and the module injects the CRIT Rate itself. It reads the wearer's CRIT DMG once, at the first
 * turn or action of the battle (after the techniques), and ends at the end of the wearer's first action that hits.
 */
export const SET_NAME = 'Celestial Differentiator'
export const CRIT_DMG_THRESHOLD = 1.2
export const CRIT_RATE = 0.6

export const CelestialDifferentiator: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: SET_NAME,
  setId: '305',

  create(battle, wearer) {
    const me = wearer.key
    const { bus } = battle.timeline
    let state: 'unread' | 'on' | 'off' = 'unread'

    const read = () => {
      if (state !== 'unread') return
      state = (battle.combatStats(me).CD ?? 0) >= CRIT_DMG_THRESHOLD - 1e-9 ? 'on' : 'off'
    }
    bus.on('turnStart', read, { priority: 100 })
    bus.on('actionStarted', read, { priority: 100 })
    // Before anything that reacts to the attack.
    bus.on(
      'actionUsed',
      (action) => {
        if (action.actor === me && action.kind !== 'trigger' && action.enemiesHit.length > 0) state = 'off'
      },
      { priority: 10 },
    )

    return {
      attackerState: () => ({
        setConditionals: { [SET_NAME]: false },
        ...(state === 'on' && { injectedBuffs: [{ stat: 'CRIT_RATE' as const, value: CRIT_RATE, target: 'self' as const, label: SET_NAME }] }),
      }),
    }
  },
}
