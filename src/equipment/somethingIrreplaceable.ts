import type { LightConeModule } from './equipment'
import { allyHitChance } from './allyHitChance'

/**
 * Something Irreplaceable (23002), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23002`).
 * Summary: ATK +24% (a stat, Fribbels adds it). When the wearer defeats an enemy or is hit, it restores HP equal to 8% of
 * its ATK and deals 24% more DMG until the end of its next turn (S1). It cannot stack and triggers once per turn.
 *
 * Being hit is a chance in NouSR (allyHit's expected share, src/equipment/allyHitChance.ts). The DMG bonus is kept as the
 * probability q that it is up: a hit with chance p makes q = 1 - (1 - q)(1 - p), and it ends (q = 0) at the end of the
 * wearer's turn. Fribbels' `dmgBuff` switch is off and q x the bonus is injected (DMG is additive, so the expectation is
 * exact for a single hit). The heal is p x the heal, at most once per turn.
 * The listener has priority 1 so that the buff is up before the wearer's own counter answers the same hit.
 *
 * The text's "once per turn" is followed. The script (`--lc 23002`) instead refuses a retrigger (heal included) while the
 * buff is up; the damage is the same either way, only the heal can differ.
 * IN-GAME CHECK: does a second hit while the buff is still up heal again?
 *
 * NOT MODELLED: the trigger on defeating an enemy (enemies never die). Heal bonuses of the wearer are applied.
 */

const DMG = [0.24, 0.28, 0.32, 0.36, 0.4] as const
const HEAL = [0.08, 0.09, 0.1, 0.11, 0.12] as const

export const SomethingIrreplaceable: LightConeModule = {
  kind: 'lightCone',
  id: '23002',
  name: 'Something Irreplaceable',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const dmg = DMG[level - 1]
    const heal = HEAL[level - 1]
    if (dmg === undefined || heal === undefined) throw new Error(`Something Irreplaceable: superimposition must be 1 to 5, got ${level}`)

    let up = 0
    let healedSerial: number | undefined

    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit !== me || party.get(me).downed) return
      const p = allyHitChance(battle, hit)
      if (!(p > 0)) return
      up = 1 - (1 - up) * (1 - p)
      const serial = timeline.activeTurn?.serial
      if (serial !== undefined && serial === healedSerial) return
      healedSerial = serial
      const stats = battle.combatStats(me)
      party.heal(me, p * heal * stats.ATK * (1 + stats.OHB), me)
    }, { priority: 1 })
    timeline.bus.on('turnEnd', (turn) => {
      if (turn.unit === me) up = 0
    })

    return {
      attackerState: () => ({
        lightConeConditionals: { dmgBuff: false },
        ...(up > 0 && { injectedBuffs: [{ stat: 'DMG_PERCENT' as const, value: dmg * up, target: 'self' as const, label: 'Something Irreplaceable' }] }),
      }),
    }
  },
}
