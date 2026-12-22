import type { LightConeModule } from './equipment'

/**
 * To Evernight's Stars (23049), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23049`). S1: Max HP +30% (S2..S5: 37.5 /
 * 45 / 52.5 / 60%), always on, which Fribbels adds itself. "When the wearer's memosprite uses an ability, the wearer gains Noctis.
 * While the wearer has Noctis, the DMG dealt by all ally memosprites ignores 20% of the targets' DEF (22.5 / 25 / 27.5 / 30%).
 * Increases the DMG dealt by the wearer and their memosprite by 30% (37.5 / 45 / 52.5 / 60%). When the wearer's memosprite
 * disappears, the wearer recovers 8 Energy (10 / 12 / 14 / 16)."
 *
 * Fribbels has two switches: `defPen` (team-wide, memosprites only) and `dmgBoost` (wearer and memosprite). Both are on once the wearer
 * has Noctis. The English text gives the DMG its own sentence, but the game's script (`MEquip_23049_Sub`, which is Noctis) adds both.
 * The memosprite's first ability already has it (`MEquip_23049_Listen`: OnBeforeSkillUse), and the script gives Noctis no duration, so
 * it lasts the battle.
 *
 * IN-GAME CHECK: whether Evernight's Ultimate (Evey dealing the damage) counts as her memosprite using an ability (read as no).
 */

export const NOCTIS_MODIFIER = 'lightcone.23049.noctis'
export const ENERGY_BY_SUPERIMPOSITION = [8, 10, 12, 14, 16] as const

export const ToEvernightsStars: LightConeModule = {
  kind: 'lightCone',
  id: '23049',
  name: "To Evernight's Stars",

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY_BY_SUPERIMPOSITION[level - 1]
    if (energy === undefined) throw new Error(`To Evernight's Stars: superimposition must be 1 to 5, got ${level}`)

    const noctis = () => timeline.modifiers.has(me, NOCTIS_MODIFIER)

    timeline.bus.on('actionStarted', ({ owner, kind }) => {
      if (owner === me && kind !== 'trigger' && !noctis()) timeline.modifiers.apply({ id: NOCTIS_MODIFIER, target: me, source: me })
    })

    timeline.bus.on('memospriteRemoved', ({ owner, reason }) => {
      if (owner !== me || reason === 'ownerDowned' || party.get(me).downed) return
      party.gainEnergy(me, energy)
    })

    return {
      attackerState: () => ({ lightConeConditionals: { defPen: noctis(), dmgBoost: noctis() } }),
      teammateState: () => ({ lightConeConditionals: { defPen: noctis() } }),
    }
  },
}
