import type { Battle } from '../battle/battle'
import type { LightConeModule } from './equipment'

/**
 * I Am As You Behold (23062), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23062`), the game's script
 * (`Ability23062`, Equip44.json) and Fribbels' conditionals. Destruction wearers only (the light cone's path).
 * S1 to S5: ATK +18% to +30% (in Fribbels' stats), Energy Regeneration Rate +10% to +20%. On the wearer's Ultimate, its Ultimate DMG
 * +0.2% to +0.4% per point of energy it consumed, up to 72% to 144%. On entering combat or using the Ultimate the wearer gains
 * King's Entertainment for 3 turns: while held, all allies' CRIT DMG +24% to +48%. Effects of the same type do not stack.
 *
 * - King's Entertainment is up before the Ultimate's damage (the script adds `MEquip_23062_Sub` on `OnBeforeSkillUse`).
 * - The Ultimate boost covers that Ultimate only (`MEquip_23062_UltraDamageUp_once`, removed on `OnAfterSkillUse`). Fribbels
 *   computes it from the wearer's Max Energy and always on; here its switch is off and the value from the energy really consumed
 *   is injected: energy held at the start, plus what was gained during the Ultimate, minus what is held when the hit is priced.
 *   It assumes the Ultimate spends its energy before it attacks.
 * - Two wearers: only the higher superimposition (the earlier one at a tie) supplies CRIT DMG.
 * - Energy Regeneration Rate: Fribbels has it in combat stats only and the runner takes a rate from basic stats, so this module
 *   adds it to the wearer's rate, as Until the Flowers Bloom Again does.
 *
 * IN-GAME CHECK: which phase counts down King's Entertainment. Read as the end of the wearer's turns.
 */

const ERR = [0.10, 0.125, 0.15, 0.175, 0.20]
const PER_ENERGY = [0.002, 0.0025, 0.003, 0.0035, 0.004]
const CAP = [0.72, 0.90, 1.08, 1.26, 1.44]
const BUFF_TURNS = 3
const EPSILON = 1e-9

/** Each battle's wearers, for "Effects of the same type cannot stack". */
const wearers = new WeakMap<Battle, { key: string, level: number, holds(): boolean }[]>()

export const IAmAsYouBehold: LightConeModule = {
  kind: 'lightCone',
  id: '23062',
  name: 'I Am As You Behold',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline, party } = battle
    const level = wearer.kernel.unit.superimposition
    if (CAP[level - 1] === undefined) throw new Error(`I Am As You Behold: superimposition must be 1 to 5, got ${level}`)
    const off = { kingsEntertainment: false, ultimateEnergyDmgBoost: false }
    if (wearer.kit.path !== 'Destruction') {
      return { attackerState: () => ({ lightConeConditionals: off }), teammateState: () => ({ lightConeConditionals: { kingsEntertainment: false } }) }
    }
    const modifierId = `lightcone.23062.kings_entertainment:${me}`
    party.setStats(me, { energyRegen: party.get(me).energyRegen + ERR[level - 1]! })

    const entertain = () => {
      timeline.modifiers.apply({ id: modifierId, target: me, source: me, duration: { turns: BUFF_TURNS, tick: 'turnEnd' } })
    }
    entertain()

    let ult: { before: number, gained: number } | undefined
    timeline.bus.on('actionStarted', ({ actor, kind }) => {
      if (actor !== me || kind !== 'ultimate') return
      entertain()
      ult = { before: party.get(me).energy, gained: 0 }
    })
    timeline.bus.on('energyGained', ({ unit, amount }) => {
      if (unit === me && ult) ult.gained += amount
    })
    timeline.bus.on('actionUsed', ({ actor, kind }) => {
      if (actor === me && kind === 'ultimate') ult = undefined
    })

    const holds = () => timeline.modifiers.has(me, modifierId) && !party.get(me).downed
    const list = wearers.get(battle) ?? []
    list.push({ key: me, level, holds })
    wearers.set(battle, list)
    const supplies = () => {
      let best: (typeof list)[number] | undefined
      for (const w of list) if (w.holds() && (best === undefined || w.level > best.level)) best = w
      return best?.key === me
    }

    const boost = () => {
      if (!ult) return 0
      const consumed = ult.before + ult.gained - party.get(me).energy
      return consumed > EPSILON ? Math.min(CAP[level - 1]!, consumed * PER_ENERGY[level - 1]!) : 0
    }

    return {
      attackerState: () => {
        const value = boost()
        return {
          lightConeConditionals: { kingsEntertainment: supplies(), ultimateEnergyDmgBoost: false },
          ...(value > 0 && {
            injectedBuffs: [{ stat: 'DMG_PERCENT' as const, value, target: 'self' as const, damageType: 'ULT' as const, label: 'I Am As You Behold' }],
          }),
        }
      },
      teammateState: () => ({ lightConeConditionals: { kingsEntertainment: supplies() } }),
    }
  },
}
