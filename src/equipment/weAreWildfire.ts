import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * We Are Wildfire (21023), from the 4.7.0 in-game text (`lc-text.mjs 21023`) and script (`ability-script.mjs --lc 21023`).
 * Text: "At the start of the battle, the DMG dealt to all allies decreases by 8% (10/12/14/16%) for 5 turn(s). At the same
 * time, immediately restores HP to all allies equal to 30% (35/40/45/50%) of the respective HP difference between the
 * characters' Max HP and current HP."
 *
 * The reduction acts on the damage each ally takes (`party.setDamageReduction`), for 5 of that ally's turns, counted at their
 * start (`ModifierPhase1End`). The heal is of the HP missing when the battle starts, with the wearer's Outgoing Healing Boost.
 * Two wearers stack (`ReplaceByCaster`). Fribbels' switch `initialDmgReductionBuff` stays off: it changes no damage dealt.
 */
const REDUCTION = [0.08, 0.1, 0.12, 0.14, 0.16] as const
const HEAL = [0.3, 0.35, 0.4, 0.45, 0.5] as const
const TURNS = 5

export const WeAreWildfire: LightConeModule = {
  kind: 'lightCone',
  id: '21023',
  name: 'We Are Wildfire',

  create(battle, wearer) {
    const me = wearer.key
    const level = superimpositionOf(wearer, 'We Are Wildfire') - 1
    const { party } = battle
    const { bus, modifiers } = battle.timeline
    const id = `lightcone.21023.reduction:${me}`

    for (const member of battle.members) {
      for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
        party.setDamageReduction(unit, id, REDUCTION[level]!)
        modifiers.apply({ id, target: unit, source: me, duration: { turns: TURNS, tick: 'turnStart' } })
      }
    }
    bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === id && party.has(modifier.target)) party.setDamageReduction(modifier.target, id, undefined)
    })
    bus.on('battleStart', () => {
      for (const unit of party.standing()) {
        const { hp, maxHp } = party.get(unit)
        if (hp < maxHp) party.heal(unit, HEAL[level]! * (maxHp - hp) * (1 + battle.combatStats(me).OHB), me)
      }
    })
    return {}
  },
}
