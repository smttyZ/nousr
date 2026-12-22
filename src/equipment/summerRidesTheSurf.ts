import type { LightConeModule } from './equipment'

/**
 * Summer Rides the Surf (23064), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23064`) and its script
 * (`ability-script.mjs --lc 23064`).
 * - CRIT Rate +18% (S1), always on: Fribbels adds it.
 * - Updraft: from the wearer's first Elation Skill on, SPD +24% (S1). Fribbels' `updraftSpdBuff`; the SPD is also on the timeline.
 * - Uptrend: once an Elation Skill differs from the one used last, Elation +40% (S1). Fribbels' `uptrendElationBuff`.
 * - Both are applied before that Elation Skill's damage (`OnBeforeSkillUse`) and have no duration. "Different" compares the action's
 *   name, so a kit with two Elation Skills gives them two names (Aventurine • Waveflair: `cheers`, `all_in`).
 * - 1 Skill Point when the battle starts ("every wave"; the sim has one), and 1 after every 3rd Elation Skill (`OnAfterSkillUse`).
 */

export const UPDRAFT_MODIFIER = 'lightcone.23064.updraft'
const USES_PER_POINT = 3
const SPD_BY_SUPERIMPOSITION = [0.24, 0.28, 0.32, 0.36, 0.4] as const

export const SummerRidesTheSurf: LightConeModule = {
  kind: 'lightCone',
  id: '23064',
  name: 'Summer Rides the Surf',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    const spd = SPD_BY_SUPERIMPOSITION[level - 1]
    if (spd === undefined) throw new Error(`Summer Rides the Surf: superimposition must be 1 to 5, got ${level}`)

    let last: string | undefined
    let uptrend = false
    let uses = 0

    // At `battleStart`, not here: the battle sets the starting Skill Points after it has created the equipment.
    timeline.bus.on('battleStart', () => battle.gainSkillPoints(1, me))
    timeline.bus.on('actionStarted', ({ actor, kind, action }) => {
      if (actor !== me || kind !== 'elationSkill') return
      timeline.modifiers.apply({ id: UPDRAFT_MODIFIER, target: me, source: me, spdPct: spd })
      if (last !== undefined && last !== action) uptrend = true
      last = action
    })
    timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== me || kind !== 'elationSkill') return
      uses += 1
      if (uses < USES_PER_POINT) return
      uses = 0
      battle.gainSkillPoints(1, me)
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { updraftSpdBuff: timeline.modifiers.has(me, UPDRAFT_MODIFIER), uptrendElationBuff: uptrend },
      }),
    }
  },
}
