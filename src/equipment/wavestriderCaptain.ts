import type { SetModule } from './equipment'
import { onTargetedByAlly } from './targetedByAlly'

/**
 * Wavestrider Captain (relic set 126), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 126`).
 * Ability script: `ability-script.mjs --set 126`.
 * Summary: 2 pieces, CRIT DMG +16% (always on, Fribbels adds it). 4 pieces: when the wearer is the target of another
 * ally's ability it gains 1 "Help" (up to 2). When the wearer uses its Ultimate with 2 "Help", it consumes them all and
 * gains ATK +48% for 1 turn.
 *
 * Fribbels has one switch for the ATK (by set name), which this module turns on only while the buff is up. The script
 * adds the buff on OnBeforeSkillUse of the Ultimate, so the Ultimate itself gets it. "Target of an ability" is inferred
 * from what the ally's action did (targetedByAlly.ts).
 *
 * IN-GAME CHECK: the turn phase that counts the 1 turn down. Read as the end of the wearer's turn (extra turns included).
 * IN-GAME CHECK: whether "Help" is lost when the Ultimate is used with fewer than 2. Read as kept.
 */

const NAME = 'Wavestrider Captain'
const HELP_MAX = 2

export const wavestriderModifierId = (wearer: string): string => `set.126.atk:${wearer}`

export const WavestriderCaptain: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '126',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    const { timeline } = battle
    const id = wavestriderModifierId(me)
    let help = 0

    onTargetedByAlly(battle, wearer, {
      targeted: () => {
        help = Math.min(HELP_MAX, help + 1)
      },
    })
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate' || help < HELP_MAX) return
      help = 0
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: 1, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, id) } }),
    }
  },
}
