import type { LightConeModule } from './equipment'

/**
 * What Is Real? (21035), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 21035`) and script (`--lc 21035`).
 * Break Effect +24% (to 48% at S5). After the wearer uses Basic ATK, it is healed for 2% (2.5, 3, 3.5, 4%) of its Max HP + 800.
 *
 * - The Break Effect is always on and Fribbels adds it.
 * - The heal (script `OnAfterSkillUse`, `HealByHealerMaxHP`) is the wearer's own, so its Outgoing Healing applies. Max HP is the
 *   party's (with battle buffs), Outgoing Healing the kernel's.
 */

const SHARE = [0.02, 0.025, 0.03, 0.035, 0.04]
const FLAT = 800

export const WhatIsReal: LightConeModule = {
  kind: 'lightCone',
  id: '21035',
  name: 'What Is Real?',

  create(battle, wearer) {
    const me = wearer.key
    const share = SHARE[wearer.kernel.unit.superimposition - 1]!

    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.kind !== 'basic' || !battle.party.has(me) || battle.party.get(me).downed) return
      const amount = (share * battle.party.get(me).maxHp + FLAT) * (1 + battle.combatStats(me).OHB)
      battle.party.heal(me, amount, me)
    })

    return {}
  },
}
