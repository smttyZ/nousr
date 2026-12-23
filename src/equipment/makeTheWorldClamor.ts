import type { LightConeModule } from './equipment'

/**
 * Make the World Clamor (21013), from the in-game text (`node tools/gamedata/lc-text.mjs 21013`), the ability script
 * (`ability-script.mjs --lc 21013`) and Fribbels' `lightcone/4star/MakeTheWorldClamor.ts`. "The wearer regenerates 20 (23 / 26 / 29 /
 * 32) Energy immediately upon entering battle, and increases Ultimate DMG by 32% (40 / 48 / 56 / 64%)."
 *
 * - Ultimate DMG: always on. Fribbels' `ultDmgBuff`, sent live.
 * - The Energy: once, at battle start (script: `OnEnterBattle`, wave 1, `ModifySPNew`), scaled by Energy Regeneration Rate. It is
 *   given on the timeline's `battleStart`, like the other start-of-battle gear, so after the first Ultimate window.
 *
 * IN-GAME CHECK: that the 20 Energy is scaled by Energy Regeneration Rate (the script's `ModifySPNew` is the scaled kind).
 * The passive works only for a wearer on the Path of Erudition (Fribbels drops it for any other, so the module does nothing then).
 */

const ENERGY = [20, 23, 26, 29, 32] as const

export const MakeTheWorldClamor: LightConeModule = {
  kind: 'lightCone',
  id: '21013',
  name: 'Make the World Clamor',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Erudition') return {}
    const me = wearer.key
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    if (energy === undefined) throw new Error(`Make the World Clamor: superimposition must be 1 to 5, got ${level}`)

    battle.timeline.bus.on('battleStart', () => {
      battle.party.gainEnergy(me, energy)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { ultDmgBuff: true } }),
    }
  },
}
