import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * Dream's Montage (21048), from the 4.7.0 in-game text (`lc-text.mjs 21048`) and script (`ability-script.mjs --lc 21048`).
 * Text: SPD +8% (9/10/11/12%). "After attacking enemy targets that are Weakness Broken, regenerates 3 (3.5/4/4.5/5) Energy.
 * This effect can trigger up to 2 time(s) per turn."
 *
 * The SPD is always on and Fribbels adds it. The Energy is given after an attack (`OnAfterAttack`) that hit a broken enemy,
 * scaled by Energy Regeneration Rate. The script resets the count at the start of the WEARER's turn (`OnPhase1`), not every
 * turn, so follow-ups and Ultimates between two of its turns share the 2. An attack that only may have reached a broken enemy
 * (random hits) counts at that chance.
 */
const ENERGY = [3, 3.5, 4, 4.5, 5] as const
const LIMIT = 2

export const DreamsMontage: LightConeModule = {
  kind: 'lightCone',
  id: '21048',
  name: "Dream's Montage",

  create(battle, wearer) {
    const me = wearer.key
    const energy = ENERGY[superimpositionOf(wearer, "Dream's Montage") - 1]!
    const { bus } = battle.timeline
    let count = 0
    bus.on('turnStart', (turn) => {
      if (turn.unit === me) count = 0
    })
    bus.on('actionUsed', (action) => {
      if (action.actor !== me || action.summon !== undefined || action.kind === 'trigger') return
      let miss = 1
      for (const enemy of action.enemiesHit) if (battle.enemies.isBroken(enemy)) miss *= 1 - (action.hitChance[enemy] ?? 0)
      const chance = Math.min(1 - miss, Math.max(0, LIMIT - count))
      if (!(chance > 0)) return
      count += chance
      battle.party.gainEnergy(me, energy * chance)
    })
    return {}
  },
}
