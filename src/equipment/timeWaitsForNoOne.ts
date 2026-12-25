import type { LightConeModule } from './equipment'

/**
 * Time Waits for No One (23013), from the 4.7.0 in-game text (`node tools/gamedata/lc-text.mjs 23013`) and its script
 * (`ability-script.mjs --lc 23013`). Max HP +18% and Outgoing Healing +12% (S1) are always on and Fribbels adds them.
 *
 * - The wearer's healing is recorded: every heal it gives, restored and overheal.
 * - When an ally attacks, one of the enemies it hit takes Additional DMG of 36% (42 / 48 / 54 / 60%) of the record, and the record is
 *   cleared. The enemy is picked at random: split over the enemies hit, weighted by the chance each was (expected value).
 * - "1 time per turn": the script arms it only at the start of the WEARER's turn (`OnPhase1` sets the flag, the proc clears it), so it
 *   is once per turn of the wearer and never before the wearer's first turn. The script is followed.
 * - The damage is booked as a flat amount (`dealFlatDamage`): no DMG boost, CRIT, DEF or RES ("not affected by other buffs",
 *   script `ByPureDamage`), credited to the wearer. Its Type is not read by anything.
 * - Summon attacks count (the script asks only that the attacker is on the allied side).
 *
 * The passive works only for a wearer on the Path of Abundance.
 *
 * IN-GAME CHECK: whether overheal is part of the record; whether enemy DEF and RES reduce the damage; whether it fires before the
 * wearer's first turn.
 */

const SHARE = [0.36, 0.42, 0.48, 0.54, 0.6] as const

export const TimeWaitsForNoOne: LightConeModule = {
  kind: 'lightCone',
  id: '23013',
  name: 'Time Waits for No One',

  create(battle, wearer) {
    const me = wearer.key
    const { timeline } = battle
    const level = wearer.kernel.unit.superimposition
    const share = SHARE[level - 1]
    if (share === undefined) throw new Error(`Time Waits for No One: superimposition must be 1 to 5, got ${level}`)
    if (wearer.kit.path !== 'Abundance') return {}
    let record = 0
    let armed = false

    timeline.bus.on('healed', ({ amount, overheal, source }) => {
      if (source === me) record += amount + overheal
    })
    timeline.bus.on('turnStart', (turn) => {
      if (turn.unit === me && !turn.extra) armed = true
    })
    timeline.bus.on('actionUsed', (action) => {
      if (!armed || record <= 0 || action.kind === 'trigger' || battle.party.get(me).downed) return
      let total = 0
      for (const enemy of action.enemiesHit) total += action.hitChance[enemy] ?? 0
      if (!(total > 0)) return
      const amount = share * record
      record = 0
      armed = false
      for (const enemy of action.enemiesHit) {
        const weight = (action.hitChance[enemy] ?? 0) / total
        if (weight > 0) battle.dealFlatDamage({ attacker: me, enemy, amount: amount * weight, kind: 'FLAT', label: 'Time Waits for No One' })
      }
    })

    return {}
  },
}
