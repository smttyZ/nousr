import type { LightConeModule } from './equipment'

/**
 * Void (20004), from `node tools/gamedata/lc-text.mjs 20004`; script `--lc 20004`; Fribbels `3star/Void.ts`.
 * Text: "At the start of the battle, the wearer's Effect Hit Rate increases by 20% (25 / 30 / 35 / 40%) for 3 turn(s)."
 *
 * Fribbels prices the Effect Hit Rate behind `initialEhrBuff`, on by default. This module supplies it: on until the end of the
 * wearer's third turn. Nihility wearers only.
 *
 * IN-GAME CHECK: the countdown is at the end of the wearer's turn (the script names no moment).
 */

export const VOID_MODIFIER = 'lightcone.20004.fallen'

export const Void: LightConeModule = {
  kind: 'lightCone',
  id: '20004',
  name: 'Void',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const { modifiers } = battle.timeline
    modifiers.apply({ id: VOID_MODIFIER, target: me, source: me, duration: { turns: 3, tick: 'turnEnd' } })
    return { attackerState: () => ({ lightConeConditionals: { initialEhrBuff: modifiers.has(me, VOID_MODIFIER) } }) }
  },
}
