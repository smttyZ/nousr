import type { SetModule } from './equipment'

/**
 * Hunter of Glacial Forest (set 104), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 104`). 2 pieces: Ice DMG
 * +10% (Fribbels). 4 pieces: after the wearer uses their Ultimate, CRIT DMG +25% for 2 turns. Counted at the end of the wearer's
 * turns, not the turn it was given in.
 *
 * The text says "after", so the Ultimate that gives it does not have it. The script (`MRelic_104_Main`) adds it on
 * `OnBeforeSkillUse` of the Ultimate, which would give it to that Ultimate too: the text is followed.
 * IN-GAME CHECK: does the Ultimate that grants the buff already deal damage with the +25% CRIT DMG?
 */

export const HUNTER_CRIT_DMG = 'set.104.crit_dmg'

export const HunterOfGlacialForest: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Hunter of Glacial Forest',
  setId: '104',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    const { timeline } = battle
    const id = `${HUNTER_CRIT_DMG}:${me}`

    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'ultimate') {
        timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 2, tick: 'turnEnd' } })
      }
    })

    return {
      attackerState: () => ({ setConditionals: { 'Hunter of Glacial Forest': timeline.modifiers.has(me, id) } }),
    }
  },
}
