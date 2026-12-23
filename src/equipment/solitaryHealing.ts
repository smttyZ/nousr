import type { LightConeModule } from './equipment'

/**
 * Solitary Healing (24003), from `node tools/gamedata/lc-text.mjs 24003`; script `--lc 24003`; Fribbels `5star/SolitaryHealing.ts`.
 * Text: "Increases the wearer's Break Effect by 20% (to 40%). When the wearer uses their Ultimate, increases DoT dealt by the wearer
 * by 24% (30 / 36 / 42 / 48%), lasting for 2 turn(s). When a target enemy suffering from DoT imposed by the wearer is defeated,
 * regenerates 4 (to 6) Energy for the wearer."
 *
 * - Break Effect is always on (Fribbels adds it). Fribbels' `postUltDotDmgBuff` is on by default; this module supplies it.
 * - The boost is on from the start of the Ultimate, which therefore has it (script: `OnBeforeSkillUse`). 2 of the wearer's turns,
 *   counted at their end. Nihility wearers only.
 *
 * NOT MODELLED: the Energy on defeat (enemies never die).
 * IN-GAME CHECK: the countdown moment (the script names none).
 */

export const SOLITARY_MODIFIER = 'lightcone.24003.dot_boost'

export const SolitaryHealing: LightConeModule = {
  kind: 'lightCone',
  id: '24003',
  name: 'Solitary Healing',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const { bus, modifiers } = battle.timeline
    bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') modifiers.apply({ id: SOLITARY_MODIFIER, target: me, source: me, duration: { turns: 2, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ lightConeConditionals: { postUltDotDmgBuff: modifiers.has(me, SOLITARY_MODIFIER) } }) }
  },
}
