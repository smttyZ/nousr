import type { SetModule } from './equipment'

/**
 * The Wind-Soaring Valorous (set 120), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 120`) and the script
 * (`ability-script.mjs --set 120`).
 * 2 pieces: ATK +12%. 4 pieces: CRIT Rate +6%; after the wearer uses a Follow-Up ATK, Ultimate DMG +36% for 1 turn. The stats are
 * always on and Fribbels adds them; its set switch (default off) is the Ultimate DMG.
 *
 * The script gives it `OnBeforeAttack` of a Follow-Up (`Insert`), so the Follow-Up that gives it already has it (it matters only for a
 * Follow-Up that is also Ultimate DMG). A summon's Follow-Up counts as the wearer's when the wearer is its actor (Lightning-Lord).
 *
 * IN-GAME CHECK: "1 turn" ends at the end of the wearer's next turn; one given during the wearer's own turn covers the next one.
 */

const NAME = 'The Wind-Soaring Valorous'
export const VALOROUS_MODIFIER = 'set.120.ult_dmg'

export const TheWindSoaringValorous: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '120',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    const { modifiers, bus } = battle.timeline
    const id = `${VALOROUS_MODIFIER}:${me}`

    bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'followUp') return
      modifiers.apply({ id, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: modifiers.has(me, id) } }),
    }
  },
}
