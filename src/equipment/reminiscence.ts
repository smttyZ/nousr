import type { LightConeModule } from './equipment'

/**
 * Reminiscence (20022), from `node tools/gamedata/lc-text.mjs 20022`; script `--lc 20022`; Fribbels `3star/Reminiscence.ts`.
 * Text: "When memosprite's turn starts, the wearer and memosprite each gain 1 stack of "Commemoration." Each stack increases DMG
 * dealt by 8% (9 / 10 / 11 / 12%), stacking up to 4 time(s). When memosprite disappears, removes "Commemoration" from the wearer and
 * memosprite."
 *
 * Fribbels' slider `dmgStacks` (4 by default) covers the wearer and its memosprite; this module keeps the one count, as both gain
 * and lose theirs together. A turn of any memosprite of the wearer's counts, extra turns included. Remembrance wearers only.
 *
 * IN-GAME CHECK: that an extra turn of a memosprite without SPD is a "turn start".
 */

const MAX_STACKS = 4

export const Reminiscence: LightConeModule = {
  kind: 'lightCone',
  id: '20022',
  name: 'Reminiscence',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Remembrance') return {}
    const me = wearer.key
    const { bus } = battle.timeline
    let stacks = 0
    bus.on('turnStart', ({ unit }) => {
      if (battle.ownerOf(unit) === me && battle.isMemosprite(unit)) stacks = Math.min(MAX_STACKS, stacks + 1)
    })
    bus.on('memospriteRemoved', ({ owner }) => {
      if (owner === me) stacks = 0
    })
    return { attackerState: () => ({ lightConeConditionals: { dmgStacks: stacks } }) }
  },
}
