import type { LightConeModule } from './equipment'

/**
 * Yet Hope Is Priceless (23028), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23028`) and its script
 * (`ability-script.mjs --lc 23028`). CRIT Rate (always on, Fribbels adds it). Follow-Up DMG up per 20% CRIT DMG over 120%, up to 4
 * times: Fribbels reads the live CRIT DMG itself (`fuaDmgBoost`). At battle start (`OnEnterBattle`) and after a Basic ATK
 * (`OnAfterSkillUse`), Ultimate and Follow-Up DMG ignore DEF for 2 turns (`ultFuaDefShred`). The duration is counted at the end of
 * the wearer's turns, not the turn it was given in.
 */

export const DEF_IGNORE = 'lightcone.23028.def_ignore'
const TURNS = 2

export const YetHopeIsPriceless: LightConeModule = {
  kind: 'lightCone',
  id: '23028',
  name: 'Yet Hope Is Priceless',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const id = `${DEF_IGNORE}:${me}`
    const give = () => timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })

    give()
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.kind === 'basic') give()
    })

    return {
      attackerState: () => ({ lightConeConditionals: { fuaDmgBoost: true, ultFuaDefShred: timeline.modifiers.has(me, id) } }),
    }
  },
}
