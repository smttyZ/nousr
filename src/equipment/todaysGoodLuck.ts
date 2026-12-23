import type { LightConeModule } from './equipment'

/**
 * Today's Good Luck (21065), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21065`) and script
 * (`ability-script.mjs --lc 21065`). Elation. "Increases the wearer's CRIT Rate by 12% (to 20%). When the wearer uses an Elation
 * Skill, increases Elation by 12% (to 20%), stacking up to 2 times."
 *
 * Fribbels adds the CRIT Rate and prices the Elation from the slider `elationStacks` (2 by default), which the module sets: one
 * stack at the start of each Elation Skill (script: `OnBeforeSkillUse`), with no duration.
 */

const MAX_STACKS = 2

export const TodaysGoodLuck: LightConeModule = {
  kind: 'lightCone',
  id: '21065',
  name: "Today's Good Luck",

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Elation') return {}
    let stacks = 0
    battle.timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'elationSkill') stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    return { attackerState: () => ({ lightConeConditionals: { elationStacks: stacks } }) }
  },
}
