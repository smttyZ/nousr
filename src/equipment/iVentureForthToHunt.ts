import { countsAsFollowUp } from '../kits/followUps'
import type { LightConeModule } from './equipment'

/**
 * I Venture Forth to Hunt (23031), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23031`) and script
 * (`ability-script.mjs --lc 23031`). Summary: CRIT Rate (always on, a stat Fribbels adds). Each Follow-Up ATK of the wearer gives
 * 1 "Luminflux" (max 2); the wearer's Ultimate DMG ignores DEF per stack; 1 stack leaves at the end of the wearer's turn.
 * Fribbels' `luminfluxUltStacks` prices the DEF ignore.
 *
 * - The stack comes with `OnBeforeAttack` of a Follow-Up (`Insert`), so that Follow-Up already has it. That includes an
 *   Ultimate that is a Follow-Up (Feixiao's, `followUps.ts`): it gives the stack to itself.
 *
 * IN-GAME CHECK: whether Feixiao's Ultimate gives a Luminflux stack before its own damage (read as yes).
 */

const LUMINFLUX = 'lightcone.23031.luminflux'
const MAX_STACKS = 2

export const IVentureForthToHunt: LightConeModule = {
  kind: 'lightCone',
  id: '23031',
  name: 'I Venture Forth to Hunt',

  create(battle, wearer) {
    const me = wearer.key
    const { modifiers, bus } = battle.timeline
    const id = `${LUMINFLUX}:${me}`
    const stacks = () => modifiers.get(me, id)?.stacks ?? 0

    bus.on('actionStarted', (action) => {
      if (action.actor !== me || !countsAsFollowUp(battle, action)) return
      modifiers.apply({ id, target: me, source: me, stacks: Math.min(MAX_STACKS, stacks() + 1) })
    })
    bus.on('turnEnd', (turn) => {
      if (turn.unit !== me || stacks() === 0) return
      if (stacks() <= 1) modifiers.remove(me, id)
      else modifiers.apply({ id, target: me, source: me, stacks: stacks() - 1 })
    })

    return {
      attackerState: () => ({ lightConeConditionals: { luminfluxUltStacks: stacks() } }),
    }
  },
}
