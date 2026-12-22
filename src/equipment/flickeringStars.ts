import type { LightConeModule } from './equipment'

/**
 * Flickering Stars (23061), from the 4.7 in-game text (`node tools/gamedata/lc-text.mjs 23061`) and its script
 * (`ability-script.mjs --lc 23061`, `MEquip_23061_Main`).
 * S1 to S5: CRIT Rate +18% to +30% (a stat, Fribbels adds it). When any ally character consumes a total of 4 or more Skill
 * Points in a single turn, the wearer gains "Radiant Crown" for 3 turns: all allies' DMG ignores 20% to 36% of DEF, and the
 * wearer's Skill DMG rises by 72% to 120%.
 *
 * Fribbels (`FlickeringStars.ts`) has one switch, `radiantCrown`, for the wearer's Skill DMG and, on the teammate side, the
 * team's DEF ignore. Its default is on, so the module sends it both ways.
 *
 * - Only the consumption of the character whose turn it is counts (script: `ParamEntity` is `CurrentTurnOwnerEntity`), so a
 *   Skill Point spent between turns or on someone else's turn does not. Memosprites are not characters (`EntityTypeMask
 *   Avatar`). The count restarts at the end of every turn, and it triggers once per turn.
 * - 3 of the wearer's turns, counted at their end; the turn it is gained in does not count.
 *   IN-GAME CHECK: the script names no countdown moment.
 * - The team's DEF ignore goes with the wearer's buff, and stops when the wearer is downed.
 */

export const RADIANT_CROWN = 'lightcone.23061.radiant_crown'
const NEEDED = 4
const TURNS = 3

export const FlickeringStars: LightConeModule = {
  kind: 'lightCone',
  id: '23061',
  name: 'Flickering Stars',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const id = `${RADIANT_CROWN}:${me}`
    let owner: string | undefined
    let spent = 0
    let done = false
    const restart = () => {
      spent = 0
      done = false
    }

    timeline.bus.on('turnStart', (turn) => {
      owner = turn.unit
    })
    timeline.bus.on('turnEnd', () => {
      owner = undefined
      restart()
    })
    timeline.bus.on('skillPointsChanged', (change) => {
      if (change.by === undefined || change.by !== owner || !(change.amount < 0) || done) return
      if (!battle.isCharacter(change.by) || party.get(me).downed) return
      spent -= change.amount
      if (spent < NEEDED - 1e-9) return
      done = true
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })

    const up = () => !party.get(me).downed && timeline.modifiers.has(me, id)
    return {
      attackerState: () => ({ lightConeConditionals: { radiantCrown: up() } }),
      teammateState: () => ({ lightConeConditionals: { radiantCrown: up() } }),
    }
  },
}
