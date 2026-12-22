import type { LightConeModule } from './equipment'

/**
 * Indelible Promise (21042), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21042`) and script
 * (`ability-script.mjs --lc 21042`).
 * Break Effect +28% (to 56%) is always on and Fribbels adds it. "When the wearer uses their Ultimate, increases CRIT Rate by
 * 15% (to 30%), lasting for 2 turn(s)": the module supplies Fribbels' switch `crBuff`, which is on by default.
 * The buff is applied before the Ultimate (script: OnBeforeSkillUse), so the Ultimate has it, and counts down at the end of the
 * wearer's turns.
 *
 * IN-GAME CHECK: the countdown moment. The script names none; read as the end of the wearer's turn.
 */
const CR_BUFF = 'lightcone.21042.cr'
const TURNS = 2

export const IndeliblePromise: LightConeModule = {
  kind: 'lightCone',
  id: '21042',
  name: 'Indelible Promise',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate') return
      timeline.modifiers.apply({ id: CR_BUFF, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    return {
      attackerState: () => ({ lightConeConditionals: { crBuff: timeline.modifiers.has(me, CR_BUFF) } }),
    }
  },
}
