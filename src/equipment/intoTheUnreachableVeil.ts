import type { LightConeModule } from './equipment'

/**
 * Into the Unreachable Veil (23037), from the in-game text (`node tools/gamedata/lc-text.mjs 23037`), the ability script
 * (`ability-script.mjs --lc 23037`) and Fribbels' `lightcone/5star/IntotheUnreachableVeil.ts`. CRIT Rate +12 to 20% (a stat, the
 * kernel adds it). "When the wearer uses their Ultimate, increases the wearer's Skill DMG and
 * Ultimate DMG dealt by 60% (70 / 80 / 90 / 100%), lasting for 3 turn(s). After the wearer uses their Ultimate, if this Ultimate
 * consumed 140 or more Energy, recovers 1 Skill Point."
 *
 * - The buff starts BEFORE the Ultimate (script: `OnBeforeSkillUse`), so that Ultimate has it. Fribbels' `skillUltDmgBoost`.
 * - 3 turns, counted at the end of the wearer's turns (the turn it is gained in does not count).
 * - The Skill Point comes after the Ultimate. "Consumes" is the Energy the Ultimate takes, read before the Ultimate gives any back:
 *   the wearer's Energy when the Ultimate starts, minus what is left at the first Energy gain, attack or the end of the action.
 *
 * IN-GAME CHECK: that the 3 turns are counted at the end of the wearer's turns.
 * The passive works only for a wearer on the Path of Erudition (Fribbels drops it for any other, so the module does nothing then).
 */

const DMG_TURNS = 3
const ENERGY_NEEDED = 140
const EPS = 1e-9

export const IntoTheUnreachableVeil: LightConeModule = {
  kind: 'lightCone',
  id: '23037',
  name: 'Into the Unreachable Veil',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Erudition') return {}
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (!(level >= 1 && level <= 5)) throw new Error(`Into the Unreachable Veil: superimposition must be 1 to 5, got ${level}`)
    const id = `lightcone.23037.dmg:${me}`

    /** The Ultimate in progress: Energy at its start, and what it consumed once that is known. */
    let start: number | undefined
    let consumed: number | undefined
    const measure = (left: number) => {
      // Energy given before the cost is taken (left still at or above the start) is not the reading wanted.
      if (start !== undefined && consumed === undefined && left < start - EPS) consumed = start - left
    }

    timeline.bus.on('actionStarted', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      start = party.get(me).energy
      consumed = undefined
      timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: DMG_TURNS, tick: 'turnEnd' } })
    })
    timeline.bus.on('energyGained', ({ unit, amount }) => {
      if (unit === me) measure(party.get(me).energy - amount)
    })
    timeline.bus.on('attackResolved', ({ attacker }) => {
      if (attacker === me) measure(party.get(me).energy)
    })
    timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'ultimate') return
      measure(party.get(me).energy)
      if (consumed !== undefined && consumed >= ENERGY_NEEDED - EPS) battle.gainSkillPoints(1, me)
      start = undefined
      consumed = undefined
    })

    return {
      attackerState: () => ({ lightConeConditionals: { skillUltDmgBoost: timeline.modifiers.has(me, id) } }),
    }
  },
}
