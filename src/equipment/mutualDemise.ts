import type { LightConeModule } from './equipment'

/**
 * Mutual Demise (20016), from `node tools/gamedata/lc-text.mjs 20016`; script `--lc 20016`; Fribbels `3star/MutualDemise.ts`.
 * Text: "If the wearer's current HP percentage is lower than 80%, CRIT Rate increases by 12% (15 / 18 / 21 / 24%)."
 *
 * Fribbels' `selfHp80CrBuff` is on by default; this module supplies it from the wearer's current HP (script: `OnHPChange`,
 * `ByCompareHPRatio` Less). The HP is the simulator's expected value. Destruction wearers only.
 */

const THRESHOLD = 0.8

export const MutualDemise: LightConeModule = {
  kind: 'lightCone',
  id: '20016',
  name: 'Mutual Demise',

  create(battle, wearer) {
    if (wearer.kit.path !== 'Destruction') return {}
    const me = wearer.key
    return {
      attackerState: () => {
        const { hp, maxHp } = battle.party.get(me)
        return { lightConeConditionals: { selfHp80CrBuff: hp < THRESHOLD * maxHp - 1e-9 } }
      },
    }
  },
}
