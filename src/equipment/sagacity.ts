import type { LightConeModule } from './equipment'

/**
 * Sagacity (20020), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 20020`) and script (`ability-script.mjs --lc 20020`).
 * Erudition. "When the wearer uses their Ultimate, increases ATK by 24% (to 48%) for 2 turn(s)."
 *
 * Fribbels prices the ATK (switch `postUltAtkBuff`, on by default). The module supplies when: from the start of the Ultimate
 * (script: `OnBeforeSkillUse`, so the Ultimate has it), 2 of the wearer's turns counted at their end.
 */

const TURNS = 2

export const Sagacity: LightConeModule = {
  kind: 'lightCone',
  id: '20020',
  name: 'Sagacity',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Erudition') return {}
    const { modifiers } = battle.timeline
    const id = `lightcone.20020.atk:${me}`
    battle.timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    return { attackerState: () => ({ lightConeConditionals: { postUltAtkBuff: modifiers.has(me, id) } }) }
  },
}
