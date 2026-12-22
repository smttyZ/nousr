import type { SetModule } from './equipment'

/**
 * Band of Sizzling Thunder (set 109), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 109`). 2 pieces: Lightning
 * DMG +10% (Fribbels). 4 pieces: when the wearer uses their Skill, ATK +20% for 1 turn. The script (`MRelic_109_Main`) acts on
 * `OnBeforeSkillUse`, so the Skill itself has it. Counted at the end of the wearer's turns, not the turn it was given in.
 */

export const BAND_ATK = 'set.109.atk'

export const BandOfSizzlingThunder: SetModule = {
  kind: 'set',
  type: 'relic',
  name: 'Band of Sizzling Thunder',
  setId: '109',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    const { timeline } = battle
    const id = `${BAND_ATK}:${me}`

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor === me && action.kind === 'skill') {
        timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
      }
    })

    return {
      attackerState: () => ({ setConditionals: { 'Band of Sizzling Thunder': timeline.modifiers.has(me, id) } }),
    }
  },
}
