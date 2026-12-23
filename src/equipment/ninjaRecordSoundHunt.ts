import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * Ninja Record: Sound Hunt (22003), from `node tools/gamedata/lc-text.mjs 22003`; script `--lc 22003`; Fribbels
 * `4star/NinjaRecordSoundHunt.ts`.
 * Text: "Increases the wearer's Max HP by 12% (to 24%). When losing or restoring this unit's HP, increases CRIT DMG by 18% (22.5 /
 * 27 / 31.5 / 36%), lasting for 2 turn(s). This effect can only trigger once per turn."
 *
 * - Max HP is always on (Fribbels adds it).
 * - Losing: damage (at the chance the wearer was attacked, `attackedChance`; a fully shielded attack loses nothing) and HP consumed.
 *   Restoring: any heal of the wearer, at full HP too.
 * - "Once per turn" is once from the start of one of the wearer's turns to the start of the next (script: the flag is cleared on the
 *   wearer's `OnPhase1`). 2 of the wearer's turns, counted at their end, the turn of the trigger not counted.
 * - Kept as a chance for each state, injected at its expected value; Fribbels' `cdBuff` (on by default) is off.
 * - Destruction wearers only.
 *
 * Where the sources differ: for restoring, the script listens with `OnAfterDealHeal` on the wearer, which may mean only heals the
 * wearer itself does. The text ("restoring this unit's HP") is followed.
 * IN-GAME CHECK: whether a teammate's heal triggers it; the countdown moment (the script names none).
 */

const CRIT_DMG = [0.18, 0.225, 0.27, 0.315, 0.36] as const

/** Buff slots: off, 1 turn left, 2 turns left, and 2 left but gained in the turn in progress. */
const FULL = 2
const FRESH = 3

export const NinjaRecordSoundHunt: LightConeModule = {
  kind: 'lightCone',
  id: '22003',
  name: 'Ninja Record: Sound Hunt',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Destruction') return {}
    const me = wearer.key
    const { bus } = battle.timeline
    const level = wearer.kernel.unit.superimposition
    const cd = CRIT_DMG[level - 1]
    if (cd === undefined) throw new Error(`Ninja Record: Sound Hunt: superimposition must be 1 to 5, got ${level}`)

    /** The chance of each (triggered this turn?, buff slot). */
    let open = [1, 0, 0, 0]
    let used = [0, 0, 0, 0]
    let inTurn = false
    let lost = false

    const trigger = (p: number) => {
      const moved = open.reduce((sum, q) => sum + q * p, 0)
      open = open.map((q) => q * (1 - p))
      used[inTurn ? FRESH : FULL]! += moved
    }
    const countDown = (s: number[]) => [s[0]! + s[1]!, s[2]!, s[3]!, 0]

    bus.on('turnStart', ({ unit }) => {
      if (unit !== me) return
      inTurn = true
      open = open.map((q, k) => q + used[k]!)
      used = [0, 0, 0, 0]
    })
    bus.on('turnEnd', ({ unit }) => {
      if (unit !== me) return
      inTurn = false
      open = countDown(open)
      used = countDown(used)
    })
    bus.on('hpLost', ({ unit, cause }) => {
      if (unit !== me) return
      if (cause === 'consume') trigger(1)
      else lost = true
    })
    bus.on('allyHit', (hit) => {
      if (hit.unit !== me || !lost) return
      lost = false
      trigger(attackedChance(battle, hit))
    })
    bus.on('healed', ({ unit }) => {
      if (unit === me) trigger(1)
    })

    return {
      attackerState: () => {
        const up = 1 - open[0]! - used[0]!
        return {
          lightConeConditionals: { cdBuff: false },
          ...(up > 1e-9 && { injectedBuffs: [{ stat: 'CRIT_DMG', value: up * cd, target: 'self', label: 'Ninja Record: Sound Hunt' }] }),
        }
      },
    }
  },
}
