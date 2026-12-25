import { attackedChance } from './attackedChance'
import type { LightConeModule } from './equipment'

/**
 * The Unreachable Side (23009), from the in-game text (`node tools/gamedata/lc-text.mjs 23009`); script `--lc 23009`.
 * Summary: CRIT Rate and Max HP (always on, Fribbels adds them). When the wearer is attacked or consumes their own HP, DMG +24%
 * to +40%; removed after the wearer uses an attack.
 *
 * Reading: HP an ally makes the wearer spend (Jingliu) counts too: the script takes any HP loss that is not damage. An enemy attack
 * counts shielded or not (OnAfterBeingAttacked), at the chance it reached the wearer; the buff is then there with that chance
 * and the DMG is injected at the expected value (Fribbels' switch is kept off).
 *
 * IN-GAME CHECK: whether HP a teammate consumes from the wearer counts as "consumes their own HP". Read as yes (script).
 */

const DMG = [0.24, 0.28, 0.32, 0.36, 0.4]

export const TheUnreachableSide: LightConeModule = {
  kind: 'lightCone',
  id: '23009',
  name: 'The Unreachable Side',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const s = wearer.kernel.unit.superimposition - 1
    if (DMG[s] === undefined) throw new Error(`The Unreachable Side: superimposition must be 1 to 5, got ${s + 1}`)
    if (wearer.kit.path !== 'Destruction') return { attackerState: () => ({ lightConeConditionals: { dmgBuff: false } }) }
    /** The chance the buff is up. */
    let up = 0
    const gain = (p: number) => {
      up = 1 - (1 - up) * (1 - p)
    }

    timeline.bus.on('allyHit', (hit) => {
      if (hit.unit === me) gain(attackedChance(battle, hit))
    })
    timeline.bus.on('hpLost', ({ unit, cause }) => {
      if (unit === me && cause === 'consume') gain(1)
    })
    // Before anything that reacts to the attack (a follow-up of the wearer's own).
    timeline.bus.on('actionUsed', (action) => {
      if ((action.owner ?? action.actor) === me && action.enemiesHit.length > 0) up = 0
    }, { priority: 100 })

    return {
      attackerState: () => ({
        lightConeConditionals: { dmgBuff: false },
        ...(up > 0 && { injectedBuffs: [{ stat: 'DMG_PERCENT', value: up * DMG[s]!, target: 'self', label: 'The Unreachable Side' }] }),
      }),
    }
  },
}
