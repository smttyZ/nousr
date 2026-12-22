import type { SetModule } from './equipment'

/**
 * City of Converging Stars (set 326), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 326`).
 * 2 pieces: when the wearer uses a Follow-Up ATK, ATK +24% for 2 turns. When an enemy is defeated, all allies' CRIT DMG
 * +12% for the battle. Fribbels' set conditional: 0 off, 1 ATK only, 2 CRIT DMG only, 3 both. The module supplies 0 or 1.
 *
 * - The Follow-Up that grants the ATK already has it (the game's script, `MRelic_326_Main`: OnBeforeAttack). It counts down at the
 *   end of the wearer's turns.
 *
 * NOT MODELLED: the CRIT DMG when an enemy is defeated (enemies never die, S6).
 */

const ATK_BUFF = 'set.326.atk'
const TURNS = 2

export const CityOfConvergingStars: SetModule = {
  kind: 'set',
  type: 'ornament',
  name: 'City of Converging Stars',
  setId: '326',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'followUp') return
      timeline.modifiers.apply({ id: ATK_BUFF, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { 'City of Converging Stars': timeline.modifiers.has(me, ATK_BUFF) ? 1 : 0 } }),
    }
  },
}
