import type { LightConeModule } from './equipment'

/**
 * Dance at Sunset (23030), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23030`).
 * Summary: the wearer is much more likely to be attacked and has more CRIT DMG (a stat, Fribbels adds it). After the wearer
 * uses the Ultimate it gets 1 stack of Firedance for 2 turns, up to 2; each raises the DMG of its Follow-Up ATKs by 36%
 * (S1; Fribbels' `fuaDmgStacks`, Follow-Up only).
 *
 * "Greatly increases the chance": the script (`ability-script.mjs --lc 23030`) adds AggroAddedRatio from the light cone's
 * parameters, 5 at every superimposition (EquipmentSkillConfig 23030), so aggro x 6.
 * The stack is added on OnAfterSkillUse of the Ultimate, so the Ultimate itself does not have it. One duration for all
 * stacks, refreshed by the next Ultimate; counted at the end of the wearer's turns, not the turn it was gained in.
 * IN-GAME CHECK: whether the second Ultimate refreshes the first stack's time (read as yes: one modifier with layers).
 */

export const DANCE_AT_SUNSET_AGGRO = 5
const MAX_STACKS = 2
const STACK_TURNS = 2

export const danceAtSunsetModifierId = (wearer: string): string => `lightcone.23030.firedance:${wearer}`

export const DanceAtSunset: LightConeModule = {
  kind: 'lightCone',
  id: '23030',
  name: 'Dance at Sunset',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const id = danceAtSunsetModifierId(me)
    const stacks = () => timeline.modifiers.get(me, id)?.stacks ?? 0

    party.setAggroModifier(me, 'lightcone.23030', DANCE_AT_SUNSET_AGGRO)
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      timeline.modifiers.apply({
        id,
        target: me,
        source: me,
        stacks: Math.min(MAX_STACKS, stacks() + 1),
        duration: { turns: STACK_TURNS, tick: 'turnEnd' },
      })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { fuaDmgStacks: stacks() } }),
    }
  },
}
