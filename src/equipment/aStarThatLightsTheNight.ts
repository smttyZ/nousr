import type { LightConeModule } from './equipment'

/**
 * A Star That Lights the Night (23060), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs 23060`).
 * S1 to S5: ignore 32% to 48% DEF. When the wearer uses Assist Skill: regenerate 6 Energy and gain "Sail" (2 turns, up to 3
 * stacks). Each stack +20% to +40% Assist Skill DMG; at 3 stacks each also gives that much Ultimate DMG.
 *
 * Fribbels (`AStarThatLightsTheNight.ts`) adds the DEF ignore itself and reads the stacks as `sailStacks` (default 3).
 *
 * An Assist Skill is an action named 'assist' (Himeko • Nova's kit). A kit without one never uses one here, so it has no Sail.
 *
 * - The Assist Skill that grants a stack already has it, and the 6 Energy comes first (the game's script, `MEquip_23060_Main`:
 *   OnBeforeSkillUse).
 * - The 2 turns are one duration for all stacks (one modifier with layers in the script), refreshed by each new one, counted at the end of the wearer's turns (the turn it
 *   is gained in does not count).
 *
 */

const ENERGY = 6
const MAX_STACKS = 3
const TURNS = 2

export const AStarThatLightsTheNight: LightConeModule = {
  kind: 'lightCone',
  id: '23060',
  name: 'A Star That Lights the Night',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const id = `lightcone.23060.sail:${me}`
    const stacks = () => timeline.modifiers.get(me, id)?.stacks ?? 0

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.action !== 'assist') return
      party.gainEnergy(me, ENERGY)
      timeline.modifiers.apply({
        id,
        target: me,
        source: me,
        stacks: Math.min(MAX_STACKS, stacks() + 1),
        duration: { turns: TURNS, tick: 'turnEnd' },
      })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { sailStacks: stacks() } }),
    }
  },
}
