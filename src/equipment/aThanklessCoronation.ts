import type { LightConeModule } from './equipment'

/**
 * A Thankless Coronation (23045), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23045`). Ability script:
 * `ability-script.mjs --lc 23045`.
 * Summary: CRIT DMG +36% to +72% (always on, Fribbels adds it). Using the Ultimate raises ATK by 40% to 80% for 2 turns;
 * with a maximum Energy of 300 or more it also regenerates 10% of it (flat) and raises ATK by as much again.
 *
 * The script does both on OnBeforeSkillUse of the Ultimate, so the Ultimate has the ATK. Fribbels has both switches
 * (`ultAtkBoost`, `energyAtkBuff`) and drops the second itself below 300. "2 turns" counts down at the end of the
 * wearer's turns, not the one the Ultimate was used in.
 *
 * The Energy is given when the Ultimate has finished: at `actionStarted` the wearer's kit has not yet taken the cost, so it
 * would be lost above the cap (or counted as overflow).
 * IN-GAME CHECK: where the 10% lands when the Ultimate itself fills the bar (Saber E6 with stored overflow). Totals are the
 * same either way as long as what goes over the cap is stored.
 */

export const thanklessCoronationModifierId = (wearer: string): string => `lightcone.23045.atk:${wearer}`

const TURNS = 2
const ENERGY_SHARE = 0.1
const ENERGY_THRESHOLD = 300

export const AThanklessCoronation: LightConeModule = {
  kind: 'lightCone',
  id: '23045',
  name: 'A Thankless Coronation',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const id = thanklessCoronationModifierId(me)

    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') timeline.modifiers.apply({ id, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    })
    timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate') return
      const { maxEnergy } = party.get(me)
      if (maxEnergy >= ENERGY_THRESHOLD) party.gainEnergy(me, ENERGY_SHARE * maxEnergy, { fixed: true })
    })

    return {
      attackerState: () => {
        const up = timeline.modifiers.has(me, id)
        return { lightConeConditionals: { ultAtkBoost: up, energyAtkBuff: up } }
      },
    }
  },
}
