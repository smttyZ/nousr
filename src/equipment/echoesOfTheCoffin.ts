import type { LightConeModule } from './equipment'

/**
 * Echoes of the Coffin (23008), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23008`) and its script
 * (`ability-script.mjs --lc 23008`). ATK +24% (S1) is always on and Fribbels adds it.
 *
 * - After the wearer uses an attack: 3 energy (3.5 / 4 / 4.5 / 5) for each different enemy hit, at most 3 enemies (script
 *   `OnAfterAttack`, `MaxNumber`). Scaled by Energy Regeneration Rate. Enemies count at the chance they were hit.
 * - After the wearer uses the Ultimate (script `OnAfterSkillUse`, so the Ultimate itself does not have it): all allies SPD +12
 *   (14 / 16 / 18 / 20) for 1 turn. The timeline gets the flat SPD and Fribbels its switch `postUltSpdBuff`, per holder.
 *
 * The passive works only for a wearer on the Path of Abundance.
 *
 * IN-GAME CHECK: the 1 turn is counted at the end of each holder's turn, the turn it went on not counted (the script names no moment).
 */

const ENERGY = [3, 3.5, 4, 4.5, 5] as const
const SPD = [12, 14, 16, 18, 20] as const
const MAX_TARGETS = 3

export const EchoesOfTheCoffin: LightConeModule = {
  kind: 'lightCone',
  id: '23008',
  name: 'Echoes of the Coffin',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const energy = ENERGY[level - 1]
    const spd = SPD[level - 1]
    if (energy === undefined || spd === undefined) throw new Error(`Echoes of the Coffin: superimposition must be 1 to 5, got ${level}`)
    if (wearer.kit.path !== 'Abundance') return {}
    const id = `lightcone.23008.spd:${me}`

    timeline.bus.on('actionUsed', (action) => {
      // A summon of the wearer's (Fuyuan) is not the wearer attacking (script `OnAfterAttack` on the wearer itself).
      if (action.actor !== me || action.summon !== undefined) return
      if (action.kind !== 'trigger' && action.expectedEnemiesHit > 0) {
        party.gainEnergy(me, energy * Math.min(MAX_TARGETS, action.expectedEnemiesHit))
      }
      if (action.kind !== 'ultimate') return
      for (const member of battle.members) {
        if (party.get(member.key).downed) continue
        for (const unit of [member.key, ...battle.memospritesOf(member.key)]) {
          timeline.modifiers.apply({ id, target: unit, source: me, spdFlat: spd, duration: { turns: 1, tick: 'turnEnd' } })
        }
      }
    })

    const holds = (unit: string) => ({ lightConeConditionals: { postUltSpdBuff: timeline.modifiers.has(unit, id) } })
    return {
      attackerState: () => holds(me),
      teammateState: (attacker) => holds(attacker.key),
    }
  },
}
