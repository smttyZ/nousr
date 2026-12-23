import type { HitPart } from '../battle/battle'
import { randomHitEnemyShares } from '../battle/hitProbability'
import { EXTRA_ABILITY, type AdditionalExtraHit } from '../kernel/types'
import type { LightConeModule } from './equipment'
import { superimpositionOf } from './oneCopyOnly'

/**
 * We Will Meet Again (21029), from `node tools/gamedata/lc-text.mjs 21029`; script `--lc 21029`; Fribbels `4star/WeWillMeetAgain.ts`.
 * Text: "After the wearer uses Basic ATK or Skill, deals Additional DMG equal to 48% (60 / 72 / 84 / 96%) of the wearer's ATK to a
 * random enemy that has been attacked."
 *
 * - One hit after the attack (script: `OnAfterAttack`), so a Skill that attacks nobody gives none. The random pick is its expected
 *   value: each enemy gets the share of the hit that is its chance to be the one picked among those attacked.
 * - The hit is the wearer's own extra hit (`extraHits`). Fribbels' `extraDmgProc` (on by default) hangs it on the ability, so it is off.
 * - Nihility wearers only.
 */

const MULTIPLE = [0.48, 0.6, 0.72, 0.84, 0.96] as const
const HIT: AdditionalExtraHit = { id: 'lightcone.21029.additional', damageType: 'ADDITIONAL', scalingStat: 'ATK', multiple: 1 }

export const WeWillMeetAgain: LightConeModule = {
  kind: 'lightCone',
  id: '21029',
  name: 'We Will Meet Again',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Nihility') return {}
    const me = wearer.key
    const multiple = MULTIPLE[superimpositionOf(wearer, 'We Will Meet Again') - 1]!

    let attacks: HitPart[][] = []

    battle.timeline.bus.on('actionStarted', ({ actor }) => {
      if (actor === me) attacks = []
    })
    battle.timeline.bus.on('attackResolved', (attack) => {
      const own = attack.parts.filter((p) => p.additional !== true)
      if (attack.attacker === me && own.length > 0) attacks.push(own)
    })
    battle.timeline.bus.on('actionUsed', (action) => {
      if (action.actor !== me || (action.kind !== 'basic' && action.kind !== 'skill') || attacks.length === 0) return
      const shares = randomHitEnemyShares({ attacks, enemies: battle.enemies.ids, primary: battle.primary })
      attacks = []
      const parts = battle.enemies.ids.flatMap((target): HitPart[] => {
        const chance = shares[target]!
        if (!(chance > 1e-12)) return []
        const hit = battle.extraHitIndex(me, HIT.id, target)
        return [{ shape: 'single', target, scaling: multiple * chance, hit, additional: true, ...(chance < 1 - 1e-12 && { random: { hits: 1, chance, group: 'pick' } }) }]
      })
      if (parts.length > 0) battle.attack({ attacker: me, ability: EXTRA_ABILITY, parts })
    })

    return { attackerState: () => ({ lightConeConditionals: { extraDmgProc: false }, extraHits: [HIT] }) }
  },
}
