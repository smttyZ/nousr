import type { LightConeModule } from './equipment'

/**
 * Ninjutsu Inscription: Dazzling Evilbreaker (23033), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23033`)
 * and its script (`ability-script.mjs --lc 23033`). Break Effect +60% to 100% is always on (Fribbels adds it; its file has no
 * switch).
 *
 * - "When entering battle, immediately regenerates 30 (32.5, 35, 37.5, 40) Energy": once, on the first wave (script:
 *   `OnEnterBattle`, wave count 1; `ModifySPNew AddValue`, so the Energy Regeneration Rate counts). Given when the battle is
 *   set up, so an Ultimate before the first turn has it.
 * - "After the wearer uses Ultimate, obtains Raiton. After using 2 Basic ATKs, advances the wearer's action by 50% (55, 60, 65,
 *   70%) and removes Raiton. After the wearer uses Ultimate, resets Raiton": counted on `actionUsed` (`OnAfterSkillUse`); an
 *   Ultimate sets the count back to 0. An Enhanced Basic ATK is a Basic ATK.
 */

const START_ENERGY = [30, 32.5, 35, 37.5, 40] as const
const ADVANCE = [0.5, 0.55, 0.6, 0.65, 0.7] as const
const BASICS = 2

export const NinjutsuInscriptionDazzlingEvilbreaker: LightConeModule = {
  kind: 'lightCone',
  id: '23033',
  name: 'Ninjutsu Inscription: Dazzling Evilbreaker',

  create(battle, wearer) {
    const me = wearer.key
    const rank = wearer.kernel.unit.superimposition - 1
    const energy = START_ENERGY[rank]
    const advance = ADVANCE[rank]
    if (energy === undefined || advance === undefined) {
      throw new Error(`Light cone 23033: superimposition must be 1 to 5, got ${wearer.kernel.unit.superimposition}`)
    }
    battle.party.gainEnergy(me, energy)

    /** Basic ATKs used since Raiton was obtained; undefined without Raiton. */
    let raiton: number | undefined
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me) return
      if (action.kind === 'ultimate') raiton = 0
      else if (action.kind === 'basic' && raiton !== undefined) {
        raiton += 1
        if (raiton < BASICS) return
        raiton = undefined
        battle.timeline.advance(me, advance)
      }
    })

    return {}
  },
}
