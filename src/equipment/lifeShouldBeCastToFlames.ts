import { certain } from '../battle/battle'
import type { UnitId } from '../engine/events'
import { isWeaknessImplant } from '../kits/weaknessImplants'
import type { LightConeModule } from './equipment'

/**
 * Life Should Be Cast to Flames (23041), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23041`) and script
 * (`ability-script.mjs --lc 23041`). Erudition. "When the wearer's turn starts, regenerates 10 Energy. If the enemy target has a
 * Weakness implanted by the wearer, increases the wearer's DMG dealt to it by 60% (to 100%). When an enemy target gets attacked by
 * the wearer, the wearer decreases the target's DEF by 12% (to 24%), lasting for 2 turn(s). The same types of effects cannot stack."
 *
 * - Energy: 10 at every superimposition, at the start of the wearer's turns, with its Energy Regeneration Rate.
 * - DMG: Fribbels' `dmgBoost` (on by default), on for an enemy that carries a Weakness implant of the wearer's (the debuffs listed
 *   in kits/weaknessImplants.ts). Script: checked before each hit (`OnBeforeHitAll`).
 * - DEF: Fribbels' `defPen` (on by default), on the wearer's hits and on teammates'. The script applies it when the enemy prepares
 *   the attack's data, so the attack that applies it has it: it is on for everything the wearer deals in its own actions, and the
 *   debuff is booked with the damage event. A new hit restarts the 2 turns, counted at the end of the enemy's turns.
 * - One status for the whole team (script: `Replace`): whoever applied it last supplies the switch.
 *
 * IN-GAME CHECK: does an enemy's own turn end count the DEF reduction down (as here), or does it name turns of the wearer's?
 */

export const SMELT = 'lightcone.23041.smelt_def'
const ENERGY = 10
const TURNS = 2

export const LifeShouldBeCastToFlames: LightConeModule = {
  kind: 'lightCone',
  id: '23041',
  name: 'Life Should Be Cast to Flames',

  create(battle, wearer) {
    const me = wearer.key
    if (wearer.kit.path !== 'Erudition') return {}
    const { timeline } = battle
    let acting = 0

    timeline.bus.on('turnStart', ({ unit }) => {
      if (unit === me) battle.party.gainEnergy(me, ENERGY)
    })
    timeline.bus.on('actionStarted', ({ actor }) => {
      if (actor === me) acting += 1
    })
    timeline.bus.on('actionUsed', ({ actor }) => {
      if (actor === me) acting -= 1
    })
    timeline.bus.on('damageDealt', (hit) => {
      // `kind` marks flat amounts, which are not a hit of the wearer's.
      if (hit.attacker !== me || hit.kind !== undefined || !(hit.chance > 0)) return
      battle.applyDebuff({ id: SMELT, target: hit.enemy, source: me, chance: hit.chance, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    const implanted = (enemy: UnitId) =>
      timeline.modifiers.on(enemy).some((m) => m.source === me && isWeaknessImplant(m.id) && certain(battle.presence(enemy, m.id)))
    const smelted = (enemy: UnitId) => certain(battle.presence(enemy, SMELT)) && timeline.modifiers.get(enemy, SMELT)?.source === me

    return {
      attackerState: (enemy) => {
        const other = timeline.modifiers.get(enemy, SMELT)
        // Another wearer's reduction is that wearer's to supply.
        const applying = acting > 0 && (other === undefined || other.source === me)
        return { lightConeConditionals: { dmgBoost: implanted(enemy), defPen: applying || smelted(enemy) } }
      },
      teammateState: (_attacker, enemy) => ({ lightConeConditionals: { defPen: smelted(enemy) } }),
    }
  },
}
