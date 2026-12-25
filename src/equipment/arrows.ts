import type { LightConeModule } from './equipment'

/**
 * Arrows (20000), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20000`) and script (`ability-script.mjs --lc 20000`).
 * The Hunt. "At the start of the battle, the wearer's CRIT Rate increases by 12% (to 24%) for 3 turn(s)."
 *
 * Fribbels prices the CRIT Rate (switch `critBuff`, on by default). The module supplies when: a modifier from the start of the
 * battle that counts 3 of the wearer's turns at their end (the script adds it on entering battle with a LifeTime).
 */

const TURNS = 3

export const Arrows: LightConeModule = {
  kind: 'lightCone',
  id: '20000',
  name: 'Arrows',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Hunt') return {}
    const { modifiers } = battle.timeline
    const id = `lightcone.20000.crit:${me}`
    modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    return { attackerState: () => ({ lightConeConditionals: { critBuff: modifiers.has(me, id) } }) }
  },
}
