import { onUltimateOnAlly } from './ultimateOnAlly'
import type { LightConeModule } from './equipment'

/**
 * When She Decided to See (23054), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23054`) and its script
 * (`ability-script.mjs --lc 23054`).
 * Summary: the wearer's SPD +18% (S1), always on, which Fribbels adds. On entering battle and on using its Ultimate on an
 * ally, the wearer gains Great Fortune for 3 turns: all allies' CRIT Rate +10% and CRIT DMG +30% (Fribbels, switch
 * `greatFortune`), and the wearer's Energy Regeneration Rate +12%. At the start of each wave, 15 fixed energy.
 *
 * The Energy Regeneration Rate reaches the energy gains through `Party.setStats` (added while held, taken back after):
 * Fribbels' own ERR buff only changes the combat stats, which the battle does not read energy gains from.
 *
 * "Uses Ultimate on an ally" is `onUltimateOnAlly`, which fires once the Ultimate has resolved. The script gains Great Fortune
 * before it (`OnBeforeSkillUse`), so the Ultimate's own energy gain misses the ERR when Great Fortune had run out.
 * The waves after the first are not modelled (the sim has one wave).
 *
 * IN-GAME CHECK: "3 turns" is read as the wearer's own turns, counted at the end of each, and not the turn it is gained in.
 */

export const GREAT_FORTUNE = 'lightcone.23054.great_fortune'
const TURNS = 3
const WAVE_ENERGY = 15
const ERR_BY_SUPERIMPOSITION = [0.12, 0.14, 0.16, 0.18, 0.2] as const

export const WhenSheDecidedToSee: LightConeModule = {
  kind: 'lightCone',
  id: '23054',
  name: 'When She Decided to See',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    const err = ERR_BY_SUPERIMPOSITION[level - 1]
    if (err === undefined) throw new Error(`When She Decided to See: superimposition must be 1 to 5, got ${level}`)

    const held = () => timeline.modifiers.has(me, GREAT_FORTUNE)
    const addErr = (value: number) => party.setStats(me, { energyRegen: party.get(me).energyRegen + value })
    const gain = () => {
      if (!held()) addErr(err)
      timeline.modifiers.apply({ id: GREAT_FORTUNE, target: me, source: me, duration: { turns: TURNS, tick: 'turnEnd' } })
    }
    timeline.bus.on('modifierRemoved', ({ modifier }) => {
      if (modifier.id === GREAT_FORTUNE && modifier.target === me) addErr(-err)
    })

    gain()
    party.gainEnergy(me, WAVE_ENERGY, { fixed: true })
    onUltimateOnAlly(battle, wearer, gain)

    return {
      attackerState: () => ({ lightConeConditionals: { greatFortune: held() } }),
      teammateState: () => ({ lightConeConditionals: { greatFortune: held() } }),
    }
  },
}
