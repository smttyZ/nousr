import type { LightConeModule } from './equipment'

/**
 * After the Charmony Fall (21045), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21045`) and script
 * (`ability-script.mjs --lc 21045`). Erudition. "Increases the wearer's Break Effect by 28% (to 56%). After the wearer uses
 * Ultimate, increases SPD by 8% (to 16%), lasting for 2 turn(s)."
 *
 * Fribbels adds the Break Effect and prices the SPD (switch `spdBuff`, on by default). The module supplies when, and the timeline's
 * own SPD modifier: after the Ultimate (script: `OnAfterSkillUse`), 2 of the wearer's turns counted at their end.
 */

const SPD = [0.08, 0.1, 0.12, 0.14, 0.16] as const
const TURNS = 2

export const AfterTheCharmonyFall: LightConeModule = {
  kind: 'lightCone',
  id: '21045',
  name: 'After the Charmony Fall',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Erudition') return {}
    const level = wearer.kernel.unit.superimposition
    const spd = SPD[level - 1]
    if (spd === undefined) throw new Error(`After the Charmony Fall: superimposition must be 1 to 5, got ${level}`)
    const { modifiers } = battle.timeline
    const id = `lightcone.21045.spd:${me}`
    battle.timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') {
        modifiers.apply({ id, target: me, source: me, spdPct: spd, duration: { turns: TURNS, tick: 'turnEnd' } })
      }
    })
    return { attackerState: () => ({ lightConeConditionals: { spdBuff: modifiers.has(me, id) } }) }
  },
}
