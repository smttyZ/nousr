import type { SetModule } from './equipment'

/**
 * The Edacious Heretic (set 134), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs --set 134`) and its script
 * (`ability-script.mjs --set 134`).
 * 2 pieces: CRIT DMG +16% (Fribbels adds it). 4 pieces: Basic ATK DMG +36% (Fribbels adds it), and "When the wearer uses
 * Basic ATK, increases the wearer's ATK by 20%, lasting for 2 turn(s)" (Fribbels: `enabledTheEdaciousHeretic`).
 *
 * The buff goes on at `actionStarted`, so the Basic ATK that triggers it has it (script: `OnBeforeSkillUse`). It counts down at
 * the end of the wearer's turns, not the one it was applied in.
 */

const NAME = 'The Edacious Heretic'
const TURNS = 2

export const edaciousHereticId = (wearer: string): string => `set.134.atk:${wearer}`

export const TheEdaciousHeretic: SetModule = {
  kind: 'set',
  type: 'relic',
  name: NAME,
  setId: '134',

  create(battle, wearer, pieces) {
    if (pieces < 4) return {}
    const me = wearer.key
    const id = edaciousHereticId(me)
    const { timeline } = battle

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'basic') timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    return {
      attackerState: () => ({ setConditionals: { [NAME]: timeline.modifiers.has(me, id) } }),
    }
  },
}
