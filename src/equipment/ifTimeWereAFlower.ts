import type { LightConeModule } from './equipment'

/**
 * If Time Were a Flower (23038), from the in-game text (`node tools/gamedata/lc-text.mjs 23038`), the ability script
 * (`ability-script.mjs --lc 23038`) and Fribbels' `lightcone/5star/IfTimeWereAFlower.ts`. CRIT DMG +36 to 60% (a stat). "After the
 * wearer launches Follow-Up ATK, additionally regenerates 12 Energy and gains Presage, lasting for 2 turn(s). While the wearer
 * has Presage, all ally targets' CRIT DMG increases by 48% (60 / 72 / 84 / 96%). When entering battle, the wearer regenerates 21
 * Energy and gains Presage, lasting for 2 turn(s)."
 *
 * - The Follow-Up ATK must attack (script: `OnAfterAttack` of an Insert), and Presage and the Energy come after it, so it has
 *   neither. A follow-up is what the battle reports as one (`followUp`).
 * - Both Energy amounts are the same at every superimposition and are scaled by Energy Regeneration Rate (`ModifySPNew`). The
 *   entering-battle part is given on the timeline's `battleStart`, so after the first Ultimate window.
 * - Presage is on the wearer and counted at the end of the wearer's turns. It gives the CRIT DMG to every ally while the wearer
 *   has it and is standing. Fribbels' `presage` (default on) follows it.
 *
 * IN-GAME CHECK: that the 2 turns are counted at the end of the wearer's turns, and that both Energy amounts are scaled by Energy
 * Regeneration Rate.
 * The passive works only for a wearer on the Path of Harmony (Fribbels drops it for any other, so the module does nothing then).
 */

const TURNS = 2
const START_ENERGY = 21
const FOLLOW_UP_ENERGY = 12

export const IfTimeWereAFlower: LightConeModule = {
  kind: 'lightCone',
  id: '23038',
  name: 'If Time Were a Flower',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Harmony') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`If Time Were a Flower: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.23038.presage:${me}`

    const gain = (energy: number) => {
      if (party.get(me).downed) return
      party.gainEnergy(me, energy)
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    }

    timeline.bus.on('battleStart', () => gain(START_ENERGY))
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor === me && action.followUp && action.enemiesHit.length > 0) gain(FOLLOW_UP_ENERGY)
    })

    const presage = () => timeline.modifiers.has(me, id) && !party.get(me).downed

    return {
      attackerState: () => ({ lightConeConditionals: { presage: presage() } }),
      teammateState: () => ({ lightConeConditionals: { presage: presage() } }),
    }
  },
}
